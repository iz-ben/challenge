import { z } from "zod";
import { embeddingModel } from "./classifier";
import { corpusCases } from "./corpus";
import rawIndex from "./data/demo-embedding-index.json" with { type: "json" };
import {
  classifyEvidence,
  type EmbeddingIndex,
  loadEmbeddingIndex,
} from "./embedding-index";
import type { EmbeddingProvider } from "./embeddings";
import type { DiagnosticInput } from "./schema";
import { issueClassSchema } from "./schema";

export const unavailableCandidate = {
  status: "unavailable" as const,
  reason: "validated-index-not-configured" as const,
};
export const classifiedCandidateSchema = z
  .object({
    status: z.literal("classified"),
    model: z.literal(embeddingModel),
    diagnosticAuthority: z.literal("candidate-only"),
    issueClass: issueClassSchema.nullable(),
    abstained: z.boolean(),
    topSimilarity: z.number().finite().min(-1).max(1),
    classMargin: z.number().finite().min(0).max(2),
    matches: z
      .array(
        z
          .object({
            id: z.string().min(1).max(100),
            issueClass: issueClassSchema,
            similarity: z.number().finite().min(-1).max(1),
          })
          .strict(),
      )
      .min(1)
      .max(3),
    promptTokens: z.number().int().nonnegative().nullable(),
    corpusHash: z.string().regex(/^[a-f0-9]{64}$/),
    indexGeneratedAt: z.iso.datetime(),
  })
  .strict()
  .refine(
    (candidate) => candidate.abstained === (candidate.issueClass === null),
    "Candidate acceptance and label disagree.",
  );
export const candidateSchema = z.union([
  z
    .object({
      status: z.literal("unavailable"),
      reason: z.literal("validated-index-not-configured"),
    })
    .strict(),
  classifiedCandidateSchema,
]);
export type ClassifiedCandidate = z.infer<typeof classifiedCandidateSchema>;
export interface CandidateProvider {
  classify(
    input: DiagnosticInput,
    signal: AbortSignal,
  ): Promise<ClassifiedCandidate>;
}
let indexPromise: Promise<EmbeddingIndex> | undefined;
export function loadDemoIndex() {
  indexPromise ??= loadEmbeddingIndex(rawIndex, corpusCases);
  return indexPromise;
}
export function indexedCandidateProvider(
  provider: EmbeddingProvider,
  index: () => Promise<EmbeddingIndex> = loadDemoIndex,
): CandidateProvider {
  return {
    async classify(input, signal) {
      const validatedIndex = await index();
      signal.throwIfAborted();
      const candidate = await classifyEvidence(
        provider,
        validatedIndex,
        input,
        signal,
      );
      return classifiedCandidateSchema.parse({
        ...candidate,
        status: "classified",
        corpusHash: validatedIndex.corpusHash,
        indexGeneratedAt: validatedIndex.generatedAt,
      });
    },
  };
}
