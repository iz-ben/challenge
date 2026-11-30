import { type ToolRequest, toolResultSchema } from "./agent-schema";
import { inspectConfiguration } from "./configuration";
import { InputError } from "./errors";
import { documentationSources, lookupGuidance } from "./guidance";
import type { DiagnosticInput } from "./schema";

export function runDiagnosticTool(
  request: ToolRequest,
  input: DiagnosticInput,
) {
  if (request.tool === "lookup_guidance") {
    const guidance = lookupGuidance(request.issueClass);
    return toolResultSchema.parse({
      tool: request.tool,
      findings: guidance.checks.map(
        (check) => `Guidance, not observed evidence: ${check}`,
      ),
      sources: guidance.sources,
      provenance: "curated_guidance",
    });
  }
  if (request.tool === "inspect_permission_error") {
    return toolResultSchema.parse({
      tool: request.tool,
      findings: [
        `Reported permission context: ${input.permissionContext}.`,
        `Reported error codes: ${input.error.match(/\b(?:10000|9109)\b/g)?.join(", ") || "none recognized"}.`,
        "Authentication and account access were not queried; claims are user-reported.",
      ],
      sources: [documentationSources.permissions],
      provenance: "user_report",
    });
  }
  const inspection = inspectConfiguration(input);
  if (request.tool === "compare_bindings" && !input.expectedBinding)
    throw new InputError(
      "Binding comparison requires the exact expected binding alias.",
    );
  return toolResultSchema.parse({
    tool: request.tool,
    findings:
      request.tool === "compare_bindings"
        ? [
            `Expected binding: ${input.expectedBinding}.`,
            `Declared in selected supported configuration: ${inspection.bindings.includes(input.expectedBinding)}.`,
            `Declared at top level: ${inspection.topLevelBindings.includes(input.expectedBinding)}.`,
            "Resource existence, deployed versions, and separately managed secrets were not verified.",
          ]
        : [
            `Selected environment: ${inspection.environment ?? "top level"}.`,
            `Selected environment exists: ${inspection.environmentExists}.`,
            `Declared supported bindings: ${inspection.bindings.join(", ") || "none"}.`,
            `Uninspected binding groups: ${inspection.unknownBindingGroups.join(", ") || "none"}.`,
          ],
    sources: [documentationSources.environments, documentationSources.bindings],
    provenance: "parsed_configuration",
  });
}
