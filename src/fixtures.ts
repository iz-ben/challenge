import type { DiagnosticInput, Disposition, IssueClass } from "./schema";

export interface Fixture {
  id: string;
  title: string;
  split: "reference" | "evaluation";
  input: DiagnosticInput;
  expectedClass: IssueClass | "unsupported";
  expectedDisposition: Disposition;
  sources: string[];
}

const defaults = {
  format: "jsonc" as const,
  command: "wrangler deploy",
  wranglerVersion: "4",
  expectedBinding: "",
  permissionContext: "unknown" as const,
};
const environments =
  "https://developers.cloudflare.com/workers/wrangler/environments/";
const permissions =
  "https://developers.cloudflare.com/workers/authorization/workers/";

export const fixtures: Fixture[] = [
  {
    id: "binding-reference",
    title: "Missing KV binding",
    split: "reference",
    input: {
      ...defaults,
      error: "The CACHE binding is undefined.",
      configuration: '{"name":"demo","kv_namespaces":[]}',
      expectedBinding: "CACHE",
    },
    expectedClass: "missing_binding",
    expectedDisposition: "needs_evidence",
    sources: [environments],
  },
  {
    id: "environment-reference",
    title: "Staging binding not inherited",
    split: "reference",
    input: {
      ...defaults,
      error: "The CACHE binding is undefined.",
      command: "wrangler deploy --env staging",
      configuration:
        '{"name":"demo","kv_namespaces":[{"binding":"CACHE","id":"REDACTED"}],"env":{"staging":{}}}',
      expectedBinding: "CACHE",
    },
    expectedClass: "environment_config_mismatch",
    expectedDisposition: "developer_action",
    sources: [environments],
  },
  {
    id: "permission-reference",
    title: "Account administrator required",
    split: "reference",
    input: {
      ...defaults,
      error: "Deployment forbidden: insufficient permissions.",
      configuration: '{"name":"demo"}',
      permissionContext: "account_role",
    },
    expectedClass: "deployment_permission_error",
    expectedDisposition: "account_admin",
    sources: [permissions],
  },
  {
    id: "binding-evaluation",
    title: "R2 name mismatch",
    split: "evaluation",
    input: {
      ...defaults,
      error: "Binding UPLOADS is missing.",
      format: "toml",
      configuration:
        'name = "demo"\n[[r2_buckets]]\nbinding = "FILES"\nbucket_name = "demo-files"',
      expectedBinding: "UPLOADS",
    },
    expectedClass: "missing_binding",
    expectedDisposition: "needs_evidence",
    sources: [environments],
  },
  {
    id: "environment-evaluation",
    title: "Production service binding",
    split: "evaluation",
    input: {
      ...defaults,
      error: "Binding SEARCH is not defined.",
      format: "toml",
      command: "wrangler deploy -e production",
      configuration:
        'name = "demo"\n[[services]]\nbinding = "SEARCH"\nservice = "search"\n[env.production]\nname = "demo-production"',
      expectedBinding: "SEARCH",
    },
    expectedClass: "environment_config_mismatch",
    expectedDisposition: "developer_action",
    sources: [environments],
  },
  {
    id: "permission-evaluation",
    title: "Expired credential",
    split: "evaluation",
    input: {
      ...defaults,
      error: "Authentication error [code: 10000].",
      configuration: '{"name":"demo"}',
      permissionContext: "credentials",
    },
    expectedClass: "deployment_permission_error",
    expectedDisposition: "developer_action",
    sources: [permissions],
  },
  {
    id: "unsupported-evaluation",
    title: "Application exception outside scope",
    split: "evaluation",
    input: {
      ...defaults,
      error: "TypeError: value.toUpperCase is not a function",
      configuration: '{"name":"demo"}',
    },
    expectedClass: "unsupported",
    expectedDisposition: "needs_evidence",
    sources: [environments],
  },
  {
    id: "ambiguous-evaluation",
    title: "Two competing symptoms",
    split: "evaluation",
    input: {
      ...defaults,
      error: "Forbidden. The DATABASE binding is missing.",
      configuration: '{"name":"demo"}',
      expectedBinding: "DATABASE",
    },
    expectedClass: "unsupported",
    expectedDisposition: "needs_evidence",
    sources: [environments, permissions],
  },
];
