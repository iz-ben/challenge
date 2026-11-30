import { z } from "zod";
import { InputError } from "./errors";

const responseSchema = z
  .object({
    response: z.union([z.string(), z.record(z.string(), z.unknown())]),
    usage: z
      .object({
        prompt_tokens: z.number().int().nonnegative().optional(),
        completion_tokens: z.number().int().nonnegative().optional(),
      })
      .loose()
      .optional(),
  })
  .loose();

export function decodeWorkersAiJson(raw: unknown) {
  const parsed = responseSchema.safeParse(raw);
  if (!parsed.success)
    throw new InputError("Workers AI returned malformed JSON output or usage.");
  const response = parsed.data.response;
  const serialized =
    typeof response === "string" ? response : JSON.stringify(response);
  if (new TextEncoder().encode(serialized).byteLength > 4096)
    throw new InputError("Workers AI returned oversized JSON output.");
  let value: unknown = response;
  if (typeof response === "string") {
    try {
      value = JSON.parse(response);
    } catch (error) {
      if (error instanceof SyntaxError)
        throw new InputError("Workers AI returned non-JSON output.");
      throw error;
    }
  }
  return {
    value,
    responseEncoding:
      typeof response === "string"
        ? ("json_string" as const)
        : ("json_object" as const),
    promptTokens: parsed.data.usage?.prompt_tokens ?? null,
    completionTokens: parsed.data.usage?.completion_tokens ?? null,
  };
}
