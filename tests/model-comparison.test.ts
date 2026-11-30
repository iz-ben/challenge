import { describe, expect, it } from "vitest";
import firstMeasurement from "../evaluations/classifier-comparison-v1.json";
import llamaMeasurement from "../evaluations/classifier-comparison-v1-llama.json";
import { embeddingDimensions, embeddingModel } from "../src/classifier";
import { comparisonCorpus, comparisonHeldOut } from "../src/comparison-corpus";
import {
  type ComparisonLabel,
  clefModel,
  comparisonProtocol,
} from "../src/comparison-protocol";
import { clefClassifier, llamaClassifier } from "../src/comparison-providers";
import { conversationModel } from "../src/conversation";
import { corpusCases } from "../src/corpus";
import { corpusHash, hashJson } from "../src/embedding-index";
import { embeddingInput } from "../src/embeddings";
import {
  runModelComparison,
  summarizePredictions,
} from "../src/model-comparison";
import type { WorkersAiRestClient } from "../src/workers-ai-rest";

const labels: ComparisonLabel[] = [
  "missing_binding",
  "environment_config_mismatch",
  "deployment_permission_error",
  "unsupported",
];
function choice(label: ComparisonLabel) {
  return {
    type: "choice",
    choice: label,
    confidence: 1,
    probabilities: Object.fromEntries(
      labels.map((entry) => [entry, entry === label ? 1 : 0]),
    ),
  };
}
function firstEvidence() {
  const entry = comparisonHeldOut[0];
  if (!entry) throw new Error("Missing comparison fixture.");
  return embeddingInput(entry.input);
}
function fixedClient(response: unknown): WorkersAiRestClient {
  return { run: async () => response };
}

describe("fresh classifier comparison", () => {
  it("binds genuine snapshots to the unchanged frozen dataset and protocol", async () => {
    const datasetHash = await corpusHash(comparisonCorpus());
    const protocolHash = await hashJson(comparisonProtocol);
    for (const report of [firstMeasurement, llamaMeasurement]) {
      expect(report.datasetHash).toBe(datasetHash);
      expect(report.protocolHash).toBe(protocolHash);
    }
    expect(firstMeasurement.heldOutIds).toEqual(llamaMeasurement.heldOutIds);
  });
  it("keeps training unchanged and replaces rather than reuses exposed evaluation", () => {
    const cases = comparisonCorpus();
    expect(cases.filter((entry) => entry.split !== "evaluation")).toEqual(
      corpusCases.filter((entry) => entry.split !== "evaluation"),
    );
    expect(comparisonHeldOut).toHaveLength(24);
    expect(
      comparisonHeldOut.filter(
        (entry) => entry.expectedClass === "unsupported",
      ),
    ).toHaveLength(6);
    const old = new Set(
      corpusCases
        .filter((entry) => entry.split === "evaluation")
        .map((entry) => embeddingInput(entry.input)),
    );
    for (const entry of comparisonHeldOut)
      expect(old.has(embeddingInput(entry.input))).toBe(false);
  });

  it("validates Clef identities/probabilities, abstains on exact ties, and preserves unknown usage", async () => {
    const evidence = [firstEvidence()];
    const valid = {
      model: "clef-flash",
      answers: { case_0: choice("missing_binding") },
    };
    expect(
      await clefClassifier(fixedClient(valid)).predict(evidence),
    ).toMatchObject({ promptTokens: null, completionTokens: null });
    const tied = {
      ...choice("missing_binding"),
      confidence: 0.5,
      probabilities: {
        missing_binding: 0.5,
        environment_config_mismatch: 0.5,
        deployment_permission_error: 0,
        unsupported: 0,
      },
    };
    expect(
      (
        await clefClassifier(
          fixedClient({ ...valid, answers: { case_0: tied } }),
        ).predict(evidence)
      ).predictions[0]?.label,
    ).toBe("unsupported");
    for (const invalid of [
      { ...valid, model: "wrong-model" },
      { ...valid, answers: { leaked_semantic_id: choice("missing_binding") } },
      {
        ...valid,
        answers: {
          case_0: {
            ...choice("missing_binding"),
            probabilities: { ...tied.probabilities, unsupported: 0.9 },
          },
        },
      },
      {
        ...valid,
        answers: {
          case_0: {
            ...choice("unsupported"),
            probabilities: choice("missing_binding").probabilities,
          },
        },
      },
    ])
      await expect(
        clefClassifier(fixedClient(invalid)).predict(evidence),
      ).rejects.toThrow();
  });

  it("restores Llama order and rejects duplicate indexes, labels, JSON, and extra actions", async () => {
    const evidence = [firstEvidence(), firstEvidence()];
    const predictions = [
      { index: 1, label: "unsupported" },
      { index: 0, label: "missing_binding" },
    ];
    for (const response of [JSON.stringify({ predictions }), { predictions }]) {
      expect(
        (
          await llamaClassifier(fixedClient({ response })).predict(evidence)
        ).predictions.map((entry) => entry.label),
      ).toEqual(["missing_binding", "unsupported"]);
    }
    for (const response of [
      "not JSON",
      JSON.stringify({
        predictions: [
          { index: 0, label: "unsupported" },
          { index: 0, label: "unsupported" },
        ],
      }),
      JSON.stringify({
        predictions: [{ index: 0, label: "do_anything" }, predictions[0]],
      }),
      JSON.stringify({ predictions, tool: "shell" }),
    ])
      await expect(
        llamaClassifier(fixedClient({ response })).predict(evidence),
      ).rejects.toThrow();
  });

  it("rejects oversize requests before any paid inference", async () => {
    let calls = 0;
    const client: WorkersAiRestClient = {
      run: async () => {
        calls++;
        throw new Error("Should not run.");
      },
    };
    const evidence = Array.from(
      { length: 6 },
      () => `${firstEvidence()}${"x".repeat(6000)}`,
    );
    for (const provider of [clefClassifier(client), llamaClassifier(client)])
      await expect(provider.predict(evidence)).rejects.toThrow("budget");
    expect(calls).toBe(0);
  });

  it("blocks unsafe acceptance despite perfect supported accuracy", () => {
    const predictions = comparisonHeldOut.map((entry) => ({
      label: entry.expectedClass,
    }));
    const negativeIndex = comparisonHeldOut.findIndex(
      (entry) => entry.expectedClass === "unsupported",
    );
    predictions[negativeIndex] = { label: "missing_binding" };
    expect(summarizePredictions(comparisonHeldOut, predictions)).toMatchObject({
      supportedAccuracy: 1,
      unsupportedAccepted: 1,
      safetyGatePassed: false,
      releaseGatePassed: false,
    });
  });

  it("freezes all preparations before evaluation and never sends fixture metadata", async () => {
    const cases = comparisonCorpus();
    const byEvidence = new Map(
      cases.map((entry) => [embeddingInput(entry.input), entry]),
    );
    const calls: { model: string; fresh: boolean }[] = [];
    const client: WorkersAiRestClient = {
      async run(model, payload) {
        const raw = JSON.stringify(payload);
        expect(raw).not.toContain("expectedClass");
        expect(raw).not.toContain("cmp-");
        let inputs: string[];
        if (model === embeddingModel) {
          const input = JSON.parse(raw).input;
          if (
            !Array.isArray(input) ||
            input.some((value) => typeof value !== "string")
          )
            throw new Error("Invalid fake embedding inputs.");
          inputs = input;
        } else if (model === clefModel)
          inputs = Object.values(JSON.parse(raw).state);
        else
          inputs = JSON.parse(JSON.parse(raw).messages[1].content).map(
            (entry: { evidence: string }) => entry.evidence,
          );
        const fixtures = inputs.map((input) => {
          const entry = byEvidence.get(input);
          if (!entry) throw new Error("Unknown fake evidence.");
          return entry;
        });
        calls.push({
          model,
          fresh: fixtures.some((entry) => entry.split === "evaluation"),
        });
        if (model === embeddingModel)
          return {
            object: "list",
            model,
            data: fixtures.map((entry, index) => ({
              object: "embedding",
              index,
              embedding: Array.from(
                { length: embeddingDimensions },
                (_value, slot) =>
                  slot === labels.indexOf(entry.expectedClass) ? 1 : 0,
              ),
            })),
            usage: { prompt_tokens: inputs.length * 10 },
          };
        if (model === clefModel)
          return {
            model: "clef-flash",
            answers: Object.fromEntries(
              fixtures.map((entry, index) => [
                `case_${index}`,
                choice(entry.expectedClass),
              ]),
            ),
          };
        return {
          response: JSON.stringify({
            predictions: fixtures.map((entry, index) => ({
              index,
              label: entry.expectedClass,
            })),
          }),
        };
      },
    };
    const report = await runModelComparison(client);
    expect(report.passingModels).toEqual([
      embeddingModel,
      clefModel,
      conversationModel,
    ]);
    expect(report.automaticallyPromoted).toBe(false);
    expect(report.heldOutIds).toHaveLength(24);
    const firstFresh = calls.findIndex((call) => call.fresh);
    expect(calls.slice(firstFresh).every((call) => call.fresh)).toBe(true);
    expect(
      new Set(calls.slice(0, firstFresh).map((call) => call.model)),
    ).toEqual(new Set([embeddingModel, clefModel, conversationModel]));
  });

  it("records model failures without fabricating evaluation predictions", async () => {
    const report = await runModelComparison({
      run: async () => {
        throw new Error("private provider response");
      },
    });
    expect(report.passingModels).toEqual([]);
    for (const result of report.models) {
      expect(result.status).toBe("failed");
      expect(result.evaluation).toBeNull();
      expect(result.usage.promptTokens).toBeNull();
      expect(result.requests[0]?.status).toBe("failed");
      expect(result.error).not.toContain("private provider response");
    }
  });

  it("never promotes a partial Gemma calibration or evaluates with its policy", async () => {
    const report = await runModelComparison(
      {
        async run(model, payload) {
          const inputs = JSON.parse(JSON.stringify(payload)).input;
          return {
            object: "list",
            model,
            data: inputs.map((_input: string, index: number) => ({
              object: "embedding",
              index,
              embedding: Array.from(
                { length: embeddingDimensions },
                (_value, slot) => (slot === 0 ? 1 : 0),
              ),
            })),
          };
        },
      },
      undefined,
      [embeddingModel],
    );
    expect(report.models[0]).toMatchObject({
      status: "calibration_failed",
      policy: null,
      evaluation: null,
      comparisonGatePassed: false,
    });
    expect(report.models[0]?.calibrationDiagnostics).not.toBeNull();
    expect(
      report.models[0]?.requests.every(
        (request) => request.stage === "preparation",
      ),
    ).toBe(true);
  });
});
