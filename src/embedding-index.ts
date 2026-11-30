import { z } from "zod";
import {
  acceptsClassification,
  type ClassificationPolicy,
  classificationPrefix,
  classify,
  embeddingDimensions,
  embeddingModel,
  type ReferenceEmbedding,
} from "./classifier";
import { type CorpusCase, corpusVersion, validateCorpus } from "./corpus";
import {
  type EmbeddingProvider,
  embeddingInput,
  embeddingVectorSchema,
  evidenceFormatVersion,
  maximumEmbeddingBatchSize,
} from "./embeddings";
import { InputError } from "./errors";
import {
  type DiagnosticInput,
  type IssueClass,
  issueClassSchema,
} from "./schema";

export { evidenceFormatVersion } from "./embeddings";

const policySchema = z
  .object({
    minimumSimilarity: z.number().finite().min(-1).max(1),
    minimumMargin: z.number().finite().min(0).max(2),
  })
  .strict();
const labelCountsSchema = z
  .object({
    missing_binding: z.number().int().nonnegative(),
    environment_config_mismatch: z.number().int().nonnegative(),
    deployment_permission_error: z.number().int().nonnegative(),
  })
  .strict();

const indexSchema = z
  .object({
    schemaVersion: z.literal(1),
    model: z.literal(embeddingModel),
    dimensions: z.literal(embeddingDimensions),
    prefix: z.literal(classificationPrefix),
    evidenceFormatVersion: z.literal(evidenceFormatVersion),
    corpusVersion: z.literal(corpusVersion),
    corpusHash: z.string().regex(/^[a-f0-9]{64}$/),
    generatedAt: z.iso.datetime(),
    policy: policySchema,
    calibration: z
      .object({
        samples: z.number().int().positive(),
        supported: z.number().int().positive(),
        unsupported: z.number().int().positive(),
        acceptedCorrect: z.number().int().positive(),
        unsafeAcceptances: z.literal(0),
        acceptedByClass: labelCountsSchema,
      })
      .strict(),
    referenceEmbeddings: z
      .array(
        z
          .object({
            id: z.string().min(1),
            issueClass: issueClassSchema,
            vector: embeddingVectorSchema,
          })
          .strict(),
      )
      .min(3),
    generationUsage: z
      .object({
        requests: z.number().int().positive(),
        promptTokens: z.number().int().nonnegative().nullable(),
      })
      .strict(),
  })
  .strict();

export type EmbeddingIndex = z.infer<typeof indexSchema>;

export interface EmbeddedCase {
  fixture: CorpusCase;
  vector: number[];
}

interface GenerationMetadata {
  model: typeof embeddingModel;
  dimensions: typeof embeddingDimensions;
  prefix: typeof classificationPrefix;
  evidenceFormatVersion: string;
  corpusVersion: string;
  corpusHash: string;
  generatedAt: string;
  generationUsage: { requests: number; promptTokens: number | null };
}

export interface CalibrationDiagnostics {
  split: "tuning";
  samples: number;
  constraint: { unsafeAcceptances: 0; minimumAcceptedPerClass: 1 };
  unambiguousCorrectByClass: Record<IssueClass, number>;
  bestSafePartial: {
    policy: ClassificationPolicy;
    acceptedByClass: Record<IssueClass, number>;
    uncoveredClasses: IssueClass[];
  } | null;
  cases: {
    id: string;
    expectedClass: CorpusCase["expectedClass"];
    nearestClass: IssueClass;
    topSimilarity: number;
    classMargin: number;
    matches: ReturnType<typeof classify>["matches"];
    dominatedByUnsafeCases: string[];
  }[];
}

export class CalibrationError extends InputError {
  constructor(
    readonly diagnostics: CalibrationDiagnostics,
    readonly generation?: GenerationMetadata,
  ) {
    super(
      "No safe calibration policy covers every supported class without incorrect/unsupported acceptance on the tuning split. Expand the corpus; do not silently loosen the safety constraint.",
    );
    this.name = "CalibrationError";
  }
}

export async function corpusHash(cases: CorpusCase[]): Promise<string> {
  return hashJson(validateCorpus(cases));
}

export async function hashJson(value: unknown): Promise<string> {
  const serialized = JSON.stringify(value);
  if (serialized === undefined)
    throw new InputError("Cannot hash undefined metadata.");
  const bytes = new TextEncoder().encode(serialized);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)]
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");
}

function emptyCounts(): Record<IssueClass, number> {
  return {
    missing_binding: 0,
    environment_config_mismatch: 0,
    deployment_permission_error: 0,
  };
}

export function calibrate(
  references: ReferenceEmbedding[],
  tuning: EmbeddedCase[],
) {
  if (
    !tuning.length ||
    tuning.some((entry) => entry.fixture.split !== "tuning")
  )
    throw new InputError(
      "Calibration accepts only the declared tuning split; evaluation cases must remain held out.",
    );
  if (
    !tuning.some((entry) => entry.fixture.expectedClass === "unsupported") ||
    issueClassSchema.options.some(
      (issueClass) =>
        !tuning.some((entry) => entry.fixture.expectedClass === issueClass),
    )
  )
    throw new InputError(
      "The tuning split must contain every supported class and unsupported/ambiguous negatives.",
    );
  const observations = tuning.map((entry) => ({
    ...entry,
    ranked: classify(entry.vector, references, {
      minimumSimilarity: -1,
      minimumMargin: 0,
    }),
  }));
  const similarities = [
    ...new Set([
      -1,
      ...observations.flatMap((entry) => [
        entry.ranked.topSimilarity,
        Math.min(1, entry.ranked.topSimilarity + 1e-10),
      ]),
    ]),
  ].sort((a, b) => a - b);
  const margins = [
    ...new Set([
      0,
      ...observations.flatMap((entry) => [
        entry.ranked.classMargin,
        Math.min(2, entry.ranked.classMargin + 1e-10),
      ]),
    ]),
  ].sort((a, b) => a - b);
  let best:
    | {
        policy: ClassificationPolicy;
        correct: number;
        counts: Record<IssueClass, number>;
      }
    | undefined;
  let bestSafePartial:
    | {
        policy: ClassificationPolicy;
        counts: Record<IssueClass, number>;
        correct: number;
        coveredClasses: number;
      }
    | undefined;
  for (const minimumSimilarity of similarities) {
    for (const minimumMargin of margins) {
      const policy = { minimumSimilarity, minimumMargin };
      const counts = emptyCounts();
      let correct = 0;
      let unsafe = 0;
      for (const entry of observations) {
        const result = entry.ranked;
        if (
          result.issueClass === null ||
          !acceptsClassification(
            result.topSimilarity,
            result.classMargin,
            policy,
          )
        )
          continue;
        if (result.issueClass !== entry.fixture.expectedClass) unsafe++;
        else {
          correct++;
          counts[result.issueClass]++;
        }
      }
      if (unsafe) continue;
      const coveredClasses = Object.values(counts).filter(
        (count) => count > 0,
      ).length;
      if (
        !bestSafePartial ||
        coveredClasses > bestSafePartial.coveredClasses ||
        (coveredClasses === bestSafePartial.coveredClasses &&
          correct > bestSafePartial.correct)
      )
        bestSafePartial = { policy, counts, correct, coveredClasses };
      if (coveredClasses !== issueClassSchema.options.length) continue;
      if (!best || correct > best.correct) best = { policy, correct, counts };
    }
  }
  if (!best) {
    const unambiguousCorrectByClass = emptyCounts();
    for (const entry of observations)
      if (
        entry.ranked.issueClass &&
        entry.ranked.issueClass === entry.fixture.expectedClass
      )
        unambiguousCorrectByClass[entry.ranked.issueClass]++;
    const unsafe = observations.filter(
      (entry) =>
        entry.ranked.issueClass !== null &&
        entry.ranked.issueClass !== entry.fixture.expectedClass,
    );
    throw new CalibrationError({
      split: "tuning",
      samples: tuning.length,
      constraint: { unsafeAcceptances: 0, minimumAcceptedPerClass: 1 },
      unambiguousCorrectByClass,
      bestSafePartial: bestSafePartial
        ? {
            policy: bestSafePartial.policy,
            acceptedByClass: bestSafePartial.counts,
            uncoveredClasses: issueClassSchema.options.filter(
              (issueClass) => bestSafePartial.counts[issueClass] === 0,
            ),
          }
        : null,
      cases: observations.map((entry) => {
        const nearest = entry.ranked.matches[0];
        if (!nearest)
          throw new InputError(
            "Calibration ranking omitted its nearest reference.",
          );
        return {
          id: entry.fixture.id,
          expectedClass: entry.fixture.expectedClass,
          nearestClass: nearest.issueClass,
          topSimilarity: entry.ranked.topSimilarity,
          classMargin: entry.ranked.classMargin,
          matches: entry.ranked.matches,
          dominatedByUnsafeCases:
            entry.ranked.issueClass === entry.fixture.expectedClass
              ? unsafe
                  .filter(
                    (negative) =>
                      negative.ranked.topSimilarity >=
                        entry.ranked.topSimilarity &&
                      negative.ranked.classMargin >= entry.ranked.classMargin,
                  )
                  .map((negative) => negative.fixture.id)
              : [],
        };
      }),
    });
  }
  return {
    policy: best.policy,
    calibration: {
      samples: tuning.length,
      supported: tuning.filter(
        (entry) => entry.fixture.expectedClass !== "unsupported",
      ).length,
      unsupported: tuning.filter(
        (entry) => entry.fixture.expectedClass === "unsupported",
      ).length,
      acceptedCorrect: best.correct,
      unsafeAcceptances: 0 as const,
      acceptedByClass: best.counts,
    },
  };
}

export async function embedCases(
  provider: EmbeddingProvider,
  cases: CorpusCase[],
) {
  const embedded: EmbeddedCase[] = [];
  let requests = 0;
  let promptTokens: number | null = 0;
  for (
    let offset = 0;
    offset < cases.length;
    offset += maximumEmbeddingBatchSize
  ) {
    const batch = cases.slice(offset, offset + maximumEmbeddingBatchSize);
    const response = await provider.embed(
      batch.map((entry) => embeddingInput(entry.input)),
    );
    if (
      response.vectors.length !== batch.length ||
      response.vectors.some(
        (vector) => !embeddingVectorSchema.safeParse(vector).success,
      )
    )
      throw new InputError(
        "Embedding provider returned invalid vectors or a mismatched batch size.",
      );
    for (const [index, fixture] of batch.entries()) {
      const vector = response.vectors[index];
      if (!vector)
        throw new InputError("Embedding provider omitted a requested case.");
      embedded.push({ fixture, vector });
    }
    requests++;
    promptTokens =
      promptTokens === null || response.promptTokens === null
        ? null
        : promptTokens + response.promptTokens;
  }
  return { embedded, usage: { requests, promptTokens } };
}

export async function buildEmbeddingIndex(
  provider: EmbeddingProvider,
  cases: CorpusCase[],
): Promise<EmbeddingIndex> {
  const validated = validateCorpus(cases);
  const generationCases = validated.filter(
    (entry) => entry.split !== "evaluation",
  );
  const { embedded, usage } = await embedCases(provider, generationCases);
  const references = embedded
    .filter((entry) => entry.fixture.split === "reference")
    .map((entry) => {
      if (entry.fixture.expectedClass === "unsupported")
        throw new InputError(
          "Unsupported cases cannot become supported references.",
        );
      return {
        id: entry.fixture.id,
        issueClass: entry.fixture.expectedClass,
        vector: entry.vector,
      };
    });
  const generation: GenerationMetadata = {
    model: embeddingModel,
    dimensions: embeddingDimensions,
    prefix: classificationPrefix,
    evidenceFormatVersion,
    corpusVersion,
    corpusHash: await corpusHash(validated),
    generatedAt: new Date().toISOString(),
    generationUsage: usage,
  };
  let calibrated: ReturnType<typeof calibrate>;
  try {
    calibrated = calibrate(
      references,
      embedded.filter((entry) => entry.fixture.split === "tuning"),
    );
  } catch (error) {
    if (error instanceof CalibrationError)
      throw new CalibrationError(error.diagnostics, generation);
    throw error;
  }
  return indexSchema.parse({
    schemaVersion: 1,
    ...generation,
    ...calibrated,
    referenceEmbeddings: references,
  });
}

export async function loadEmbeddingIndex(
  raw: unknown,
  cases: CorpusCase[],
): Promise<EmbeddingIndex> {
  const result = indexSchema.safeParse(raw);
  if (!result.success)
    throw new InputError(
      "Embedding index has invalid schema, model, dimensions, prefix, policy, or calibration metadata. Regenerate it.",
    );
  const index = result.data;
  const validated = validateCorpus(cases);
  if (index.corpusHash !== (await corpusHash(validated)))
    throw new InputError(
      "Embedding index does not match the current corpus/evidence format. Regenerate and recalibrate it.",
    );
  const expected = validated.filter((entry) => entry.split === "reference");
  const actual = new Map(
    index.referenceEmbeddings.map((entry) => [entry.id, entry.issueClass]),
  );
  if (
    actual.size !== index.referenceEmbeddings.length ||
    actual.size !== expected.length ||
    expected.some((entry) => actual.get(entry.id) !== entry.expectedClass)
  )
    throw new InputError(
      "Embedding index references are duplicated, missing, mislabeled, or not from the reference split.",
    );
  const tuning = validated.filter((entry) => entry.split === "tuning");
  if (
    index.calibration.samples !== tuning.length ||
    index.calibration.supported !==
      tuning.filter((entry) => entry.expectedClass !== "unsupported").length ||
    index.calibration.unsupported !==
      tuning.filter((entry) => entry.expectedClass === "unsupported").length ||
    Object.values(index.calibration.acceptedByClass).some(
      (count) => count === 0,
    ) ||
    Object.values(index.calibration.acceptedByClass).reduce(
      (sum, count) => sum + count,
      0,
    ) !== index.calibration.acceptedCorrect ||
    index.calibration.acceptedCorrect > index.calibration.supported
  )
    throw new InputError(
      "Embedding index calibration counts are inconsistent with the tuning split.",
    );
  return index;
}

export async function classifyEvidence(
  provider: EmbeddingProvider,
  index: EmbeddingIndex,
  input: DiagnosticInput,
  signal?: AbortSignal,
) {
  const response = await provider.embed([embeddingInput(input)], signal);
  const vector = response.vectors[0];
  if (
    response.vectors.length !== 1 ||
    !vector ||
    !embeddingVectorSchema.safeParse(vector).success
  )
    throw new InputError(
      "The embedding provider did not return one valid query vector.",
    );
  return {
    ...classify(vector, index.referenceEmbeddings, index.policy),
    model: embeddingModel,
    promptTokens: response.promptTokens,
    diagnosticAuthority: "candidate-only" as const,
  };
}

export async function evaluateEmbeddingIndex(
  provider: EmbeddingProvider,
  raw: unknown,
  cases: CorpusCase[],
) {
  const index = await loadEmbeddingIndex(raw, cases);
  const { embedded, usage } = await embedCases(
    provider,
    cases.filter((entry) => entry.split === "evaluation"),
  );
  const results = embedded.map(({ fixture, vector }) => {
    const classified = classify(
      vector,
      index.referenceEmbeddings,
      index.policy,
    );
    return {
      id: fixture.id,
      expectedClass: fixture.expectedClass,
      predictedClass: classified.issueClass ?? "unsupported",
      abstained: classified.abstained,
      topSimilarity: classified.topSimilarity,
      classMargin: classified.classMargin,
      matches: classified.matches,
    };
  });
  const supported = results.filter(
    (entry) => entry.expectedClass !== "unsupported",
  );
  const unsupported = results.filter(
    (entry) => entry.expectedClass === "unsupported",
  );
  const accepted = results.filter((entry) => !entry.abstained);
  const correctSupported = supported.filter(
    (entry) => entry.predictedClass === entry.expectedClass,
  ).length;
  const unsafeAcceptances = accepted.filter(
    (entry) => entry.predictedClass !== entry.expectedClass,
  ).length;
  return {
    model: embeddingModel,
    corpusVersion,
    evidenceFormatVersion: index.evidenceFormatVersion,
    dimensions: index.dimensions,
    prefix: index.prefix,
    corpusHash: index.corpusHash,
    indexGeneratedAt: index.generatedAt,
    evaluatedAt: new Date().toISOString(),
    policy: index.policy,
    split: "evaluation" as const,
    samples: results.length,
    supported: supported.length,
    unsupported: unsupported.length,
    correctSupported,
    abstentions: results.filter((entry) => entry.abstained).length,
    unsupportedAccepted: unsupported.filter((entry) => !entry.abstained).length,
    unsafeAcceptances,
    supportedAccuracy: correctSupported / supported.length,
    acceptedPrecision: accepted.length
      ? accepted.filter((entry) => entry.predictedClass === entry.expectedClass)
          .length / accepted.length
      : null,
    releaseGatePassed:
      correctSupported / supported.length >= 0.9 && unsafeAcceptances === 0,
    usage,
    results,
    limitation:
      "Classification only. Does not evaluate diagnosis, disposition, the LLM agent loop, or general troubleshooting reliability.",
  };
}
