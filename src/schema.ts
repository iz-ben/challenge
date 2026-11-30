import { z } from "zod";
import type { AgentTurn } from "./agent-schema";

export const issueClassSchema = z.enum([
  "missing_binding",
  "environment_config_mismatch",
  "deployment_permission_error",
]);

export type IssueClass = z.infer<typeof issueClassSchema>;
export type Disposition =
  | "developer_action"
  | "needs_evidence"
  | "account_admin"
  | "possible_cloudflare_support";

export const inputSchema = z
  .object({
    error: z
      .string()
      .trim()
      .min(1, "Supply the redacted deployment error.")
      .max(8192),
    configuration: z
      .string()
      .trim()
      .min(1, "Supply a redacted Wrangler configuration.")
      .max(24576),
    format: z.enum(["jsonc", "toml"]),
    command: z.string().trim().max(1024).default(""),
    wranglerVersion: z.string().trim().max(64).default(""),
    expectedBinding: z.string().trim().max(128).default(""),
    permissionContext: z
      .enum(["unknown", "credentials", "account_role"])
      .default("unknown"),
  })
  .strict();

export type DiagnosticInput = z.infer<typeof inputSchema>;

export interface ToolObservation {
  tool:
    | "inspect_configuration"
    | "compare_bindings"
    | "inspect_permission_error"
    | "lookup_guidance";
  findings: string[];
}

export interface DiagnosticReport {
  mode: "deterministic" | "agent";
  issueClass: IssueClass | "unsupported";
  disposition: Disposition;
  title: string;
  evidence: string[];
  questions: string[];
  steps: string[];
  sources: string[];
  observations: ToolObservation[];
  escalationSummary: string | null;
}

export interface SessionTurn {
  id: string;
  createdAt: string;
  input: DiagnosticInput;
  report: DiagnosticReport;
}

export interface SessionState {
  turns: SessionTurn[];
  agentTurns?: AgentTurn[];
  expiresAt: number;
}
