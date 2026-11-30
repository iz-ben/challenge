import { z } from "zod";
import {
  classificationPrefix,
  embeddingDimensions,
  embeddingModel,
} from "./classifier";
import { inspectConfiguration } from "./configuration";
import { InputError } from "./errors";
import { sanitizeDiagnosticInput } from "./privacy";
import type { DiagnosticInput } from "./schema";
import { workersAiRestClient } from "./workers-ai-rest";

export const maximumEmbeddingInputBytes = 8192;
export const maximumEmbeddingBatchSize = 16;
export const evidenceFormatVersion = "wrangler-evidence-v2";

export const embeddingVectorSchema = z
  .array(z.number().finite())
  .length(embeddingDimensions)
  .refine(
    (vector) => vector.some((value) => value !== 0),
    "An embedding must have non-zero magnitude.",
  );

const responseSchema = z
  .object({
    object: z.literal("list"),
    model: z.string().optional(),
    data: z.array(
      z.object({
        object: z.literal("embedding"),
        index: z.number().int().nonnegative(),
        embedding: embeddingVectorSchema,
      }),
    ),
    usage: z
      .object({
        prompt_tokens: z.number().int().nonnegative().optional(),
      })
      .loose()
      .optional(),
  })
  .loose();

export interface EmbeddingBatch {
  vectors: number[][];
  promptTokens: number | null;
}

export interface EmbeddingProvider {
  embed(inputs: string[], signal?: AbortSignal): Promise<EmbeddingBatch>;
}

export function embeddingInput(input: DiagnosticInput): string {
  const clean = sanitizeDiagnosticInput(input);
  if (
    new TextEncoder().encode(JSON.stringify(clean)).byteLength >
    maximumEmbeddingInputBytes
  )
    throw new InputError(
      "Embedding evidence exceeds the conservative 8,192-byte input budget. Supply a smaller relevant configuration; nothing is silently truncated.",
    );
  const inspection = inspectConfiguration(clean);
  const expected = clean.expectedBinding;
  const text =
    classificationPrefix +
    [
      `Deployment error: ${clean.error}`,
      `Deployment command: ${clean.command || "not supplied"}`,
      `Wrangler version: ${clean.wranglerVersion || "not supplied"}`,
      `Selected environment: ${inspection.environment ?? "top-level"}`,
      `Selected environment declaration: ${inspection.environmentExists ? "present" : "absent"}`,
      `Expected binding alias: ${expected || "not supplied"}`,
      `Expected alias in selected configuration: ${expected ? (inspection.bindings.includes(expected) ? "present" : "absent") : "not supplied"}`,
      `Expected alias at top level: ${expected ? (inspection.topLevelBindings.includes(expected) ? "present" : "absent") : "not supplied"}`,
      `Selected supported aliases: ${inspection.bindings.join(", ") || "none"}`,
      `Top-level supported aliases: ${inspection.topLevelBindings.join(", ") || "none"}`,
      `Uninspected binding groups: ${inspection.unknownBindingGroups.join(", ") || "none"}`,
      `User-reported permission context: ${clean.permissionContext}`,
    ].join("\n");
  if (new TextEncoder().encode(text).byteLength > maximumEmbeddingInputBytes)
    throw new InputError(
      "Embedding evidence exceeds the conservative 8,192-byte input budget. Supply a smaller relevant configuration; nothing is silently truncated.",
    );
  return text;
}

export function validateEmbeddingInputs(inputs: string[]): void {
  if (!inputs.length || inputs.length > maximumEmbeddingBatchSize)
    throw new InputError(
      `Embedding batches require 1-${maximumEmbeddingBatchSize} inputs.`,
    );
  if (
    inputs.some(
      (input) =>
        !input.startsWith(classificationPrefix) ||
        new TextEncoder().encode(input).byteLength > maximumEmbeddingInputBytes,
    )
  )
    throw new InputError(
      "Embedding inputs must use the classification prefix and fit the configured byte budget.",
    );
}

export function decodeEmbeddingResponse(
  raw: unknown,
  count: number,
): EmbeddingBatch {
  const result = responseSchema.safeParse(raw);
  if (!result.success)
    throw new InputError(
      "Workers AI returned malformed, non-finite, zero, or incorrectly sized embedding data.",
    );
  const response = result.data;
  if (
    response.model !== undefined &&
    response.model !== embeddingModel &&
    response.model !== "embeddinggemma-2"
  )
    throw new InputError(
      "Workers AI returned embeddings from an unexpected model.",
    );
  if (
    response.data.length !== count ||
    new Set(response.data.map((entry) => entry.index)).size !== count ||
    response.data.some((entry) => entry.index >= count)
  )
    throw new InputError(
      "Workers AI embedding indexes do not match the requested inputs.",
    );
  return {
    vectors: [...response.data]
      .sort((left, right) => left.index - right.index)
      .map((entry) => entry.embedding),
    promptTokens: response.usage?.prompt_tokens ?? null,
  };
}

export function bindingEmbeddingProvider(ai: Ai): EmbeddingProvider {
  return {
    async embed(inputs, signal) {
      validateEmbeddingInputs(inputs);
      const response = await ai.run(
        embeddingModel,
        {
          input: inputs,
          dimensions: embeddingDimensions,
          encoding_format: "float",
        },
        { signal },
      );
      return decodeEmbeddingResponse(response, inputs.length);
    },
  };
}

export function restEmbeddingProvider(
  accountId: string,
  token: string,
  fetcher: typeof fetch = fetch,
): EmbeddingProvider {
  const client = workersAiRestClient(accountId, token, fetcher);
  return {
    async embed(inputs, signal) {
      validateEmbeddingInputs(inputs);
      const raw = await client.run(
        embeddingModel,
        {
          input: inputs,
          dimensions: embeddingDimensions,
          encoding_format: "float",
        },
        signal,
      );
      return decodeEmbeddingResponse(raw, inputs.length);
    },
  };
}
