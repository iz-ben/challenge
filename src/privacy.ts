import { type DiagnosticInput, inputSchema } from "./schema";

export function redact(text: string): string {
  return text
    .replace(
      /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g,
      "[REDACTED PRIVATE KEY]",
    )
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [REDACTED]")
    .replace(/\b(?:ghp_|github_pat_)[A-Za-z0-9_]+\b/g, "[REDACTED TOKEN]")
    .replace(
      /\b((?:CLOUDFLARE_API_TOKEN|CLOUDFLARE_AI_TOKEN|CLOUDFLARE_API_KEY|API_TOKEN|API_KEY|PASSWORD|SECRET)=)([^\s"']+)/g,
      "$1[REDACTED]",
    )
    .replace(
      /((?:["']?)(?:api[_-]?token|api[_-]?key|password|secret|CLOUDFLARE_API_TOKEN|CLOUDFLARE_AI_TOKEN)(?:["']?)\s*[:=]\s*["'])([^"'\r\n]*)(["'])/gi,
      "$1[REDACTED]$3",
    );
}

export function sanitizeDiagnosticInput(
  input: DiagnosticInput,
): DiagnosticInput {
  return inputSchema.parse({
    ...input,
    error: redact(input.error),
    configuration: redact(input.configuration),
    command: redact(input.command),
    wranglerVersion: redact(input.wranglerVersion),
    expectedBinding: redact(input.expectedBinding),
  });
}
