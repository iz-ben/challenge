import { z } from "zod";
import { InputError } from "./errors";

const allowedModels = [
  "@cf/google/embeddinggemma-2",
  "@cf/cloudflare/clef-flash",
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
] as const;
export type RestModel = (typeof allowedModels)[number];
export interface WorkersAiRestClient {
  run(model: RestModel, input: unknown, signal?: AbortSignal): Promise<unknown>;
}

export function workersAiRestClient(
  accountId: string,
  token: string,
  fetcher: typeof fetch = fetch,
): WorkersAiRestClient {
  if (!/^[a-f0-9]{32}$/i.test(accountId) || !token.trim())
    throw new InputError(
      "Set a valid CLOUDFLARE_ACCOUNT_ID and a separate CLOUDFLARE_AI_TOKEN with Workers AI Read/Edit permissions.",
    );
  return {
    async run(model, input, signal) {
      if (!allowedModels.includes(model))
        throw new InputError("Unapproved Workers AI model.");
      let response: Response;
      try {
        response = await fetcher(
          `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${model}`,
          {
            method: "POST",
            headers: {
              authorization: `Bearer ${token}`,
              "content-type": "application/json",
            },
            body: JSON.stringify(input),
            signal: AbortSignal.any([
              AbortSignal.timeout(60000),
              ...(signal ? [signal] : []),
            ]),
          },
        );
      } catch (error) {
        if (
          error instanceof TypeError ||
          (error instanceof Error &&
            ["AbortError", "TimeoutError"].includes(error.name))
        )
          throw new InputError(
            "Workers AI could not be reached within the request timeout; no successful result is being reported.",
          );
        throw error;
      }
      if (!response.ok)
        throw new InputError(
          `Workers AI REST request failed with HTTP ${response.status}. Verify the separate AI token's permissions, model availability, and quota.`,
        );
      let raw: unknown;
      try {
        raw = await response.json();
      } catch (error) {
        if (error instanceof SyntaxError)
          throw new InputError("Workers AI returned a non-JSON response.");
        throw error;
      }
      const envelope = z
        .object({ success: z.literal(true), result: z.unknown() })
        .loose()
        .safeParse(raw);
      if (!envelope.success)
        throw new InputError(
          "Workers AI REST reported an unsuccessful or malformed response.",
        );
      return envelope.data.result;
    },
  };
}
