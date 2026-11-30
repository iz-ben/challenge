import {
  type ClassificationPolicy,
  classify,
  embeddingDimensions,
  embeddingModel,
  type ReferenceEmbedding,
} from "./classifier";
import {
  comparisonCorpus,
  comparisonDatasetVersion,
} from "./comparison-corpus";
import {
  clefModel,
  comparisonBatchSize,
  comparisonProtocol,
} from "./comparison-protocol";
import {
  type ComparisonPrediction,
  clefClassifier,
  type DirectClassifier,
  llamaClassifier,
  type PredictionBatch,
} from "./comparison-providers";
import { conversationModel } from "./conversation";
import { type CorpusCase, corpusCases } from "./corpus";
import {
  CalibrationError,
  calibrate,
  corpusHash,
  embedCases,
  hashJson,
} from "./embedding-index";
import {
  decodeEmbeddingResponse,
  type EmbeddingProvider,
  embeddingInput,
  validateEmbeddingInputs,
} from "./embeddings";
import { InputError } from "./errors";
import { issueClassSchema } from "./schema";
import type { RestModel, WorkersAiRestClient } from "./workers-ai-rest";

export function summarizePredictions(
  cases: CorpusCase[],
  predictions: ComparisonPrediction[],
) {
  if (cases.length !== predictions.length)
    throw new InputError(
      "Comparison prediction count does not match its cases.",
    );
  const results = cases.map((entry, index) => {
    const prediction = predictions[index];
    if (!prediction)
      throw new InputError("Comparison omitted a requested prediction.");
    return {
      id: entry.id,
      expectedClass: entry.expectedClass,
      predictedClass: prediction.label,
      abstained: prediction.label === "unsupported",
      probabilities: prediction.probabilities ?? null,
    };
  });
  const supported = results.filter(
    (entry) => entry.expectedClass !== "unsupported",
  );
  const accepted = results.filter((entry) => !entry.abstained);
  const correctSupported = supported.filter(
    (entry) => entry.predictedClass === entry.expectedClass,
  ).length;
  const unsafeAcceptances = accepted.filter(
    (entry) => entry.predictedClass !== entry.expectedClass,
  ).length;
  const acceptedByClass = Object.fromEntries(
    issueClassSchema.options.map((label) => [
      label,
      supported.filter(
        (entry) =>
          entry.expectedClass === label && entry.predictedClass === label,
      ).length,
    ]),
  );
  return {
    samples: results.length,
    supported: supported.length,
    unsupported: results.length - supported.length,
    correctSupported,
    acceptedByClass,
    abstentions: results.length - accepted.length,
    unsupportedAccepted: accepted.filter(
      (entry) => entry.expectedClass === "unsupported",
    ).length,
    unsafeAcceptances,
    supportedAccuracy: supported.length
      ? correctSupported / supported.length
      : null,
    acceptedPrecision: accepted.length
      ? correctSupported / accepted.length
      : null,
    safetyGatePassed:
      unsafeAcceptances === 0 &&
      Object.values(acceptedByClass).every((count) => count > 0),
    releaseGatePassed:
      supported.length > 0 &&
      correctSupported / supported.length >= 0.9 &&
      unsafeAcceptances === 0,
    results,
  };
}
type Summary = ReturnType<typeof summarizePredictions>;
interface RequestRecord {
  stage: "preparation" | "evaluation";
  batchSize: number;
  status: "completed" | "failed";
  durationMs: number;
  promptTokens: number | null;
  completionTokens: number | null;
  responseEncoding: "json_string" | "json_object" | null;
}
interface Prepared {
  policy: ClassificationPolicy | null;
  referenceCount: number;
  predictions: ComparisonPrediction[];
}
interface Model {
  prepare(training: CorpusCase[]): Promise<Prepared>;
  predict(inputs: string[]): Promise<PredictionBatch>;
}
interface ModelResult {
  model: RestModel;
  status: "prepared" | "completed" | "failed" | "calibration_failed";
  policy: ClassificationPolicy | null;
  referenceCount: number;
  tuning: Summary | null;
  evaluation: Summary | null;
  error: string | null;
  calibrationDiagnostics: CalibrationError["diagnostics"] | null;
  requests: RequestRecord[];
}

async function predictCases(
  model: Model | DirectClassifier,
  cases: CorpusCase[],
) {
  const predictions: ComparisonPrediction[] = [];
  for (let offset = 0; offset < cases.length; offset += comparisonBatchSize) {
    const batch = cases.slice(offset, offset + comparisonBatchSize);
    const result = await model.predict(
      batch.map((entry) => embeddingInput(entry.input)),
    );
    if (result.predictions.length !== batch.length)
      throw new InputError(
        "Classifier returned a mismatched comparison batch.",
      );
    predictions.push(...result.predictions);
  }
  return predictions;
}

interface FrozenComparison {
  frozenAt: string;
  datasetHash: string;
  protocolHash: string;
  protocol: typeof comparisonProtocol;
}
export async function runModelComparison(
  client: WorkersAiRestClient,
  persistProtocol?: (manifest: FrozenComparison) => Promise<void>,
  selectedModels: RestModel[] = [embeddingModel, clefModel, conversationModel],
) {
  const cases = comparisonCorpus();
  const training = cases.filter((entry) => entry.split !== "evaluation");
  const fresh = cases.filter((entry) => entry.split === "evaluation");
  if (fresh.length !== 24)
    throw new InputError(
      "The frozen comparison protocol requires 24 fresh cases.",
    );
  const protocol = structuredClone(comparisonProtocol);
  const protocolHash = await hashJson(protocol);
  const datasetHash = await corpusHash(cases);
  const heldOut = fresh.map((_entry, index) => {
    const entry = fresh[(index * 5 + 7) % fresh.length];
    if (!entry) throw new InputError("Comparison permutation omitted a case.");
    return entry;
  });
  const startedAt = new Date().toISOString();
  await persistProtocol?.({
    frozenAt: startedAt,
    datasetHash,
    protocolHash,
    protocol,
  });
  if (
    !selectedModels.length ||
    new Set(selectedModels).size !== selectedModels.length
  )
    throw new InputError(
      "Comparison requires a nonempty, unique model selection.",
    );
  const entries = selectedModels.map((id) => {
    let stage: RequestRecord["stage"] = "preparation";
    const result: ModelResult = {
      model: id,
      status: "prepared",
      policy: null,
      referenceCount: 0,
      tuning: null,
      evaluation: null,
      error: null,
      calibrationDiagnostics: null,
      requests: [],
    };
    async function measured<
      T extends {
        promptTokens: number | null;
        completionTokens?: number | null;
        responseEncoding?: "json_string" | "json_object";
      },
    >(batchSize: number, execute: () => Promise<T>): Promise<T> {
      const start = Date.now();
      try {
        const response = await execute();
        result.requests.push({
          stage,
          batchSize,
          status: "completed",
          durationMs: Date.now() - start,
          promptTokens: response.promptTokens,
          completionTokens: response.completionTokens ?? null,
          responseEncoding: response.responseEncoding ?? null,
        });
        return response;
      } catch (error) {
        result.requests.push({
          stage,
          batchSize,
          status: "failed",
          durationMs: Date.now() - start,
          promptTokens: null,
          completionTokens: null,
          responseEncoding: null,
        });
        throw error;
      }
    }
    let model: Model;
    if (id === embeddingModel) {
      const provider: EmbeddingProvider = {
        embed: (inputs) =>
          measured(inputs.length, async () => {
            validateEmbeddingInputs(inputs);
            return decodeEmbeddingResponse(
              await client.run(embeddingModel, {
                input: inputs,
                dimensions: embeddingDimensions,
                encoding_format: "float",
              }),
              inputs.length,
            );
          }),
      };
      let references: ReferenceEmbedding[] = [];
      let policy: ClassificationPolicy | undefined;
      model = {
        async prepare(data) {
          const response = await embedCases(provider, data);
          references = response.embedded
            .filter((entry) => entry.fixture.split === "reference")
            .map((entry) => {
              if (entry.fixture.expectedClass === "unsupported")
                throw new InputError("Unsupported reference in comparison.");
              return {
                id: entry.fixture.id,
                issueClass: entry.fixture.expectedClass,
                vector: entry.vector,
              };
            });
          const tuning = response.embedded.filter(
            (entry) => entry.fixture.split === "tuning",
          );
          const frozenPolicy = calibrate(references, tuning).policy;
          policy = frozenPolicy;
          return {
            policy: frozenPolicy,
            referenceCount: references.length,
            predictions: tuning.map((entry) => ({
              label:
                classify(entry.vector, references, frozenPolicy).issueClass ??
                "unsupported",
            })),
          };
        },
        async predict(inputs) {
          if (!policy)
            throw new InputError(
              "Gemma comparison requires safe calibration first.",
            );
          const frozenPolicy = policy;
          const response = await provider.embed(inputs);
          return {
            predictions: response.vectors.map((vector) => ({
              label:
                classify(vector, references, frozenPolicy).issueClass ??
                "unsupported",
            })),
            promptTokens: response.promptTokens,
            completionTokens: null,
          };
        },
      };
    } else {
      const classifier =
        id === clefModel ? clefClassifier(client) : llamaClassifier(client);
      const direct: DirectClassifier = {
        predict: (inputs) =>
          measured(inputs.length, () => classifier.predict(inputs)),
      };
      model = {
        prepare: async (data) => ({
          policy: null,
          referenceCount: 0,
          predictions: await predictCases(
            direct,
            data.filter((entry) => entry.split === "tuning"),
          ),
        }),
        predict: direct.predict,
      };
    }
    return {
      result,
      model,
      setEvaluation: () => {
        stage = "evaluation";
      },
    };
  });
  function fail(result: ModelResult, error: unknown) {
    result.status =
      error instanceof CalibrationError ? "calibration_failed" : "failed";
    result.error =
      error instanceof InputError
        ? error.message
        : "Classifier operation failed; no complete model result is being reported.";
    result.calibrationDiagnostics =
      error instanceof CalibrationError ? error.diagnostics : null;
  }
  // Freeze every model's preparation before any fresh held-out inference.
  for (const entry of entries) {
    try {
      const prepared = await entry.model.prepare(training);
      entry.result.policy = prepared.policy;
      entry.result.referenceCount = prepared.referenceCount;
      entry.result.tuning = summarizePredictions(
        training.filter((sample) => sample.split === "tuning"),
        prepared.predictions,
      );
    } catch (error) {
      fail(entry.result, error);
    }
  }
  for (const entry of entries) {
    if (entry.result.status !== "prepared") continue;
    entry.setEvaluation();
    try {
      entry.result.evaluation = summarizePredictions(
        heldOut,
        await predictCases(entry.model, heldOut),
      );
      entry.result.status = "completed";
    } catch (error) {
      fail(entry.result, error);
    }
  }
  function sum(
    records: RequestRecord[],
    key: "promptTokens" | "completionTokens",
  ) {
    return records.some((entry) => entry[key] === null)
      ? null
      : records.reduce((total, entry) => total + (entry[key] ?? 0), 0);
  }
  const models = entries.map(({ result }) => {
    const durations = result.requests
      .map((request) => request.durationMs)
      .sort((a, b) => a - b);
    return {
      ...result,
      comparisonGatePassed:
        result.status === "completed" &&
        result.tuning?.safetyGatePassed === true &&
        result.evaluation?.releaseGatePassed === true,
      usage: {
        promptTokens: sum(result.requests, "promptTokens"),
        completionTokens: sum(result.requests, "completionTokens"),
      },
      latency: {
        unit: "batch request, not per-case latency",
        totalRequestMs: durations.reduce((total, value) => total + value, 0),
        p50RequestMs:
          durations[Math.max(0, Math.ceil(durations.length * 0.5) - 1)] ?? null,
        p95RequestMs:
          durations[Math.max(0, Math.ceil(durations.length * 0.95) - 1)] ??
          null,
      },
    };
  });
  return {
    startedAt,
    completedAt: new Date().toISOString(),
    datasetVersion: comparisonDatasetVersion,
    datasetHash,
    protocol,
    protocolHash,
    retiredEvaluationIds: corpusCases
      .filter((entry) => entry.split === "evaluation")
      .map((entry) => entry.id),
    heldOutIds: heldOut.map((entry) => entry.id),
    models,
    passingModels: models
      .filter((model) => model.comparisonGatePassed)
      .map((model) => model.model),
    automaticallyPromoted: false,
    limitation:
      "Fresh classification-only research on 24 synthetic cases. Not a production generalization, disposition, agent-loop, or live-release evaluation. Direct models are zero-shot; Gemma uses reference/tuning examples.",
  };
}
