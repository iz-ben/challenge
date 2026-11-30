import { z } from "zod";
import { candidateSchema } from "./agent-candidate";
import { inputSchema, issueClassSchema } from "./schema";

export const agentSubmissionSchema = z
  .object({
    id: z.uuid(),
    input: inputSchema,
    message: z.string().trim().max(2000).default(""),
  })
  .strict();

export const toolRequestSchema = z.discriminatedUnion("tool", [
  z.object({ tool: z.literal("inspect_configuration") }).strict(),
  z.object({ tool: z.literal("compare_bindings") }).strict(),
  z.object({ tool: z.literal("inspect_permission_error") }).strict(),
  z
    .object({
      tool: z.literal("lookup_guidance"),
      issueClass: issueClassSchema,
    })
    .strict(),
]);

export const agentActionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("tool"), request: toolRequestSchema }).strict(),
  z.object({ kind: z.literal("ask") }).strict(),
  z.object({ kind: z.literal("finish") }).strict(),
]);

const text = z.string().max(2048);
const sources = z
  .array(
    z
      .url()
      .refine((url) => new URL(url).hostname === "developers.cloudflare.com"),
  )
  .max(10);
export const toolResultSchema = z
  .object({
    tool: z.enum([
      "inspect_configuration",
      "compare_bindings",
      "inspect_permission_error",
      "lookup_guidance",
    ]),
    findings: z.array(text).max(20),
    sources,
    provenance: z.enum([
      "parsed_configuration",
      "user_report",
      "curated_guidance",
    ]),
  })
  .strict();

export const agentReportSchema = z
  .object({
    mode: z.literal("agent"),
    issueClass: issueClassSchema.or(z.literal("unsupported")),
    disposition: z.enum([
      "developer_action",
      "needs_evidence",
      "account_admin",
      "possible_cloudflare_support",
    ]),
    title: text,
    evidence: z.array(text).max(20),
    questions: z.array(text).max(20),
    steps: z.array(text).max(20),
    sources,
    observations: z
      .array(
        z
          .object({
            tool: toolResultSchema.shape.tool,
            findings: z.array(text).max(20),
          })
          .strict(),
      )
      .max(5),
    escalationSummary: z.string().max(16384).nullable(),
  })
  .strict();

export const agentTurnSchema = agentSubmissionSchema
  .extend({
    createdAt: z.iso.datetime(),
    report: agentReportSchema,
    trace: z
      .array(
        z
          .object({
            request: toolRequestSchema,
            result: toolResultSchema,
            durationMs: z.number().finite().nonnegative(),
          })
          .strict(),
      )
      .max(5),
    model: z.literal("@cf/meta/llama-3.3-70b-instruct-fp8-fast"),
    promptVersion: z.enum([
      "workers-triage-agent-v1",
      "workers-triage-agent-v2",
      "workers-triage-agent-v3",
    ]),
    modelRequests: z.number().int().min(1).max(6),
    usage: z
      .object({
        promptTokens: z.number().int().nonnegative().nullable(),
        completionTokens: z.number().int().nonnegative().nullable(),
      })
      .strict(),
    candidate: candidateSchema,
  })
  .strict();

export type ToolRequest = z.infer<typeof toolRequestSchema>;
export type ToolResult = z.infer<typeof toolResultSchema>;
export type AgentTurn = z.infer<typeof agentTurnSchema>;
