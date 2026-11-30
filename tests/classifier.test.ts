import { describe, expect, it } from "vitest";
import { classify, type ReferenceEmbedding } from "../src/classifier";

const examples: ReferenceEmbedding[] = [
  { id: "binding-a", issueClass: "missing_binding", vector: [1, 0, 0] },
  { id: "binding-b", issueClass: "missing_binding", vector: [0.99, 0.01, 0] },
  {
    id: "environment",
    issueClass: "environment_config_mismatch",
    vector: [0, 1, 0],
  },
  {
    id: "permission",
    issueClass: "deployment_permission_error",
    vector: [0, 0, 1],
  },
];
const policy = { minimumSimilarity: 0.8, minimumMargin: 0.1 };

describe("similarity routing", () => {
  it("compares the winning class to competing classes, not another example of the same class", () => {
    const result = classify([1, 0, 0], examples, policy);
    expect(result.issueClass).toBe("missing_binding");
    expect(result.abstained).toBe(false);
    expect(result.matches[0]?.id).toBe("binding-a");
  });

  it("abstains on weak similarities and close competing classes", () => {
    expect(classify([-1, -1, -1], examples, policy).abstained).toBe(true);
    expect(
      classify([1, 1, 0], examples, { ...policy, minimumSimilarity: 0.5 })
        .abstained,
    ).toBe(true);
  });

  it("abstains on exact ties even with a zero margin and handles large finite vector values", () => {
    expect(
      classify(
        [1, 1, 0],
        examples.filter((entry) => entry.id !== "binding-b"),
        { minimumSimilarity: 0, minimumMargin: 0 },
      ).abstained,
    ).toBe(true);
    const large = examples.map((entry) => ({
      ...entry,
      vector: entry.vector.map((value) => value * 1e300),
    }));
    const result = classify([1e300, 0, 0], large, policy);
    expect(result.issueClass).toBe("missing_binding");
    expect(Number.isFinite(result.topSimilarity)).toBe(true);
    const first = examples[0];
    if (!first) throw new Error("Missing reference example.");
    expect(() => classify([1, 0, 0], [...examples, first], policy)).toThrow(
      "unique",
    );
  });

  it("fails explicitly when model/index data or thresholds are unusable", () => {
    expect(() => classify([1, 0], examples, policy)).toThrow(
      "matching dimensions",
    );
    expect(() => classify([0, 0, 0], examples, policy)).toThrow("non-zero");
    expect(() => classify([Number.NaN, 0, 0], examples, policy)).toThrow(
      "finite",
    );
    expect(() => classify([1, 0, 0], [], policy)).toThrow("not been generated");
    expect(() => classify([1, 0, 0], examples.slice(0, 2), policy)).toThrow(
      "competing",
    );
    expect(() =>
      classify([1, 0, 0], examples, {
        minimumSimilarity: Number.NaN,
        minimumMargin: 0,
      }),
    ).toThrow("thresholds");
  });
});
