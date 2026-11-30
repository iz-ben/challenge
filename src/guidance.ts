import type { IssueClass } from "./schema";

export const documentationSources = {
  environments:
    "https://developers.cloudflare.com/workers/wrangler/environments/",
  bindings: "https://developers.cloudflare.com/workers/runtime-apis/bindings/",
  permissions:
    "https://developers.cloudflare.com/workers/authorization/workers/",
};

const guidance: Record<IssueClass, { checks: string[]; sources: string[] }> = {
  missing_binding: {
    checks: [
      "Compare the exact binding alias in code with the declaration for the selected environment.",
      "Confirm the binding type and configuration completeness; separately managed secrets cannot be verified from Wrangler text alone.",
      "Do not infer resource existence or deployed-version configuration from an absent pasted declaration.",
    ],
    sources: [documentationSources.bindings, documentationSources.environments],
  },
  environment_config_mismatch: {
    checks: [
      "Confirm the literal --env/-e selection and the configuration file used by deployment.",
      "KV, R2, D1, service, Durable Object, queue, and AI bindings and vars must be declared in each named environment.",
      "Static assets settings inherit from the top level unless the named environment overrides the assets configuration.",
      "Do not change account resources to fix a configuration mismatch without confirming the intended environment.",
    ],
    sources: [documentationSources.environments],
  },
  deployment_permission_error: {
    checks: [
      "Ask for authentication method and reported role/resource scope, never the credential value.",
      "Existing-Worker updates need scoped Workers Editor; first creation needs Workers product Admin.",
      "Changing Routes or Custom Domains additionally needs the appropriate zone permission.",
      "Separate locally correctable authentication from administrator-controlled account access; an authorization failure alone does not establish a Cloudflare fault.",
    ],
    sources: [documentationSources.permissions],
  },
};

export function lookupGuidance(issueClass: IssueClass) {
  const entry = guidance[issueClass];
  return { checks: [...entry.checks], sources: [...entry.sources] };
}
