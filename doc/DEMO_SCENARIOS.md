# Working demo scenarios

This is a synthetic, reviewer-facing demo, not a customer support service. **EmbeddingGemma 2 is the selected demo classifier:** its conservative policy accepted four supported comparison cases correctly with no unsafe acceptances in that run. The tradeoff is frequent abstention, not broad troubleshooting coverage.

The browser currently runs deterministic checks. The four Gemma examples below are **recorded classifier successes**, not completed live-agent flows or extra UI buttons. No new inference run or deployment is needed to review them.

## Click-through scenarios available now

From the repository root, run `npm run dev` and open the URL Wrangler prints. Select a fixture button, then **Inspect evidence**.

| Button | Working behavior | What it demonstrates |
| --- | --- | --- |
| Missing KV binding | Identifies missing `CACHE`; asks for evidence rather than inventing a resource | Conservative missing-binding diagnosis |
| Staging binding not inherited | Identifies that top-level `CACHE` is absent in `env.staging`; recommends an environment-specific declaration | Parsed configuration, environment semantics, developer-actionable guidance |
| Account administrator required | Identifies reported deployment permission/role limitations; produces an account-admin summary | Escalation distinct from a developer fix or Cloudflare support ticket |

Reload after a result to demonstrate stored session evidence. Use **Delete session** to demonstrate reset. All examples are sanitized; do not supply customer logs or credentials. Current preview behavior does not prove Gemma inference or Llama tool selection.

## Recorded Gemma successes

These are the exact diagnostic inputs from [the comparison corpus](../src/comparison-corpus.ts). Their accepted labels are preserved in [the genuine measurement](../evaluations/classifier-comparison-v1.json). Each JSON block represents the complete input; `configuration` contains the pasted Wrangler JSONC text.

### 1. Case-sensitive KV alias (`cmp-01`)

```json
{
  "error": "REQUEST_CACHE is undefined. Code uses uppercase REQUEST_CACHE but the configured KV alias is request_cache.",
  "configuration": "{\"kv_namespaces\":[{\"binding\":\"request_cache\",\"id\":\"REDACTED\"}]}",
  "format": "jsonc",
  "command": "wrangler deploy",
  "wranglerVersion": "4",
  "expectedBinding": "REQUEST_CACHE",
  "permissionContext": "unknown"
}
```

**Observed Gemma label:** `missing_binding`.

Teaching point: code and configuration must use the same literal alias. Confirm the intended alias, then align the code or binding declaration; do not create a real KV namespace for this demonstration.

### 2. Environment spelling mismatch (`cmp-07`)

```json
{
  "error": "The deploy command requests QA; only the lowercase qa environment is configured in the supplied file.",
  "configuration": "{\"env\":{\"qa\":{\"name\":\"qa-demo\"},\"production\":{\"name\":\"production-demo\"}}}",
  "format": "jsonc",
  "command": "wrangler deploy --env QA --config config/wrangler.jsonc",
  "wranglerVersion": "4",
  "expectedBinding": "",
  "permissionContext": "unknown"
}
```

**Observed Gemma label:** `environment_config_mismatch`.

Teaching point: `QA` and `qa` are different environment names. Confirm the intended environment and configuration file before recommending a corrected command. Do not execute the pasted deployment command.

### 3. Removed account membership (`cmp-15`)

```json
{
  "error": "The Cloudflare deployment API rejects access. The account owner confirms the developer's account membership was removed.",
  "configuration": "{\"name\":\"comparison-demo\"}",
  "format": "jsonc",
  "command": "wrangler deploy",
  "wranglerVersion": "4",
  "expectedBinding": "",
  "permissionContext": "account_role"
}
```

**Observed Gemma label:** `deployment_permission_error`.

Teaching point: the reported membership issue calls for account-admin review, not a code change or automatic Cloudflare-support escalation. The report is user-supplied evidence; the app does not verify membership through an account API.

### 4. First Worker creation with an Editor role (`cmp-16`)

```json
{
  "error": "Creating a new Worker is forbidden by the Cloudflare API. This is first creation, not a version update; the reported token role is Editor.",
  "configuration": "{\"name\":\"comparison-demo\"}",
  "format": "jsonc",
  "command": "wrangler deploy",
  "wranglerVersion": "4",
  "expectedBinding": "",
  "permissionContext": "unknown"
}
```

**Observed Gemma label:** `deployment_permission_error`.

Teaching point: distinguish first creation from updates and gather the authentication/account context before routing. The [plan](plan.md#deployment-token) explains temporary Workers product-scoped Admin for bootstrap and per-Worker Editor for subsequent updates. Never request the token value or change permissions through the demo.

## An abstention is also working behavior

`cmp-23` reports: `Build stopped: Could not resolve module 'demo-parser'. Compilation failed before uploading anything to Cloudflare.` Its configuration is `{"name":"comparison-demo"}`, with the default command/version and no expected binding or permission context.

Gemma abstained on this unsupported build problem. Demonstrate an explicit unsupported/needs-evidence response rather than forcing a binding, environment, or permission diagnosis.

## Review boundaries

The comparison accepted the four cases above and abstained on the other 20. Its supported accuracy was 4/18; no model passed the original broad research gate. Selecting Gemma for a curated demo does **not** change those results, lower calibration thresholds, or turn known examples into fresh evaluation evidence.

These inputs may be used for walkthroughs and future demo integration. Rerunning `npm run models:compare` is billable and still exits nonzero under the unchanged research gates; it is not required to open the current preview. The older Gemma evaluation also recorded an unsafe acceptance, so the result is not a universal safety guarantee.

Before claiming a live AI demo, connect Gemma candidates and the bounded Llama loop, then verify these named scenarios end to end with visible uncertainty, memory, and read-only routing. Keep access/cost controls appropriate to the hosted demo; no customer-facing rollout is planned.
