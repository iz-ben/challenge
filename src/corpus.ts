import { z } from "zod";
import { embeddingInput } from "./embeddings";
import { InputError } from "./errors";
import { fixtures } from "./fixtures";
import { documentationSources } from "./guidance";
import { redact } from "./privacy";
import { type DiagnosticInput, inputSchema, issueClassSchema } from "./schema";

export const corpusVersion = "workers-triage-corpus-v2";
export const corpusCaseSchema = z
  .object({
    id: z.string().min(1),
    scenario: z.string().min(1),
    split: z.enum(["reference", "tuning", "evaluation"]),
    input: inputSchema,
    expectedClass: issueClassSchema.or(z.literal("unsupported")),
    expectedDisposition: z.enum([
      "developer_action",
      "needs_evidence",
      "account_admin",
      "possible_cloudflare_support",
    ]),
    requiredEvidence: z.array(z.string().min(1)).min(1),
    sources: z
      .array(
        z
          .url()
          .refine(
            (url) => new URL(url).hostname === "developers.cloudflare.com",
            "Use an official Cloudflare documentation source.",
          ),
      )
      .min(1),
  })
  .strict();

export type CorpusCase = z.infer<typeof corpusCaseSchema>;

const environmentSource = documentationSources.environments;
const bindingSource = documentationSources.bindings;
const permissionSource = documentationSources.permissions;
const baseInput: DiagnosticInput = {
  error: "",
  configuration: '{"name":"demo"}',
  format: "jsonc",
  command: "wrangler deploy",
  wranglerVersion: "4",
  expectedBinding: "",
  permissionContext: "unknown",
};

function additionalCase(
  id: string,
  split: CorpusCase["split"],
  expectedClass: CorpusCase["expectedClass"],
  input: Partial<DiagnosticInput>,
  requiredEvidence: string[],
  expectedDisposition: CorpusCase["expectedDisposition"] = "needs_evidence",
): CorpusCase {
  return {
    id,
    scenario: id,
    split,
    expectedClass,
    expectedDisposition,
    input: { ...baseInput, ...input },
    requiredEvidence,
    sources: [
      expectedClass === "deployment_permission_error"
        ? permissionSource
        : expectedClass === "environment_config_mismatch"
          ? environmentSource
          : bindingSource,
    ],
  };
}

const additionalCases: CorpusCase[] = [
  additionalCase(
    "service-fetch-alias",
    "reference",
    "missing_binding",
    {
      error:
        "TypeError: cannot read properties of undefined (reading 'fetch') at env.PAYMENTS.fetch(request).",
      expectedBinding: "PAYMENTS",
      configuration:
        '{"services":[{"binding":"PAYMENT_SERVICE","service":"payments-demo"}],"vars":{"REGION":"test"}}',
    },
    [
      "The service alias used by code",
      "The complete service binding configuration",
    ],
  ),
  additionalCase(
    "queue-send-undeclared",
    "reference",
    "missing_binding",
    {
      error:
        "env.OUTBOX is undefined; the Worker cannot call OUTBOX.send after startup.",
      expectedBinding: "OUTBOX",
      configuration:
        '{"name":"publisher-demo","queues":{"consumers":[{"queue":"demo-inbox"}]},"vars":{"RETRY_COUNT":3}}',
    },
    [
      "Whether the code needs a producer rather than a consumer",
      "The producer alias declaration",
    ],
  ),
  additionalCase(
    "public-setting-alias",
    "reference",
    "missing_binding",
    {
      error:
        "Required public setting env.LOG_FORMAT is unavailable; initialization stops before processing requests.",
      expectedBinding: "LOG_FORMAT",
      configuration: '{"vars":{"LOG_LEVEL":"debug","REGION":"local"}}',
    },
    [
      "The public setting name used in code",
      "Whether the value is a var or a separately managed secret",
    ],
  ),
  additionalCase(
    "partial-kv-environment-list",
    "reference",
    "environment_config_mismatch",
    {
      error:
        "CACHE_METADATA binding disappeared after selecting integration; CACHE_CONTENT is still present.",
      expectedBinding: "CACHE_METADATA",
      command: "wrangler deploy --env integration",
      configuration:
        '{"kv_namespaces":[{"binding":"CACHE_METADATA","id":"REDACTED"},{"binding":"CACHE_CONTENT","id":"REDACTED"}],"env":{"integration":{"kv_namespaces":[{"binding":"CACHE_CONTENT","id":"REDACTED"}]}}}',
    },
    [
      "The selected environment",
      "The entire environment-specific KV list, which replaces rather than merges top-level bindings",
    ],
    "developer_action",
  ),
  additionalCase(
    "partial-public-settings",
    "reference",
    "environment_config_mismatch",
    {
      error:
        "LOG_LEVEL exists but FEATURE_FLAG is undefined in the test deployment.",
      expectedBinding: "FEATURE_FLAG",
      command: "wrangler deploy -e test",
      format: "toml",
      configuration:
        '[vars]\nLOG_LEVEL = "info"\nFEATURE_FLAG = "on"\n[env.test.vars]\nLOG_LEVEL = "debug"',
    },
    [
      "The literal environment selection",
      "Top-level and test vars; public vars do not merge across environments",
    ],
    "developer_action",
  ),
  additionalCase(
    "partial-durable-environment-list",
    "reference",
    "environment_config_mismatch",
    {
      error:
        "COORDINATOR is undefined in preview although the top-level Durable Object declaration names it.",
      expectedBinding: "COORDINATOR",
      command: "wrangler deploy --env preview",
      configuration:
        '{"durable_objects":{"bindings":[{"name":"COORDINATOR","class_name":"Coordinator"},{"name":"AUDIT","class_name":"Audit"}]},"env":{"preview":{"durable_objects":{"bindings":[{"name":"AUDIT","class_name":"Audit"}]}}}}',
    },
    [
      "The preview environment",
      "Which Durable Object aliases are explicitly redeclared in that environment",
    ],
    "developer_action",
  ),
  additionalCase(
    "account-target-not-authorized",
    "reference",
    "deployment_permission_error",
    {
      error:
        "Cloudflare API access denied for the deployment account. The administrator confirms this identity belongs to a different account.",
      permissionContext: "account_role",
      configuration: '{"name":"api-demo","account_id":"REDACTED"}',
    },
    [
      "The intended account, without credentials",
      "Administrator-reported membership and resource scope",
    ],
    "account_admin",
  ),
  additionalCase(
    "oauth-granular-authorization",
    "reference",
    "deployment_permission_error",
    {
      error:
        "Authorization failed when updating a granular-permission Worker using the selected OAuth session.",
    },
    [
      "OAuth versus an account-owned API token",
      "The required granular role and the intended Worker",
    ],
  ),
  additionalCase(
    "invalid-environment-credential",
    "reference",
    "deployment_permission_error",
    {
      error:
        "Authentication error while uploading the Worker. The developer confirms the local deployment credential is invalid, not a binding value.",
      permissionContext: "credentials",
    },
    [
      "The selected local credential source, not its value",
      "The account being deployed to",
    ],
    "developer_action",
  ),
  additionalCase(
    "d1-code-alias",
    "tuning",
    "missing_binding",
    {
      error:
        "env.LEDGER_DB is undefined when code calls prepare(); the declared database binding is LEDGER.",
      expectedBinding: "LEDGER_DB",
      configuration:
        '{"d1_databases":[{"binding":"LEDGER","database_name":"ledger-demo","database_id":"REDACTED"}]}',
    },
    [
      "The exact alias passed to the D1 code path",
      "The database binding declaration",
    ],
  ),
  additionalCase(
    "queue-producer-absent-consumer-present",
    "tuning",
    "missing_binding",
    {
      error:
        "Binding DISPATCH is unavailable in the publisher; queue consumers are configured but no producer alias exists.",
      expectedBinding: "DISPATCH",
      format: "toml",
      configuration:
        'name = "dispatch-demo"\n[[queues.consumers]]\nqueue = "dispatch-input"\n[vars]\nWORKER_MODE = "publisher"',
    },
    [
      "Whether the failing code sends or consumes messages",
      "The configuration-defined producer alias",
    ],
  ),
  additionalCase(
    "assets-only-environment-kv",
    "tuning",
    "environment_config_mismatch",
    {
      error:
        "STORAGE_INDEX binding is undefined in review; static assets still work.",
      expectedBinding: "STORAGE_INDEX",
      command: "wrangler deploy --env review",
      configuration:
        '{"kv_namespaces":[{"binding":"STORAGE_INDEX","id":"REDACTED"}],"assets":{"directory":"./public","binding":"STATIC"},"env":{"review":{"assets":{"directory":"./review-public","binding":"STATIC"}}}}',
    },
    [
      "The selected review environment",
      "Its KV declarations; assets configuration does not make other bindings inherit",
    ],
    "developer_action",
  ),
  additionalCase(
    "queue-environment-cross-check",
    "tuning",
    "environment_config_mismatch",
    {
      error:
        "PUBLISH binding is missing only in sandbox; the metrics producer is available there.",
      expectedBinding: "PUBLISH",
      command: "wrangler deploy -e sandbox",
      format: "toml",
      configuration:
        '[[queues.producers]]\nbinding = "PUBLISH"\nqueue = "publications"\n[[env.sandbox.queues.producers]]\nbinding = "METRICS"\nqueue = "sandbox-metrics"\n[[env.production.queues.producers]]\nbinding = "PUBLISH"\nqueue = "production-publications"',
    },
    [
      "The literal sandbox selection",
      "Top-level, sandbox, and production producer declarations",
    ],
    "developer_action",
  ),
  additionalCase(
    "worker-api-upload-authentication",
    "tuning",
    "deployment_permission_error",
    {
      error:
        "A request to the Cloudflare API (/accounts/REDACTED/workers/scripts/upload-demo) failed. Authentication error [code: 10000].",
      configuration: '{"name":"upload-demo","vars":{"BUILD_TARGET":"worker"}}',
    },
    [
      "The failing API stage",
      "Authentication method and reported account/Worker scope",
    ],
  ),
  additionalCase(
    "worker-editor-resource-denial",
    "tuning",
    "deployment_permission_error",
    {
      error:
        "Forbidden updating an existing Worker. The administrator confirms the selected member has no Editor access to this Worker.",
      permissionContext: "account_role",
      command: "wrangler deploy --env production",
      configuration: '{"env":{"production":{"name":"restricted-demo"}}}',
    },
    [
      "Whether this is an update rather than creation",
      "Administrator-reported Editor role and resource scope",
    ],
    "account_admin",
  ),
  additionalCase(
    "local-filesystem-permission-negative",
    "tuning",
    "unsupported",
    {
      error:
        "EACCES: permission denied opening node_modules/.cache/build.json. The local build stopped before any Cloudflare API upload.",
    },
    [
      "The local build stage and filesystem path; account permissions are not established by EACCES",
    ],
  ),
  additionalCase(
    "runtime-queue-payload-negative",
    "tuning",
    "unsupported",
    {
      error:
        "Deployment succeeded. The QUEUE.send call now rejects an invalid runtime message payload; the QUEUE binding is present.",
      configuration:
        '{"queues":{"producers":[{"binding":"QUEUE","queue":"runtime-demo"}]}}',
    },
    [
      "Whether deployment succeeded",
      "The runtime payload error rather than missing configuration or deployment access",
    ],
  ),
  additionalCase(
    "application-property-negative",
    "tuning",
    "unsupported",
    {
      error:
        "TypeError: Cannot read properties of undefined (reading 'customer') at order.customer. The failing object is application data, not an env binding.",
      configuration: '{"vars":{"APP_MODE":"test"}}',
    },
    ["The failing application expression and first runtime stack frame"],
  ),
  additionalCase(
    "d1-undeclared",
    "reference",
    "missing_binding",
    {
      error: "Binding DB is unavailable when the Worker reads its D1 database.",
      configuration: '{"name":"demo","d1_databases":[]}',
      expectedBinding: "DB",
    },
    [
      "The D1 binding name used in code",
      "The complete database binding declarations",
    ],
  ),
  additionalCase(
    "ai-alias-mismatch",
    "reference",
    "missing_binding",
    {
      error: "The AI binding used for inference is undefined.",
      configuration: '{"name":"demo","ai":{"binding":"INFERENCE"}}',
      expectedBinding: "AI",
    },
    ["The AI binding alias in code", "The AI binding declaration"],
  ),
  additionalCase(
    "durable-binding-absent",
    "reference",
    "missing_binding",
    {
      error:
        "The SESSION binding is missing from env; getByName cannot be called.",
      configuration: '{"name":"demo","durable_objects":{"bindings":[]}}',
      expectedBinding: "SESSION",
    },
    [
      "Durable Object binding declaration",
      "The implementing class and code alias",
    ],
  ),
  additionalCase(
    "unknown-qa-environment",
    "reference",
    "environment_config_mismatch",
    {
      error: "No environment named qa is configured.",
      command: "wrangler deploy --env qa",
      configuration: '{"name":"demo","env":{"staging":{}}}',
    },
    [
      "The selected environment flag",
      "The exact configuration file used by the command",
    ],
  ),
  additionalCase(
    "vars-not-inherited",
    "reference",
    "environment_config_mismatch",
    {
      error: "Binding FEATURE_MODE is undefined in staging.",
      command: "wrangler deploy -e staging",
      expectedBinding: "FEATURE_MODE",
      configuration: '{"vars":{"FEATURE_MODE":"on"},"env":{"staging":{}}}',
    },
    [
      "The selected environment",
      "Top-level and environment-specific public vars",
    ],
    "developer_action",
  ),
  additionalCase(
    "queue-not-inherited",
    "reference",
    "environment_config_mismatch",
    {
      error: "Queue producer binding EVENTS is missing in the test Worker.",
      command: "wrangler deploy --env test",
      expectedBinding: "EVENTS",
      configuration:
        '{"queues":{"producers":[{"binding":"EVENTS","queue":"demo-events"}]},"env":{"test":{}}}',
    },
    ["Queue producer declarations", "The environment used by deployment"],
    "developer_action",
  ),
  additionalCase(
    "editor-cannot-create",
    "reference",
    "deployment_permission_error",
    {
      error:
        "Forbidden when creating a new Worker. The token has Workers Editor, not Workers product Admin.",
    },
    ["Whether the Worker already exists", "The reported token role and scope"],
  ),
  additionalCase(
    "wrong-worker-scope",
    "reference",
    "deployment_permission_error",
    {
      error:
        "Deployment permission denied for api-worker. The account administrator reports access only to web-worker.",
      permissionContext: "account_role",
    },
    ["The intended Worker", "The administrator-reported resource scope"],
    "account_admin",
  ),
  additionalCase(
    "missing-authentication",
    "reference",
    "deployment_permission_error",
    {
      error: "Authentication failed: no credential selected in this shell.",
      permissionContext: "credentials",
    },
    [
      "The locally selected authentication method",
      "Whether a credential is configured",
    ],
    "developer_action",
  ),
  additionalCase(
    "service-undeclared",
    "tuning",
    "missing_binding",
    {
      error: "Binding BILLING is not defined for the service call.",
      expectedBinding: "BILLING",
      configuration: '{"name":"demo","services":[]}',
    },
    ["The service binding name in code", "Complete service declarations"],
  ),
  additionalCase(
    "producer-name-mismatch",
    "tuning",
    "missing_binding",
    {
      error: "Binding TASKS is missing while sending to a queue.",
      expectedBinding: "TASKS",
      configuration:
        '{"queues":{"producers":[{"binding":"JOBS","queue":"demo-jobs"}]}}',
    },
    ["The producer alias used by code", "The configured queue binding"],
  ),
  additionalCase(
    "public-variable-absent",
    "tuning",
    "missing_binding",
    {
      error: "Expected public variable REGION binding is undefined.",
      expectedBinding: "REGION",
      configuration: '{"name":"demo","vars":{"LOG_LEVEL":"info"}}',
    },
    [
      "Whether this value is a public var or a separately managed secret",
      "The selected configuration",
    ],
  ),
  additionalCase(
    "d1-not-inherited",
    "tuning",
    "environment_config_mismatch",
    {
      error: "Database binding STORE is missing in the preview environment.",
      command: "wrangler deploy --env preview",
      expectedBinding: "STORE",
      configuration:
        '{"d1_databases":[{"binding":"STORE","database_id":"REDACTED"}],"env":{"preview":{}}}',
    },
    [
      "The preview environment selection",
      "D1 declarations at both configuration levels",
    ],
    "developer_action",
  ),
  additionalCase(
    "durable-not-inherited",
    "tuning",
    "environment_config_mismatch",
    {
      error: "CHAT binding is undefined after selecting canary.",
      command: "wrangler deploy -e canary",
      expectedBinding: "CHAT",
      configuration:
        '{"durable_objects":{"bindings":[{"name":"CHAT","class_name":"Chat"}]},"env":{"canary":{}}}',
    },
    ["Durable Object declarations in canary", "The deployment environment"],
    "developer_action",
  ),
  additionalCase(
    "environment-typo",
    "tuning",
    "environment_config_mismatch",
    {
      error: "Environment prodcution does not exist.",
      command: "wrangler deploy --env prodcution",
      configuration: '{"env":{"production":{"name":"demo-production"}}}',
    },
    [
      "The literal environment argument",
      "The configuration path and available environment names",
    ],
  ),
  additionalCase(
    "oauth-expired",
    "tuning",
    "deployment_permission_error",
    {
      error:
        "OAuth authentication expired; deployment cannot access the account.",
      permissionContext: "credentials",
    },
    ["The selected OAuth session", "The intended account"],
    "developer_action",
  ),
  additionalCase(
    "membership-missing",
    "tuning",
    "deployment_permission_error",
    {
      error:
        "Access denied. The administrator confirms this developer is not a member of the account.",
      permissionContext: "account_role",
    },
    ["The reported account membership", "The correct target account"],
    "account_admin",
  ),
  additionalCase(
    "token-role-unverified",
    "tuning",
    "deployment_permission_error",
    {
      error:
        "Authorization error during script upload; token permissions have not been checked.",
    },
    [
      "Token role and resource scope without its value",
      "First creation versus existing-Worker update",
    ],
  ),
  additionalCase(
    "build-syntax-negative",
    "tuning",
    "unsupported",
    {
      error: "Build failed: Unexpected token at src/index.ts:28.",
    },
    ["The build error and relevant source excerpt"],
  ),
  additionalCase(
    "origin-tls-negative",
    "tuning",
    "unsupported",
    {
      error: "The site returns 525 SSL handshake failed at the origin.",
    },
    ["TLS/origin diagnostics outside the deployment classifier"],
  ),
  additionalCase(
    "mixed-upload-runtime-negative",
    "tuning",
    "unsupported",
    {
      error: "Upload forbidden; runtime reports binding ARCHIVE undefined.",
      expectedBinding: "ARCHIVE",
    },
    [
      "The first failing stage",
      "Whether the messages are from one deployment attempt",
    ],
  ),
  additionalCase(
    "assets-alias-absent",
    "evaluation",
    "missing_binding",
    {
      error: "env.WEB binding is undefined when serving static files.",
      expectedBinding: "WEB",
      configuration: '{"name":"demo","assets":{"directory":"./public"}}',
    },
    ["The static assets binding alias", "The code path serving assets"],
  ),
  additionalCase(
    "durable-alias-mismatch",
    "evaluation",
    "missing_binding",
    {
      error: "Binding ROOM is missing before a Durable Object lookup.",
      expectedBinding: "ROOM",
      format: "toml",
      configuration:
        'name = "demo"\n[[durable_objects.bindings]]\nname = "ROOMS"\nclass_name = "Room"',
    },
    ["The Durable Object alias in code", "The complete binding declarations"],
  ),
  additionalCase(
    "r2-not-inherited",
    "evaluation",
    "environment_config_mismatch",
    {
      error: "UPLOAD binding is not defined in release.",
      expectedBinding: "UPLOAD",
      command: "wrangler deploy --env release",
      configuration:
        '{"r2_buckets":[{"binding":"UPLOAD","bucket_name":"demo"}],"env":{"release":{}}}',
    },
    [
      "The release environment selection",
      "R2 declarations for that environment",
    ],
    "developer_action",
  ),
  additionalCase(
    "ai-not-inherited",
    "evaluation",
    "environment_config_mismatch",
    {
      error: "MODEL binding is missing in development.",
      expectedBinding: "MODEL",
      command: "wrangler deploy -e development",
      configuration: '{"ai":{"binding":"MODEL"},"env":{"development":{}}}',
    },
    ["The selected environment", "The environment-specific AI binding"],
    "developer_action",
  ),
  additionalCase(
    "revoked-token",
    "evaluation",
    "deployment_permission_error",
    {
      error:
        "Authentication rejected [code: 9109]; developer confirms the selected token was revoked.",
      permissionContext: "credentials",
    },
    ["The locally selected token", "The reported revocation state"],
    "developer_action",
  ),
  additionalCase(
    "restricted-account-role",
    "evaluation",
    "deployment_permission_error",
    {
      error:
        "Permission denied when updating the Worker. The account owner confirms this member has only read access.",
      permissionContext: "account_role",
    },
    ["The reported account role", "The Worker being updated"],
    "account_admin",
  ),
  additionalCase(
    "cpu-limit-negative",
    "evaluation",
    "unsupported",
    {
      error: "Worker exceeded CPU time limit while processing requests.",
    },
    ["Runtime performance evidence outside deployment configuration checks"],
  ),
];

export const corpusCases: CorpusCase[] = [
  ...fixtures.map((fixture) => ({
    id: fixture.id,
    scenario: fixture.id,
    split: fixture.split,
    input: fixture.input,
    expectedClass: fixture.expectedClass,
    expectedDisposition: fixture.expectedDisposition,
    requiredEvidence:
      fixture.expectedClass === "missing_binding"
        ? [
            "Expected binding type and name",
            "Complete selected configuration; secrets may be managed separately",
          ]
        : fixture.expectedClass === "environment_config_mismatch"
          ? [
              "Deployment environment and configuration path",
              "Binding declarations at both configuration levels",
            ]
          : fixture.expectedClass === "deployment_permission_error"
            ? [
                "Authentication method and reported scope/role",
                "Whether the Worker already exists",
              ]
            : ["The exact first failure", "The failing stage and product"],
    sources: fixture.sources,
  })),
  ...additionalCases,
];

export function validateCorpus(cases: CorpusCase[]): CorpusCase[] {
  const parsed = z.array(corpusCaseSchema).min(1).safeParse(cases);
  if (!parsed.success)
    throw new InputError(
      "Corpus cases must have valid evidence, labels, splits, and official sources.",
    );
  for (const key of ["id", "scenario"] as const) {
    if (
      new Set(parsed.data.map((entry) => entry[key])).size !==
      parsed.data.length
    )
      throw new InputError(
        `Corpus ${key} values must be unique across splits.`,
      );
  }
  const inputs = parsed.data.map((entry) => embeddingInput(entry.input));
  if (new Set(inputs).size !== inputs.length)
    throw new InputError(
      "Duplicate evidence after classification rendering would leak data across corpus splits.",
    );
  if (
    parsed.data.some((entry) =>
      Object.values(entry.input).some(
        (value) => typeof value === "string" && redact(value) !== value,
      ),
    )
  )
    throw new InputError(
      "Corpus contains a recognizable credential; sanitize it before inference.",
    );
  for (const split of ["reference", "tuning", "evaluation"] as const) {
    for (const issueClass of issueClassSchema.options) {
      if (
        !parsed.data.some(
          (entry) =>
            entry.split === split && entry.expectedClass === issueClass,
        )
      )
        throw new InputError(`Corpus split ${split} must cover ${issueClass}.`);
    }
    if (
      split !== "reference" &&
      !parsed.data.some(
        (entry) =>
          entry.split === split && entry.expectedClass === "unsupported",
      )
    )
      throw new InputError(
        `Corpus split ${split} must contain unsupported/ambiguous cases.`,
      );
  }
  if (
    parsed.data.some(
      (entry) =>
        entry.split === "reference" && entry.expectedClass === "unsupported",
    )
  )
    throw new InputError(
      "Reference examples must be supported classes; negative cases belong in tuning/evaluation.",
    );
  return parsed.data;
}
