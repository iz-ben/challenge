import { describe, expect, it } from "vitest";
import { redact } from "../src/privacy";

describe("recognizable credential redaction", () => {
  it("preserves parseable configuration while removing common credential values", () => {
    const configuration =
      '{"vars":{"API_TOKEN":"private-value","PASSWORD":"private-pass","CACHE":"public-name"}}';
    const result = redact(configuration);
    expect(JSON.parse(result)).toEqual({
      vars: {
        API_TOKEN: "[REDACTED]",
        PASSWORD: "[REDACTED]",
        CACHE: "public-name",
      },
    });
  });

  it("removes bearer credentials, pasted private keys, and shell token assignments", () => {
    expect(redact("Authorization: Bearer fake-token-value")).toBe(
      "Authorization: Bearer [REDACTED]",
    );
    expect(
      redact(
        "-----BEGIN PRIVATE KEY-----\nfake-key\n-----END PRIVATE KEY-----",
      ),
    ).toBe("[REDACTED PRIVATE KEY]");
    expect(redact("CLOUDFLARE_API_TOKEN=fake-value wrangler deploy")).toBe(
      "CLOUDFLARE_API_TOKEN=[REDACTED] wrangler deploy",
    );
  });
});
