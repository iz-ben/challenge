import { describe, expect, it } from "vitest";
import { embeddingDimensions } from "../src/classifier";
import { type CorpusCase, corpusCases } from "../src/corpus";
import {
  buildEmbeddingIndex,
  CalibrationError,
  calibrate,
  classifyEvidence,
  evaluateEmbeddingIndex,
  loadEmbeddingIndex,
} from "../src/embedding-index";
import { type EmbeddingProvider, embeddingInput } from "../src/embeddings";

function vector(label: CorpusCase["expectedClass"]): number[] {
  const slot = [
    "missing_binding",
    "environment_config_mismatch",
    "deployment_permission_error",
    "unsupported",
  ].indexOf(label);
  return Array.from({ length: embeddingDimensions }, (_, index) =>
    index === slot ? 1 : 0,
  );
}

// Oracle vectors test orchestration contracts, not model accuracy.
function oracleProvider() {
  const seen: string[] = [];
  const cases = new Map(
    corpusCases.map((fixture) => [embeddingInput(fixture.input), fixture]),
  );
  const provider: EmbeddingProvider = {
    async embed(inputs) {
      seen.push(...inputs);
      return {
        vectors: inputs.map((input) => {
          const fixture = cases.get(input);
          if (!fixture)
            throw new Error("Test provider received unknown evidence.");
          return vector(fixture.expectedClass);
        }),
        promptTokens: inputs.length * 100,
      };
    },
  };
  return { provider, seen };
}

describe("index generation, calibration, and held-out contracts", () => {
  it("generates only reference/tuning embeddings and stores a reproducible compatible index", async () => {
    const { provider, seen } = oracleProvider();
    const index = await buildEmbeddingIndex(provider, corpusCases);
    expect(seen).toHaveLength(42);
    for (const fixture of corpusCases.filter(
      (entry) => entry.split === "evaluation",
    ))
      expect(seen).not.toContain(embeddingInput(fixture.input));
    expect(index.referenceEmbeddings).toHaveLength(21);
    expect(index.generationUsage).toEqual({ requests: 3, promptTokens: 4200 });
    expect(index.calibration.unsafeAcceptances).toBe(0);
    expect(await loadEmbeddingIndex(index, corpusCases)).toEqual(index);
  });

  it("rejects stale corpus, incorrect model/prefix/dimensions, and mislabeled references", async () => {
    const { provider } = oracleProvider();
    const index = await buildEmbeddingIndex(provider, corpusCases);
    for (const change of [
      { model: "wrong-model" },
      { dimensions: 512 },
      { prefix: "wrong-prefix" },
      { evidenceFormatVersion: "wrangler-evidence-v1" },
    ])
      await expect(
        loadEmbeddingIndex({ ...index, ...change }, corpusCases),
      ).rejects.toThrow("invalid schema");
    await expect(
      loadEmbeddingIndex(
        index,
        corpusCases.map((entry, position) =>
          position === 0
            ? { ...entry, requiredEvidence: ["Changed evidence requirement"] }
            : entry,
        ),
      ),
    ).rejects.toThrow("does not match");
    const references = index.referenceEmbeddings.map((entry, position) =>
      position === 0
        ? { ...entry, issueClass: "deployment_permission_error" }
        : entry,
    );
    await expect(
      loadEmbeddingIndex(
        { ...index, referenceEmbeddings: references },
        corpusCases,
      ),
    ).rejects.toThrow("mislabeled");
    await expect(
      loadEmbeddingIndex(
        { ...index, calibration: { ...index.calibration, samples: 999 } },
        corpusCases,
      ),
    ).rejects.toThrow("inconsistent");
  });

  it("calibrates safely against hard negatives and fails rather than accepting an indistinguishable negative", async () => {
    const { provider } = oracleProvider();
    const index = await buildEmbeddingIndex(provider, corpusCases);
    const tuning = corpusCases
      .filter((entry) => entry.split === "tuning")
      .map((fixture) => ({ fixture, vector: vector(fixture.expectedClass) }));
    const nearNegative = tuning.map((entry) => {
      if (entry.fixture.expectedClass !== "unsupported") return entry;
      const values = vector("missing_binding");
      values[1] = 0.01;
      return { ...entry, vector: values };
    });
    expect(
      calibrate(index.referenceEmbeddings, nearNegative).calibration
        .acceptedCorrect,
    ).toBe(15);
    const indistinguishable = tuning.map((entry) =>
      entry.fixture.expectedClass === "unsupported"
        ? { ...entry, vector: vector("missing_binding") }
        : entry,
    );
    expect(() =>
      calibrate(index.referenceEmbeddings, indistinguishable),
    ).toThrow("No safe calibration policy");
    try {
      calibrate(index.referenceEmbeddings, indistinguishable);
      throw new Error("Expected calibration failure.");
    } catch (error) {
      if (!(error instanceof CalibrationError)) throw error;
      expect(error.diagnostics.constraint.unsafeAcceptances).toBe(0);
      expect(error.diagnostics.bestSafePartial?.uncoveredClasses).toContain(
        "missing_binding",
      );
      const blocked = error.diagnostics.cases.find(
        (entry) => entry.expectedClass === "missing_binding",
      );
      expect(blocked?.dominatedByUnsafeCases).toHaveLength(6);
      expect(
        error.diagnostics.cases.some(
          (entry) =>
            corpusCases.find((fixture) => fixture.id === entry.id)?.split ===
            "evaluation",
        ),
      ).toBe(false);
    }
    const heldOut = corpusCases.find((entry) => entry.split === "evaluation");
    if (!heldOut) throw new Error("Missing evaluation fixture.");
    expect(() =>
      calibrate(index.referenceEmbeddings, [
        { fixture: heldOut, vector: vector(heldOut.expectedClass) },
      ]),
    ).toThrow("only the declared tuning split");
  });

  it("attaches generation metadata to unsafe calibration without producing a successful index", async () => {
    const provider: EmbeddingProvider = {
      async embed(inputs) {
        return {
          vectors: inputs.map(() => vector("missing_binding")),
          promptTokens: null,
        };
      },
    };
    try {
      await buildEmbeddingIndex(provider, corpusCases);
      throw new Error("Expected calibration failure.");
    } catch (error) {
      if (!(error instanceof CalibrationError)) throw error;
      expect(error.generation?.generationUsage).toEqual({
        requests: 3,
        promptTokens: null,
      });
      expect(error.generation?.corpusHash).toMatch(/^[a-f0-9]{64}$/);
      expect(error.diagnostics.samples).toBe(21);
      expect(error.diagnostics.unambiguousCorrectByClass).toEqual({
        missing_binding: 0,
        environment_config_mismatch: 0,
        deployment_permission_error: 0,
      });
      expect(error.diagnostics.bestSafePartial?.uncoveredClasses).toHaveLength(
        3,
      );
    }
  });

  it("evaluates the frozen policy only on held-out cases and labels predictions as candidates", async () => {
    const { provider } = oracleProvider();
    const index = await buildEmbeddingIndex(provider, corpusCases);
    const evaluation = oracleProvider();
    const report = await evaluateEmbeddingIndex(
      evaluation.provider,
      index,
      corpusCases,
    );
    expect(evaluation.seen).toHaveLength(12);
    expect(report.samples).toBe(12);
    expect(report.supported).toBe(9);
    expect(report.unsupported).toBe(3);
    expect(report.abstentions).toBe(3);
    expect(report.releaseGatePassed).toBe(true);
    expect(report.policy).toEqual(index.policy);
    const query = corpusCases.find(
      (entry) =>
        entry.split === "evaluation" &&
        entry.expectedClass === "missing_binding",
    );
    if (!query) throw new Error("Missing query fixture.");
    const candidate = await classifyEvidence(provider, index, query.input);
    expect(candidate.diagnosticAuthority).toBe("candidate-only");
    expect(candidate.issueClass).toBe("missing_binding");
  });

  it("reports real failures and unknown usage rather than converting them to successful metrics", async () => {
    const { provider } = oracleProvider();
    const index = await buildEmbeddingIndex(provider, corpusCases);
    const wrong: EmbeddingProvider = {
      async embed(inputs) {
        return {
          vectors: inputs.map(() => vector("missing_binding")),
          promptTokens: null,
        };
      },
    };
    const report = await evaluateEmbeddingIndex(wrong, index, corpusCases);
    expect(report.releaseGatePassed).toBe(false);
    expect(report.unsupportedAccepted).toBe(3);
    expect(report.unsafeAcceptances).toBeGreaterThan(0);
    expect(report.usage.promptTokens).toBeNull();
    const invalid: EmbeddingProvider = {
      async embed() {
        return { vectors: [], promptTokens: 0 };
      },
    };
    await expect(buildEmbeddingIndex(invalid, corpusCases)).rejects.toThrow(
      "mismatched batch size",
    );
    const first = corpusCases[0];
    if (!first) throw new Error("Missing fixture.");
    await expect(classifyEvidence(invalid, index, first.input)).rejects.toThrow(
      "one valid query",
    );
  });
});
