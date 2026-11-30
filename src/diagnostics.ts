import { inspectConfiguration } from "./configuration";
import { documentationSources, lookupGuidance } from "./guidance";
import type { DiagnosticInput, DiagnosticReport, IssueClass } from "./schema";

const environmentSource = documentationSources.environments;
const bindingSource = documentationSources.bindings;
const permissionsSource = documentationSources.permissions;

export function diagnose(
  input: DiagnosticInput,
  candidateClass?: IssueClass,
): DiagnosticReport {
  const inspection = inspectConfiguration(input);
  const location = inspection.environment
    ? `environment "${inspection.environment}"`
    : "top-level configuration";
  const report: DiagnosticReport = {
    mode: "deterministic",
    issueClass: "unsupported",
    disposition: "needs_evidence",
    title: "The supplied evidence does not establish a supported failure.",
    evidence: [`Inspected ${location}.`],
    questions: [],
    steps: [],
    sources: [environmentSource, bindingSource],
    observations: [
      {
        tool: "inspect_configuration",
        findings: [
          `Selected ${location}.`,
          `Declared supported bindings: ${inspection.bindings.join(", ") || "none"}.`,
        ],
      },
    ],
    escalationSummary: null,
  };
  const permissionError =
    /\b(authentication|authorization|unauthorized|forbidden|permission(?:s)?|access denied)\b|\b(?:10000|9109)\b/i.test(
      input.error,
    ) ||
    (candidateClass === "deployment_permission_error" &&
      /\bCloudflare deployment API rejects access\b/i.test(input.error));
  const bindingError =
    /\b(binding|bindings)\b|cannot read properties of undefined/i.test(
      input.error,
    ) ||
    ((candidateClass === "missing_binding" ||
      candidateClass === "environment_config_mismatch") &&
      Boolean(input.expectedBinding) &&
      /\bundefined\b/i.test(input.error));

  if (!input.command) {
    report.questions.push(
      "What exact deployment command did you run, including any --env or -e flag?",
    );
  }
  if (inspection.environment && !inspection.environmentExists) {
    report.issueClass = "environment_config_mismatch";
    report.title =
      "The selected environment is not present in the supplied configuration.";
    report.evidence.push(
      `No env.${inspection.environment} section was supplied.`,
    );
    report.questions.push(
      "Is this the complete configuration used by that command, including the file selected with --config?",
    );
    report.steps.push(
      "Check the environment spelling and configuration file before changing or retrying deployment.",
    );
  } else if (permissionError && bindingError) {
    report.title =
      "Both binding and permission symptoms are present; the failing stage is unclear.";
    report.questions.push(
      "Supply the first deployment failure and identify whether it occurs during upload or after the Worker starts.",
    );
  } else if (permissionError) {
    report.issueClass = "deployment_permission_error";
    report.title =
      "The error indicates an authentication or permission problem.";
    report.evidence.push(
      "The redacted error contains a permission/authentication indicator.",
    );
    report.sources.push(permissionsSource);
    report.observations.push({
      tool: "inspect_permission_error",
      findings: [
        "Account access was not queried; permission context is user-reported.",
      ],
    });
    if (input.permissionContext === "account_role" && input.command) {
      report.disposition = "account_admin";
      report.evidence.push("The developer reports an account-role limitation.");
      report.steps.push(
        "Ask the account administrator to verify access to the intended Worker/account and grant only the required role.",
      );
    } else if (input.permissionContext === "credentials" && input.command) {
      report.disposition = "developer_action";
      report.evidence.push(
        "The developer reports an expired, missing, or incorrectly selected credential.",
      );
      report.steps.push(
        "Check the selected authentication method and intended account locally; never paste token values here.",
      );
    } else {
      report.questions.push(
        "Are you using OAuth or an account-owned API token, and what scope/role is reported for the intended account? Do not send the credential.",
      );
      report.questions.push(
        "Is this the first creation of a Worker, or an update to an existing Worker?",
      );
    }
  } else if (bindingError && input.expectedBinding) {
    report.observations.push({
      tool: "compare_bindings",
      findings: [
        `Expected binding: ${input.expectedBinding}.`,
        `Present in selected supported configuration: ${inspection.bindings.includes(input.expectedBinding)}.`,
      ],
    });
    if (inspection.bindings.includes(input.expectedBinding)) {
      report.issueClass = "missing_binding";
      report.title =
        "The expected binding is declared; the error needs more runtime/deployment evidence.";
      report.questions.push(
        "Does the failing Worker version use this configuration, and is the binding name in code identical?",
      );
    } else if (inspection.unknownBindingGroups.length) {
      report.title =
        "This configuration includes binding types outside the supported checks.";
      report.questions.push(
        `Provide the relevant binding declaration; these groups are not inspected: ${inspection.unknownBindingGroups.join(", ")}.`,
      );
    } else if (
      inspection.environment &&
      inspection.topLevelBindings.includes(input.expectedBinding)
    ) {
      report.issueClass = "environment_config_mismatch";
      report.title =
        "The binding is declared at the top level but not in the selected environment.";
      report.evidence.push(
        `${input.expectedBinding} appears at the top level but not in ${location}.`,
      );
      report.disposition = "developer_action";
      report.steps.push(
        `Check the intended declaration of ${input.expectedBinding} in ${location}, including binding-specific inheritance or override rules.`,
      );
    } else {
      report.issueClass = "missing_binding";
      report.title =
        "The expected binding is absent from the supplied supported configuration.";
      report.evidence.push(
        `${input.expectedBinding} is not among the declared supported bindings in ${location}.`,
      );
      report.questions.push(
        "Is this a configuration-defined binding, rather than a secret managed separately, and is the relevant configuration complete?",
      );
      report.steps.push(
        "Compare the binding name in code with its declaration. Only add or rename a binding after confirming its type and resource.",
      );
    }
  } else if (bindingError) {
    report.issueClass = "missing_binding";
    report.title =
      "The error may involve a binding, but the expected name is missing.";
    report.questions.push(
      "What exact binding name and type does the code expect? Do not supply secret values.",
    );
  } else {
    report.questions.push(
      "Supply the exact first deployment error and Wrangler version. This tool only covers bindings, environment mismatches, and deployment permissions.",
    );
  }
  if (report.issueClass !== "unsupported") {
    const guidance = lookupGuidance(report.issueClass);
    report.observations.push({
      tool: "lookup_guidance",
      findings: guidance.checks.map(
        (check) => `Guidance, not observed evidence: ${check}`,
      ),
    });
    report.sources = [...new Set([...report.sources, ...guidance.sources])];
  }
  if (!input.command) report.disposition = "needs_evidence";
  if (
    report.disposition === "account_admin" ||
    report.disposition === "possible_cloudflare_support"
  ) {
    report.escalationSummary = [
      `Recipient: ${report.disposition === "account_admin" ? "Account administrator" : "Cloudflare Support (subject to entitlement)"}`,
      `Issue: ${report.title}`,
      `Evidence:\n${report.evidence.map((value) => `- ${value}`).join("\n")}`,
      `Checks:\n${report.observations.map((value) => `- ${value.tool}: ${value.findings.join(" ")}`).join("\n")}`,
      "Attempted fixes: none verified by this diagnostic run.",
      `Unresolved questions: ${report.questions.join(" ") || "Administrator must verify the reported access limitation."}`,
      "Routing reason: reported account-role limitation; no Cloudflare platform fault has been established.",
    ].join("\n\n");
  }
  return report;
}
