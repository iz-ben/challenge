import { InputError } from "./errors";
import type { IssueClass } from "./schema";

export const embeddingModel = "@cf/google/embeddinggemma-2";
export const embeddingDimensions = 768;
export const classificationPrefix = "task: classification | query: ";

export interface ReferenceEmbedding {
  id: string;
  issueClass: IssueClass;
  vector: number[];
}

export interface ClassificationPolicy {
  minimumSimilarity: number;
  minimumMargin: number;
}

export function acceptsClassification(
  similarity: number,
  margin: number,
  policy: ClassificationPolicy,
): boolean {
  return (
    similarity >= policy.minimumSimilarity &&
    margin > 0 &&
    margin >= policy.minimumMargin
  );
}

function cosine(left: number[], right: number[]): number {
  if (
    !left.length ||
    left.length !== right.length ||
    ![...left, ...right].every(Number.isFinite)
  ) {
    throw new InputError(
      "Embedding vectors must be finite, non-empty, and have matching dimensions.",
    );
  }
  const leftScale = Math.max(...left.map(Math.abs));
  const rightScale = Math.max(...right.map(Math.abs));
  if (!leftScale || !rightScale)
    throw new InputError("Embedding vectors must have non-zero magnitude.");
  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (let index = 0; index < left.length; index++) {
    const a = (left[index] ?? 0) / leftScale;
    const b = (right[index] ?? 0) / rightScale;
    dot += a * b;
    leftNorm += a * a;
    rightNorm += b * b;
  }
  return Math.max(-1, Math.min(1, dot / Math.sqrt(leftNorm * rightNorm)));
}

export function classify(
  vector: number[],
  references: ReferenceEmbedding[],
  policy: ClassificationPolicy,
) {
  if (!references.length)
    throw new InputError("Reference embeddings have not been generated.");
  if (
    new Set(references.map((reference) => reference.id)).size !==
    references.length
  )
    throw new InputError("Reference embedding IDs must be unique.");
  if (
    !Number.isFinite(policy.minimumSimilarity) ||
    policy.minimumSimilarity < -1 ||
    policy.minimumSimilarity > 1 ||
    !Number.isFinite(policy.minimumMargin) ||
    policy.minimumMargin < 0 ||
    policy.minimumMargin > 2
  ) {
    throw new InputError(
      "Classification thresholds must be finite and within cosine similarity/margin bounds.",
    );
  }
  const matches = references
    .map((example) => ({
      id: example.id,
      issueClass: example.issueClass,
      similarity: cosine(vector, example.vector),
    }))
    .sort((left, right) => right.similarity - left.similarity);
  const best = matches[0];
  const rival = matches.find((match) => match.issueClass !== best?.issueClass);
  if (!best || !rival)
    throw new InputError(
      "Reference embeddings must include competing issue classes.",
    );
  const classMargin = best.similarity - rival.similarity;
  const accepted = acceptsClassification(best.similarity, classMargin, policy);
  return {
    issueClass: accepted ? best.issueClass : null,
    abstained: !accepted,
    topSimilarity: best.similarity,
    classMargin,
    matches: matches.slice(0, 3),
  };
}
