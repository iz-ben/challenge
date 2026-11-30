import { describe, expect, it } from "vitest";
import { embeddingDimensions, embeddingModel } from "../src/classifier";
import { corpusCases, validateCorpus } from "../src/corpus";
import {
  decodeEmbeddingResponse,
  embeddingInput,
  restEmbeddingProvider,
} from "../src/embeddings";

function vector(slot = 0): number[] {
  return Array.from({ length: embeddingDimensions }, (_, index) =>
    index === slot ? 1 : 0,
  );
}

function response(
  vectors = [vector()],
  indexes = vectors.map((_, index) => index),
) {
  return {
    object: "list",
    model: embeddingModel,
    data: vectors.map((embedding, index) => ({
      object: "embedding",
      index: indexes[index],
      embedding,
    })),
    usage: { prompt_tokens: 100 },
  };
}

describe("corpus and embedding input contract", () => {
  it("keeps all classes and negatives in distinct, validated splits", () => {
    const cases = validateCorpus(corpusCases);
    expect(cases.filter((entry) => entry.split === "reference")).toHaveLength(
      21,
    );
    expect(cases.filter((entry) => entry.split === "tuning")).toHaveLength(21);
    expect(cases.filter((entry) => entry.split === "evaluation")).toHaveLength(
      12,
    );
    for (const split of ["tuning", "evaluation"]) {
      expect(
        cases.filter(
          (entry) =>
            entry.split === split && entry.expectedClass === "unsupported",
        ),
      ).toHaveLength(split === "tuning" ? 6 : 3);
    }
  });

  it("rejects duplicate evidence, missing split coverage, and recognizable credentials", () => {
    const first = corpusCases[0];
    if (!first) throw new Error("Missing fixture.");
    expect(() =>
      validateCorpus([
        ...corpusCases,
        { ...first, id: "new-id", scenario: "new-scenario" },
      ]),
    ).toThrow("Duplicate evidence");
    expect(() =>
      validateCorpus(corpusCases.filter((entry) => entry.split !== "tuning")),
    ).toThrow("tuning");
    expect(() =>
      validateCorpus(
        corpusCases.map((entry, index) =>
          index === 0
            ? {
                ...entry,
                input: {
                  ...entry.input,
                  configuration: '{"vars":{"API_TOKEN":"private-value"}}',
                },
              }
            : entry,
        ),
      ),
    ).toThrow("recognizable credential");
  });

  it("redacts input without including labels or silently truncating evidence", () => {
    const first = corpusCases[0];
    if (!first) throw new Error("Missing fixture.");
    const text = embeddingInput({
      ...first.input,
      error: "Authorization: Bearer private-value",
    });
    expect(text).toContain("Bearer [REDACTED]");
    expect(text).not.toContain("private-value");
    expect(text).not.toContain("expectedClass");
    expect(text).not.toContain("requiredEvidence");
    expect(() =>
      embeddingInput({ ...first.input, configuration: "x".repeat(8193) }),
    ).toThrow("nothing is silently truncated");
  });

  it("emphasizes parsed binding/environment facts without embedding irrelevant configuration values", () => {
    const first = corpusCases[0];
    if (!first) throw new Error("Missing fixture.");
    const top = embeddingInput({
      ...first.input,
      configuration:
        '{"name":"ignored-worker-name","vars":{"CACHE":"irrelevant-setting-value"}}',
    });
    const selected = embeddingInput({
      ...first.input,
      command: "wrangler deploy -e preview",
      configuration:
        '{"vars":{"CACHE":"irrelevant-setting-value"},"env":{"preview":{}}}',
    });
    expect(top).toContain("Expected alias in selected configuration: present");
    expect(selected).toContain(
      "Expected alias in selected configuration: absent",
    );
    expect(selected).toContain("Expected alias at top level: present");
    expect(top).not.toContain("ignored-worker-name");
    expect(top).not.toContain("irrelevant-setting-value");
    expect(() =>
      validateCorpus([
        ...corpusCases,
        {
          ...first,
          id: "equivalent-rendering",
          scenario: "equivalent-rendering",
          input: {
            ...first.input,
            configuration: '{"name":"different-name","kv_namespaces":[]}',
          },
        },
      ]),
    ).toThrow("Duplicate evidence after classification rendering");
  });
});

describe("Workers AI response and REST contract", () => {
  it("restores request order from indexed embeddings and reports missing usage as unknown", () => {
    const raw = response([vector(1), vector(0)], [1, 0]);
    expect(decodeEmbeddingResponse(raw, 2).vectors).toEqual([
      vector(0),
      vector(1),
    ]);
    expect(
      decodeEmbeddingResponse({ object: "list", data: raw.data }, 2)
        .promptTokens,
    ).toBeNull();
  });

  it("rejects mismatched dimensions, zero/non-finite data, duplicate indexes, and wrong models", () => {
    expect(() => decodeEmbeddingResponse(response([[1, 0]]), 1)).toThrow(
      "incorrectly sized",
    );
    expect(() =>
      decodeEmbeddingResponse(response([vector().map(() => 0)]), 1),
    ).toThrow("zero");
    const invalid = vector();
    invalid[0] = Number.NaN;
    expect(() => decodeEmbeddingResponse(response([invalid]), 1)).toThrow(
      "non-finite",
    );
    expect(() =>
      decodeEmbeddingResponse(response([vector(), vector()], [0, 0]), 2),
    ).toThrow("indexes");
    expect(() => decodeEmbeddingResponse(response([vector()], [1]), 1)).toThrow(
      "indexes",
    );
    expect(() =>
      decodeEmbeddingResponse({ ...response(), model: "another-model" }, 1),
    ).toThrow("unexpected model");
  });

  it("uses a separate AI credential and decodes the Cloudflare REST envelope", async () => {
    const first = corpusCases[0];
    if (!first) throw new Error("Missing fixture.");
    let called = false;
    const provider = restEmbeddingProvider(
      "a".repeat(32),
      "test-only-credential",
      async (url, options) => {
        called = true;
        expect(String(url)).toContain(
          `/accounts/${"a".repeat(32)}/ai/run/${embeddingModel}`,
        );
        expect(new Headers(options?.headers).get("authorization")).toBe(
          "Bearer test-only-credential",
        );
        const body = JSON.parse(String(options?.body));
        expect(body.dimensions).toBe(768);
        expect(body.encoding_format).toBe("float");
        return Response.json({ success: true, result: response() });
      },
    );
    expect(
      (await provider.embed([embeddingInput(first.input)])).vectors,
    ).toEqual([vector()]);
    expect(called).toBe(true);
    expect(() => restEmbeddingProvider("", "")).toThrow(
      "separate CLOUDFLARE_AI_TOKEN",
    );
  });

  it("surfaces HTTP, envelope, and transport failures without exposing provider bodies or credentials", async () => {
    const first = corpusCases[0];
    if (!first) throw new Error("Missing fixture.");
    const text = [embeddingInput(first.input)];
    const denied = restEmbeddingProvider(
      "a".repeat(32),
      "test-only-credential",
      async () => new Response("private provider details", { status: 403 }),
    );
    await expect(denied.embed(text)).rejects.toThrow("HTTP 403");
    const failed = restEmbeddingProvider(
      "a".repeat(32),
      "test-only-credential",
      async () =>
        Response.json({
          success: false,
          errors: [{ message: "private provider details" }],
        }),
    );
    await expect(failed.embed(text)).rejects.toThrow("unsuccessful");
    const network = restEmbeddingProvider(
      "a".repeat(32),
      "test-only-credential",
      async () => {
        throw new TypeError("private provider details");
      },
    );
    await expect(network.embed(text)).rejects.toThrow("could not be reached");
    await expect(denied.embed([])).rejects.toThrow("1-16");
  });
});
