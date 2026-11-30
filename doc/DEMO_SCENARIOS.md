# Working demo scenarios

This is a synthetic, reviewer-facing demo, not a customer support service. **EmbeddingGemma 2 is the selected demo classifier:** its conservative policy accepted four supported comparison cases correctly with no unsafe acceptances in that run. The tradeoff is frequent abstention, not broad troubleshooting coverage.

The default browser mode runs deterministic checks because inference remains disabled. With approved inference enabled, agent mode includes all six known scenarios as buttons. Their internal Gemma/Llama REST results are recorded; this does not prove deployed browser inference. No new paid run is needed to review the committed results.

Anonymous Turnstile access, server-side verification, daily reservations, and gated widget/chat UI are implemented. Follow [the chat UI review](MANUAL_REVIEW.md#gated-chat-ui-review); do not enable inference before actual widget/account/deployed checks.

## Click-through scenarios available now

From the repository root, run `npm run dev` and open the URL Wrangler prints. Select a fixture button, then **Inspect evidence**.

| Button | Working behavior | What it demonstrates |
| --- | --- | --- |
| Missing KV binding | Identifies missing `CACHE`; asks for evidence rather than inventing a resource | Conservative missing-binding diagnosis |
| Staging binding not inherited | Identifies that top-level `CACHE` is absent in `env.staging`; recommends an environment-specific declaration | Parsed configuration, environment semantics, developer-actionable guidance |
| Account administrator required | Identifies reported deployment permission/role limitations; produces an account-admin summary | Escalation distinct from a developer fix or Cloudflare support ticket |

Reload after a result to demonstrate stored session evidence. Use **Delete session** to demonstrate reset. All examples are sanitized; do not supply customer logs or credentials. Current preview behavior does not prove Gemma inference or Llama tool selection.

## Gated agent-mode walkthrough

The default local configuration deliberately disables AI; do not change it just to make the agent selector available. Credential-free `npm run test:browser` exercises the UI with mocked widget/API responses. For a later approved live review with a configured real widget, AI binding, and budgets: select agent mode, complete verification, load a known case, and select **Run agent**. Inspect candidate/abstention, tool provenance, questions, and routing. Supply new facts in the structured fields; free-text follow-ups remain unverified. Reload should restore memory/current verification, and reset should clear evidence and require a fresh challenge. Provider/limit failures must remain errors, never substitute preview answers.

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

### Verified internal agent walkthroughs

Version 3 completed the following real model/tool flows on 2026-11-30:

| Scenario | Agent result | Read-only tools observed |
| --- | --- | --- |
| `cmp-01` | Missing binding; `needs_evidence` | Inspect configuration, compare bindings |
| `cmp-07` | Environment mismatch; `needs_evidence` | Inspect configuration |
| `cmp-15` | Permission issue; `account_admin` summary | Inspect configuration, inspect permissions, lookup guidance |
| `cmp-16` | Permission issue; `needs_evidence` | Inspect configuration |
| `cmp-23` | Gemma abstains; unsupported/`needs_evidence` | Inspect configuration |
| `environment-reference` (staging button) | Environment mismatch; `developer_action` | Inspect configuration, compare bindings, lookup guidance |

See [five completed scenarios](../evaluations/gemma-agent-demo-v3.json) and the separate [developer-action run](../evaluations/gemma-agent-demo-developer-action-v3.json). The staging example is a reference/training case, not independent accuracy evidence. Missing evidence remains a successful conservative outcome, not an invented fix.

The [initial version-2 run](../evaluations/gemma-agent-demo-v2-failure.json) failed when Llama skipped mandatory checks. Version 3 uses per-step legal-action response schemas and retains server-side guards; failures were not hidden or repaired into successful results.

Approved reproduction from the repository root:

```sh
npm run demo:evaluate
npm run demo:evaluate -- --scenario=cmp-15
```

Use the separate account-scoped AI token described in [the plan](plan.md), never a customer credential. These commands incur inference usage, write ignored artifacts, and exit nonzero on failed named expectations. They do not deploy, enable public chat, or invoke customer APIs.

The bundled index retains its original generation time (`2026-11-30T13:44:42.997Z`) and similarity threshold (`0.9618591687645981`, margin 0). It was independently generated before this milestone; it is not the exact separately generated comparison index. No vectors or thresholds were retuned for these agent walkthroughs.

The comparison accepted the four cases above and abstained on the other 20. Its supported accuracy was 4/18; no model passed the original broad research gate. Selecting Gemma for a curated demo does **not** change those results, lower calibration thresholds, or turn known examples into fresh evaluation evidence.

These inputs may be used for walkthroughs and future demo integration. Rerunning `npm run models:compare` is billable and still exits nonzero under the unchanged research gates; it is not required to open the current preview. The older Gemma evaluation also recorded an unsafe acceptance, so the result is not a universal safety guarantee.

The internal candidate/agent integration is now verified for these known scenarios. Before claiming a live AI demo, add hosted access/cost controls, connect the chat UI, and verify deployed inference, browser memory, reset, and read-only routing. No customer-facing rollout is planned.
