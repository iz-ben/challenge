import type { CandidateProvider } from "./agent-candidate";
import { embeddingDimensions, embeddingModel } from "./classifier";
import {
  type ConversationProvider,
  conversationModel,
  conversationRequest,
  maximumOutputTokens,
} from "./conversation";
import { DemoControlError } from "./demo-control-error";
import type { DemoControls } from "./demo-controls";
import { embeddingInput } from "./embeddings";
import { InputError } from "./errors";

export function budgetedProviders(
  provider: ConversationProvider,
  candidate: CandidateProvider | undefined,
  controls: DurableObjectStub<DemoControls>,
  turnId: string,
) {
  async function reserve(
    model: typeof embeddingModel | typeof conversationModel,
    payload: unknown,
    signal: AbortSignal,
  ) {
    if (signal.aborted)
      throw new InputError(
        "Agent turn was cancelled by session reset or expiry.",
      );
    // UTF-8 payload bytes plus template headroom are conservative credits,
    // not an exact tokenizer count. Never refund failed/unknown usage.
    const input =
      new TextEncoder().encode(JSON.stringify(payload)).byteLength + 1024;
    const result = await controls.reserve({
      model,
      input,
      output: model === conversationModel ? maximumOutputTokens : 0,
      turnId,
    });
    if ("error" in result) throw new DemoControlError(result);
    if (signal.aborted)
      throw new InputError(
        "Agent turn was cancelled by session reset or expiry.",
      );
  }
  return {
    provider: {
      async decide(messages, signal, schema) {
        await reserve(
          conversationModel,
          conversationRequest(messages, schema),
          signal,
        );
        return provider.decide(messages, signal, schema);
      },
    } satisfies ConversationProvider,
    candidate: candidate
      ? ({
          async classify(input, signal) {
            await reserve(
              embeddingModel,
              {
                input: [embeddingInput(input)],
                dimensions: embeddingDimensions,
                encoding_format: "float",
              },
              signal,
            );
            return candidate.classify(input, signal);
          },
        } satisfies CandidateProvider)
      : undefined,
  };
}
