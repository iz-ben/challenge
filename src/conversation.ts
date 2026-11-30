import { z } from "zod";
import { agentActionSchema } from "./agent-schema";
import { InputError } from "./errors";
import { decodeWorkersAiJson } from "./workers-ai-json";

export const conversationModel = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
export const maximumContextBytes = 12000;
export const maximumOutputTokens = 512;
export const modelTimeoutMs = 15000;

export interface ConversationMessage {
  role: "system" | "user";
  content: string;
}

export interface ConversationProvider {
  decide(
    messages: ConversationMessage[],
    signal: AbortSignal,
  ): Promise<unknown>;
}

export function validateConversationContext(
  messages: ConversationMessage[],
): void {
  if (
    new TextEncoder().encode(JSON.stringify(messages)).byteLength >
    maximumContextBytes
  )
    throw new InputError(
      "Agent context exceeds the conservative 12,000-byte budget. Supply smaller relevant evidence or reset; no history was silently discarded.",
    );
}

export interface ConversationBinding {
  run(
    model: typeof conversationModel,
    inputs: AiModels[typeof conversationModel]["inputs"],
    options: AiOptions,
  ): Promise<unknown>;
}

export function bindingConversationProvider(
  ai: ConversationBinding,
): ConversationProvider {
  return {
    async decide(messages, signal) {
      validateConversationContext(messages);
      return ai.run(
        conversationModel,
        {
          messages,
          max_tokens: maximumOutputTokens,
          temperature: 0,
          stream: false,
          response_format: {
            type: "json_schema",
            json_schema: z.toJSONSchema(agentActionSchema),
          },
        },
        { signal },
      );
    },
  };
}

export function decodeConversationResponse(raw: unknown) {
  const parsed = decodeWorkersAiJson(raw);
  const result = agentActionSchema.safeParse(parsed.value);
  if (!result.success)
    throw new InputError(
      "Workers AI returned an invalid decision or an unapproved tool/argument.",
    );
  return {
    action: result.data,
    promptTokens: parsed.promptTokens,
    completionTokens: parsed.completionTokens,
  };
}
