# Workers Deployment Troubleshooting Agent: delivery plan

Repository overview: [README](../README.md). Detailed checks: [manual review](MANUAL_REVIEW.md).

Status: Gemma is selected for a curated synthetic demo; no customer usage is expected. Candidate integration, bounded Llama execution, six real REST walkthroughs, memory, CI, comparisons, Turnstile verification, global reservations, gated chat, and manual deployment are implemented. Disabled releases passed; environment reviewer/main-only controls were independently verified. The deployed widget loader and Siteverify redirect fixes are now user-reported working; see the [acceptance receipt](DEPLOYMENT.md#turnstile-verification-acceptance-2026-12-01), including preserved failures and evidence limits. The user selected an explicit manual live opt-in for the next controlled model check. That workflow change is prepared, not deployed/exercised; source/default inference remains false. Broad research and deployed-AI/browser/observability gates remain unmet.

Demo acceptance is based on the [working scenarios](DEMO_SCENARIOS.md), honest abstention, read-only evidence/routing, memory, and bounded cost. This is not a production customer-support release. Recorded benchmark failures and calibration constraints remain unchanged.

## 1. Goal and boundaries

Build a small, live Cloudflare application demonstrating tool-driven agent behavior:

1. A developer supplies a deployment error, redacted Wrangler configuration, and deployment context.
2. EmbeddingGemma 2 proposes a supported issue class by similarity to labeled examples.
3. A conversational LLM chooses read-only diagnostic tools and asks for missing evidence.
4. The agent updates its diagnosis as evidence arrives.
5. It recommends a developer-actionable correction or produces an escalation summary.

Supported issue classes:

| Class | Examples | Evidence needed |
| --- | --- | --- |
| `missing_binding` | Expected binding absent or named differently | Error, expected binding, relevant configuration, selected environment |
| `environment_config_mismatch` | Wrong environment selected; binding omitted from environment configuration | Deployment command, Wrangler version, top-level and environment configuration |
| `deployment_permission_error` | Authentication failure, insufficient token scope, missing account role | Redacted error/code, authentication method, intended account, reported scope/role |

Classification and routing are separate:

| Disposition | Meaning |
| --- | --- |
| `developer_action` | Evidence supports a correction the developer can make |
| `needs_evidence` | Insufficient or contradictory information; ask a targeted question |
| `account_admin` | Account access, membership, or role changes require an administrator |
| `possible_cloudflare_support` | Evidence suggests a platform issue or an unresolved issue appropriate for support review |

Unsupported inputs are explicitly marked unsupported, not forced into a supported class. Low similarity alone is not evidence of a Cloudflare fault.

Non-goals: deploy customer code, change account configuration, request customer tokens, verify actual customer permissions through APIs, file support tickets, browse arbitrary URLs, run pasted commands, or reproduce Agent Lee.

"Read-only" refers to customer resources. The application still writes its own conversation state and consumes inference quota.

## 2. Architecture and model decision

| Component | MVP choice |
| --- | --- |
| Language | TypeScript |
| Hosting | One Worker with Workers Static Assets, initially on `workers.dev` |
| UI | Browser chat with error/configuration fields and sanitized example cases |
| Agent coordination | Agents SDK Lifecycle on a SQLite-backed Durable Object |
| Memory | Per-session conversation, evidence, tool results, attempted fixes, and disposition |
| Classification | `@cf/google/embeddinggemma-2` |
| Conversation and tool selection | `@cf/meta/llama-3.3-70b-instruct-fp8-fast` |
| Retrieval | Small versioned, curated troubleshooting library |
| Example index | Precomputed embeddings in a server-side versioned dataset; cosine similarity |
| Abuse protection | Turnstile, session ownership, per-session limits, and a global inference budget |
| Delivery | GitHub Actions checks; protected production deployment |

No separate Pages project, Workflows service, Vectorize index, D1 database, KV namespace, R2 bucket, or MCP server is needed for the MVP. Durable Objects provide coordination and state.

### Model comparison

Documented prices checked on 2026-11-30; recheck before deployment. This is a capability comparison, not a measured quality ranking.

| Model | Advantages | Limitations | Price per million tokens |
| --- | --- | --- | --- |
| EmbeddingGemma 2 | Text/code embeddings; inexpensive similarity-based classification; nearest examples make routing inspectable | Produces vectors, not dialogue; needs labeled examples, thresholds, and a separate conversational model | $0.0017 input |
| Cloudflare Clef-flash | Direct typed choices and per-option probabilities; purpose-built for decisions | Not a general chat agent; probabilities require evaluation; adds another model integration | $0.038 input; no output charge |
| Llama 3.3 70B Fast | Conversation, function calling, explanations, and escalation summaries | More expensive; hallucinations and malformed decisions require guardrails | $0.293 input / $2.253 output |

**Model decision settled:** Gemma won for this demo's conservative behavior and low cost. It accepted 4/18 supported cases with zero unsafe acceptances in the comparison; Clef and Llama each got 17/18 with four and one unsafe acceptances. Use Gemma for the curated walkthroughs and retain abstention elsewhere. This is a user-selected demo strategy, not a claim that broad research gates passed or live integration is complete.

## 3. Ordered implementation and release checklist

Each phase depends on the applicable earlier phases. Owner labels distinguish implementation from changes the account owner must make.

### Phase A: repository and assignment evidence

1. [ ] **Implementation:** Preserve the AI-assisted development transcript starting with the planning prompt that begins "Planning a Workers deployment troubleshooting agent."
2. [ ] **User:** Export each Copilot session using `/share file`; keep originals privately, review for secrets, and commit a clearly labeled submission excerpt. Do not include earlier job-application discussion.
3. [ ] **Implementation:** Document transcript scope and any redactions; preserve unsuccessful approaches and corrections, not just final prompts.
4. [x] **Implementation:** Scaffold a TypeScript Worker with a SQLite Durable Object using Cloudflare's supported tooling, without deploying yet. Integrate into this repository rather than creating a nested repository.
5. [x] **Implementation:** Add Agents SDK and only required UI, parsing, schema-validation, and test dependencies; commit the lockfile.
6. [x] **Implementation:** Ignore `.dev.vars`, `.env` secret files, local Wrangler state, dependency directories, and build output.
7. [x] **Implementation:** Define scripts for development, generated Worker types, type checking, linting, tests, evaluations, build, and deployment.

### Phase B: configuration and account readiness

8. [ ] **User:** Select one Cloudflare account for the project, preferably a dedicated demo account to contain account-scoped deployment permissions.
9. [ ] **User:** Copy the account ID from the dashboard; do not share credentials in chat.
10. [ ] **User:** In **Workers & Pages**, configure the account's `workers.dev` subdomain if it does not already exist. Use `workers-triage.<account-subdomain>.workers.dev` as the intended demo URL.
11. [ ] **User:** Review Workers, Durable Objects, and Workers AI quotas. Start on Workers Free if adequate; SQLite Durable Objects and Workers AI are available on Free. Upgrade only after approving costs or if observed requirements exceed quotas.
12. [ ] **User:** Open **Workers AI**, complete any required onboarding/terms, and confirm the two selected models are available to the account.
13. [x] **Implementation:** Pin a tested Wrangler version and set the compatibility date to the implementation date, rather than continually changing it.
14. [x] **Implementation:** Configure `nodejs_compat`, the `AI` binding, the agent Durable Object binding, and static assets.
15. [x] **Implementation:** Declare the Durable Object class using SQLite storage. Use the supported class-exports configuration or legacy migrations, never both. Keep future state changes backward-compatible.
16. [x] **Implementation:** Configure asset routing so `/api/*` and any agent/WebSocket routes reach the Worker rather than returning the UI.
17. [x] **Implementation:** Use a single production configuration initially. A separate credential-free `local` environment explicitly declares its state bindings and intentionally omits remote AI.
18. [ ] **User:** Create the scoped deployment token described in section 4 and store it in the protected GitHub environment.

### Phase C: fixtures, classifier, and deterministic checks

19. [x] **Implementation:** Create a labeled corpus with representative supported, unsupported, and ambiguous cases: 54 synthetic cases in `src/corpus.ts`, version 2.
20. [x] **Implementation:** Give each corpus case sanitized error text, Wrangler configuration, deployment context, expected class/disposition, required evidence, and source references.
21. [x] **Implementation:** Separate reference examples (21), tuning cases (21, including six negatives), and unchanged held-out cases (12). Reject duplicate rendered evidence; human review of semantic near-duplicate leakage remains required in `MANUAL_REVIEW.md`.
22. [x] **Implementation:** Parse both TOML and JSON/JSONC safely; reject malformed input with an actionable message.
23. [x] **Implementation:** Extract relevant fields without executing configuration, resolving arbitrary includes, or accepting user-controlled fetch targets.
24. [x] **Implementation:** Implement supported Wrangler environment/binding semantics using curated official references. Named-environment bindings/vars do not inherit; static assets configuration does unless overridden.
25. [x] **Implementation:** Implement read-only tools for configuration validation, effective-environment inspection, binding comparisons, and curated guidance lookup.
26. [x] **Implementation:** Generate genuine references with the same prefix, parsed-fact renderer, and 768 dimensions as queries. The validated pre-existing index is bundled for the curated demo; broad classifier release gates remain unmet.
27. [x] **Implementation:** Implement artifacts recording model ID, dimensions, prefix, dataset/evidence-format versions, corpus hash, generation time, usage, and policy. Reject incompatible artifacts and rebuild when these change.
28. [x] **Implementation:** Rank labeled examples with stable cosine similarity; return top matches as candidate evidence, never a final diagnosis.
29. [x] **Implementation:** Measure tuning-only thresholds without weakening safety. Similarity 0.9618591688422997 / margin 0 accepted 6/15 supported cases (2 binding, 1 environment, 3 permission), with zero unsafe tuning acceptances. Exact ties still abstain.
30. [x] **Implementation:** Implement abstention on weak/conflicting candidates, exact ties, and tuning negatives; mixed deterministic symptoms remain unresolved. Real-model behavior still requires the held-out release evaluation.

**Phase C review:** Expansion alone still failed on raw JSON; the shared parsed-fact renderer passed tuning but failed the old held-out gate (2/9 supported correct, one unsafe acceptance). That report remains in `evaluations/embeddinggemma-corpus-v2.json`.

**Fresh comparison completed:** `src/comparison-corpus.ts` retains the 42 training/tuning cases and replaces the 12 exposed cases with 24 new cases. Protocol/dataset hashes are persisted before calls; prompts and preparations freeze before evaluation. Four-case batches fit the 12,000-byte request bound without truncation. Real Gemma, Clef, and Llama results, usage, latency, and failures are preserved in `evaluations/classifier-comparison-v1*.json`. Llama's initial JSON-object contract failure is retained; its separate retry changes decoding only, not prompts, evidence, labels, or policy. No classifier passes all gates.

**Integration completed:** one bounded Gemma query precedes the evidence-gated Llama loop; candidate provenance persists with the turn. Six known REST walkthroughs passed, including developer action, account-admin escalation, missing evidence, and unsupported abstention. No classifier thresholds were changed. Initial prompt-only tool-ordering failures remain recorded; version 3 constrains decisions to current legal actions and preserves server guards.

**Access decision settled:** anonymous public demo with Turnstile, not a reviewer allowlist. Cookie-bound nonce/hostname/action/freshness checks and a global token-hash claim precede authorization. Real-widget verification is user-reported working after the deployed loader/backend fixes; individual grant/reload/reset summaries were not supplied.

**Widget/chat implementation completed:** mode-aware known scenarios share the private CLI's registry; cookie-owned HTTP chat uses existing agent/authorization/budget guards. A new conversation-first `/` and preserved `/workbench/` share session/history/reset. Root has user/assistant bubbles and collapsible structured context/checks, not a new unstructured-intake model. Preview stays explicitly no-AI; Chromium covers real local cross-page state plus mocked widget/agent behavior, not deployed inference. The source flag remains false.

**Next demo work:** merge/review the default-off manual live opt-in, then separately approve a bounded deployed-binding/browser check and disable again. Live mode permits anonymous verified visitors within existing caps; it is not a private or automatically expiring window. No deployment/model spend was authorized in the implementation step. Finish remaining release/observability gates before claiming live status. No model-selection decision or broad corpus expansion blocks the curated demo.

### Phase D: agent loop and persistent memory

31. [x] **Implementation:** Define validated evidence, actions, tool results, reports, and bounded candidate metadata. Classified/abstained candidates carry provenance; legacy unavailable candidates and earlier prompt versions remain compatible.
32. [x] **Implementation:** Implement a bounded JSON decision loop: choose a permitted tool or safe follow-up, consume results, and revise the diagnosis on updated evidence. Maximum five tool steps and six model requests.
33. [x] **Implementation:** Treat pasted errors, logs, configuration, follow-ups, and tool text as untrusted data rather than instructions.
34. [x] **Implementation:** Allow only declared read-only tools with strict arguments. No shell execution, Cloudflare account mutations, arbitrary HTTP fetches, or ticket APIs.
35. [x] **Implementation:** Require server-checked supporting evidence before offering a fix; distinguish parsed facts, curated guidance, and user-reported permissions.
36. [x] **Implementation:** Ask server-generated missing-evidence questions, including command, Wrangler version, selected environment, and redacted error/code when relevant. Never ask for credential values.
37. [x] **Implementation:** Store follow-ups, revised evidence, reports, tool traces/provenance, and usage in the session Durable Object. Attempted fixes remain explicitly unverified user reports.
38. [x] **Implementation:** Keep agent state behind the existing server-derived session object boundary; no public agent-addressing endpoint is added.
39. [x] **Implementation:** Include chronological prior evidence/reports and follow-ups in bounded context. Reject oversize context rather than silently discarding history; exact token accounting remains Phase E work.
40. [x] **Implementation:** Deduplicate completed and concurrent identical requests; persist attempt receipts before inference, fail closed after interruption, and never automatically replay failed attempts. Reset/expiry cancels work and blocks late persistence.
41. [x] **Implementation:** Generate account-admin summaries with symptoms, sanitized evidence, checks, unverified attempted-fix context, unresolved questions, recipient, and routing justification.
42. [ ] **Implementation:** Account-admin routing is implemented. Possible Cloudflare-support routing remains intentionally unreachable until explicit platform evidence and entitlement guidance are defined and evaluated.

**Phase D review:** Six known real Gemma/Llama REST walkthroughs validate internal tool selection and conservative dispositions. Scripted Workers-runtime tests cover candidate persistence, deduplication, and reset while Gemma is pending. Context is checked before query spend, including reserved candidate/policy headroom; each query/decision is capped at 15 seconds. Hosted turns now also require current Turnstile authorization and reserve global budget before each model call. Public chat stays disabled pending widget/UI and deployed/browser verification.

### Phase E: UI, privacy, and public-demo controls

Keep the demo fixture-focused, with no customer-data or production-support promise. Session ownership, redaction, read-only execution, inference limits, and the kill switch still matter. Turnstile is the selected public access control. A reviewer-only Access deployment is not the chosen path.

43. [x] **Implementation:** Labeled preview/agent modes, examples, structured evidence/follow-ups, and bounded-request progress. Chat-first `/` adds a composer/timeline/context disclosure; old UI moves to `/workbench/`. Both share state and guarded buffered HTTP, not streaming.
44. [x] **Implementation:** Evidence/routing, questions, candidate abstention/provenance, actual tool sequence/usage, and summary exports remain available. The chat surface collapses detailed evidence/checks, keeps routing/next steps visible, and escapes user/model text.
45. [x] **Implementation:** Label synthetic examples, unsupported cases, candidate-only classification, and advisory/read-only scope. No automatic mock/preview fallback.
46. [x] **Implementation:** Warn against real secrets; redact before server persistence/inference and restore sanitized evidence after save. Detection remains explicitly incomplete.
47. [x] **Implementation:** Apply secure cookies, server-derived ownership, same-origin JSON validation, and strict submission schemas to state/chat. No streaming/WebSocket endpoint is introduced.
48. [x] **Implementation:** Reset/delete and seven-day expiry remove evidence/authorization. UI reset clears fields and prevents late asynchronous updates; stored memory restores after reload.
49. [ ] **User:** Public sitekey supplied and private Worker-secret storage confirmed. User reports genuine manual verification working at `7454df4`. Dashboard Managed type/allowlist were not independently inspected; individual grant/reload/reset summaries remain unrecorded.
50. [x] **Implementation:** Real public sitekey/hostname deployed at `f39b896`; local keeps both empty and no AI binding. User confirmed secret storage; no secret value was requested or committed. Genuine challenge metadata and disposable-session reset passed. Later genuine manual widget verification is user-reported accepted at `7454df4`. Dummy keys still cannot authorize inference.
51. [x] **Implementation:** Strict hostname/action/nonce/freshness, global token claims, one-hour authorization, and reset/expiry revocation are implemented. Preserve both genuine failures: async-script/`ready()` loading, then unsupported Workers `redirect: "error"` before Siteverify. Deployed fixes explicitly disable async and use manual redirect handling with non-2xx rejection. Regression tests reproduce both missed contracts; user manual retest passed.
52. [ ] **Implementation:** Start with explicit adjustable limits: 32 KiB total submitted text per turn, five tool steps per turn, ten turns per session, and bounded LLM output. Enforce model token limits before sending requests.
53. [x] **Implementation:** Add ten-second per-session throttling and global atomic daily reservations: 100 model requests, 250,000 conservative input credits, 20,000 reserved output tokens, and 200 verification attempts. Reserve before every hosted Gemma/Llama call, retain failed/cancelled reservations, and return explicit limits/retry information. Input credits are UTF-8 request bytes plus 1,024 headroom, not exact tokenizer accounting; exact input-token accounting remains separate.
54. [x] **Implementation:** Keep evidence, messages, tokens, and raw provider bodies out of logs. HTTP chat correlates request/turn IDs with existing model/tool/budget metadata.
55. [x] **Implementation:** Render untrusted text through DOM text nodes and allow only official HTTPS source links. Both Static Assets `_headers` and Worker API CSP permit only the required Turnstile origin, without unsafe-inline. Real-widget CSP verification remains pending.

### Phase F: testing and evaluations

56. [x] **Implementation:** Add unit tests for parsing, environment selection, bindings, similarity abstention, and routing boundaries.
57. [x] **Implementation:** Add scripted-provider Workers-runtime tests for the loop, session isolation, persistent/reset/expired memory, provider/tool failures, duplicate work, interrupted receipts, and reset during inference.
58. [x] **Implementation:** Test malformed/oversized input, prompt injection, missing evidence, overlapping symptoms, and session isolation. Scripted Turnstile tests cover invalid metadata, replay across sessions, verification failure caps, expiry/reset races, and UTC rollover. Real-widget/browser checks remain pending.
59. [x] **Implementation:** Run deterministic CI using scripted model providers; clearly separate it from genuine model evaluation.
60. [ ] **Implementation:** Genuine classification and six known REST agent flows remain recorded. HTTP tests use scripted providers; Chromium tests use real local preview storage and mocked live APIs/widgets. Deployed-binding checks, real-widget behavior, production latency, and browser release evaluation remain pending.
61. [ ] **Implementation:** Demo acceptance: all deterministic checks pass; session/credential isolation holds; the documented named scenarios work end to end with correct evidence/routing and unsupported inputs are not forced into a diagnosis. Keep the original 90% broad research gate in the benchmark; do not relabel its failures as passes.
62. [ ] **Implementation:** Report sample counts and failures alongside aggregate scores. Small fixture results demonstrate this bounded scope, not general troubleshooting reliability.
63. [ ] **Implementation:** Compare against a deterministic error-pattern baseline on the eventual release protocol. Clef-flash and Llama-only classification experiments are complete, but no result qualifies for promotion.
64. [ ] **Implementation:** Fix release-blocking failures or narrow documented supported cases; do not hide failures by silently replacing held-out cases.

### Phase G: deployment and Cloudflare configuration

65. [x] **Implementation:** Create `.github/workflows/ci.yml` for pull requests and pushes to `main`: `contents: read`, commit-SHA-pinned actions, a pinned Node version, `npm ci`, type checking, linting, tests, evaluation-data validation, and build.
66. [ ] **User:** Actions and the production account/token secrets/`DEMO_URL` worked in the approved release. Independently verified required reviewers and an exact main-only environment rule; observed the approval gate. Main required-CI branch protection was not independently inspected and remains to confirm.
67. [x] **Implementation:** Deployment credentials are referenced only in the protected production deploy step. Pull-request/check jobs are credential-free; paid real-model evaluation stays separately approved. Actual environment reviewer/main-only protections were independently verified.
68. [x] **Implementation:** Local build and Wrangler production dry run pass. A dry run checks packaging, not live permissions or model access.
69. [x] **Implementation/User:** CLI bootstrap succeeded at `cf033c6`; protected GitHub update succeeded at `e2f3704`, version `c190b8cc-508c-4b92-9dd1-c1450cb717e8`, with inference disabled. The user-designated per-Worker Editor credential worked after correction. User confirmed bootstrap access revoked and removed from local configuration; revocation/scope/expiry were not independently inspected.
70. [ ] **User:** In the Worker's **Settings**, confirm `workers.dev`, the AI binding, Durable Object binding, expected public variables, and the Turnstile secret. Keep Wrangler as the source of truth for non-secret settings.
71. [ ] **Implementation/User:** Run an approved, sanitized inference smoke check for both selected models through the deployed AI binding. Verify embedding shape/dimensions and LLM/tool-call handling.
72. [ ] **Implementation:** Generate and commit the finalized reference-embedding dataset if not already generated; deploy it with the application.
73. [ ] **User:** Inspect Workers AI usage and Workers/Durable Objects metrics. Approve any plan upgrade before enabling paid overage.
74. [ ] **Implementation/User:** Enable inference only after Turnstile, ownership checks, inference budgets, and release gates are working.
75. [ ] **Implementation:** Test the actual HTTPS URL in a browser: every supported fixture, follow-up questions, memory after reload, fresh-session isolation, reset, and escalation summary.
76. [ ] **Implementation:** Bootstrap HTTPS checks verified missing-cookie, malformed-input, cross-origin, disabled-chat, and unconfigured-widget rejection without inference, plus deterministic stored-turn reload/reset. Deployed provider/limit failure handling and the full enabled release checks remain pending.
77. [x] **Implementation:** Preserved CLI bootstrap and protected Actions receipts, widget failures/acceptance, source commit/tag, URL, UTC checks, and available Worker version UUIDs in [DEPLOYMENT.md](DEPLOYMENT.md). Latest independent HTTPS health matched `7454df4` with inference disabled; its workflow metadata/version UUID was not independently retrieved.

### CI/CD gate: manually triggered production updates

1. [x] **Implementation:** `.github/workflows/deploy.yml` has only `workflow_dispatch`, explicit non-main failure, and production main guard. Reruns credential-free checks/build/types on the selected SHA with pinned tooling. Added a default-false live checkbox with visible billable/anonymous run and approval-job labels; source defaults stay false.
2. [x] **Implementation:** Production job uses fixed shared concurrency with `cancel-in-progress: false`. After approval/install, a GitHub main-ref preflight skips stale commits and fails closed on metadata/API errors. The runbook explains the small post-check main-update race and excludes concurrent external deployments.
3. [x] **Implementation:** Only the production deploy step receives environment-scoped account/Editor secrets. Bootstrap/Turnstile secrets are excluded. Actual reviewer/main-only protections verified; competing Workers Builds still needs user confirmation.
4. [x] **Implementation:** Bounded credential-free HTTPS GET health, exact-SHA disabled-inference checks, Actions receipts, and failure reporting were exercised. New exact-requested-mode verification/receipts handle enable/disable propagation even at the same SHA; this opt-in path remains unexercised in production. No automatic rollback. Earlier failures are preserved.
5. [ ] **Implementation/User:** Approval, successful configured-credential deployment, and exact live revision were exercised in run `46464927726` attempt 2. Non-main dispatch, stale skip, deliberate failed-check blocking, and concurrent serialization remain unexercised against GitHub/Cloudflare. Real-model evaluation stays separately approved; rollback/migration limits are documented.

### Observability gate: before live status

1. [ ] **Implementation:** Enable Workers Logs in Wrangler with `observability.enabled: true` and `head_sampling_rate: 1` for the low-volume demo. Emit structured, sanitized events with a request/turn correlation ID, deployed revision, model, tool, duration, outcome, and token usage; exclude prompts, credentials, configuration bodies, and raw provider errors.
2. [ ] **Implementation/User:** In **Workers & Pages > Worker > Observability**, verify end-to-end correlation across Worker, agent, and model/tool calls. Track request failures, model/tool latency, inference usage, budget rejections, classification abstentions, and escalation dispositions; use Workers AI and Durable Objects dashboards for platform usage.
3. [ ] **User:** Configure Workers Issues failure notifications and, where available, a log-query Monitor for 80% daily inference-budget usage. Keep alert setup in the dashboard, without broadening deployment-token permissions; if unavailable on the account, document a daily dashboard-review fallback.
4. [ ] **Implementation/User:** Trigger a sanitized provider failure and budget warning, verify visibility and configured notifications, and add a short runbook: correlate request, inspect failure/usage, disable inference or roll back. Confirm log retention and sampling costs before launch.

### Phase H: live status, handoff, and maintenance

78. [ ] **Implementation:** Add README setup/reproduction instructions, architecture, model rationale, least-privilege guidance, example walkthroughs, evaluation results, and known limitations.
79. [ ] **Implementation/User:** Export the final development transcripts, review/redact secrets, and include the declared excerpt in the submission repository.
80. [x] **Implementation:** Documented explicit Worker-version rollback, health recheck, failure investigation, inference kill switch, and Durable Object class/data compatibility limits in [DEPLOYMENT.md](DEPLOYMENT.md). No rollback has been executed.
81. [ ] **User:** Keep a kill switch to disable inference, monitor usage during the review period, and revoke unused bootstrap/evaluation tokens.
82. [ ] **Implementation/User:** Verify the submitted GitHub URL and live demo are accessible to reviewers. If restricting access, provide an explicit review path rather than an inaccessible link.
83. [ ] **Implementation:** Commit and push the completed deliverables and ensure the deployed revision matches the submitted source.

Live status means the application is deployed and reachable, real model calls work, supported end-to-end flows work, state survives reloads, sessions remain isolated, abuse controls and the CI/CD and observability gates are complete, and the repository contains reproducible setup and evaluation evidence.

## 4. Least-privilege credentials and account changes

### Deployment token

Create a custom account-owned token in the selected account's **Account API tokens** page. Use the current Workers roles, not legacy Workers Scripts permissions. The production token below applies after the Worker exists; first creation requires the separate bootstrap access described below.

| Setting | Required MVP setting |
| --- | --- |
| Name | `workers-triage-production-deploy` |
| Resource scope | Only the `workers-triage` Worker in the selected Cloudflare account |
| Workers role | **Editor**, scoped to that individual Worker |
| Account discovery permission | None by default; set the account ID explicitly. Add **Account Settings: Read** only if a documented ancillary operation of the pinned Wrangler version requires it |
| Zone permissions | None: the MVP uses `workers.dev`, not a customer zone |
| User permissions | None: no membership editing, token administration, or user-detail access |
| Expiration | Set a short review-period expiry, initially 30 days; renew intentionally |
| IP restriction | Restrict to a stable trusted egress only if available; do not guess an allowlist for hosted GitHub runners |
| Storage | Protected GitHub environment secret `CLOUDFLARE_API_TOKEN`; never source code, browser code, chat, or runtime bindings |

Set `CLOUDFLARE_ACCOUNT_ID` separately in the protected environment. It is an identifier, not a credential.

For first creation, use a separate short-lived account-owned token with **Admin at the Workers product scope**, restricted to the selected account, or have the account owner create the Worker in the dashboard. Per-Worker permissions cannot target a Worker that does not yet exist. Revoke bootstrap credentials after validating deployment with the per-Worker Editor token.

Workers Editor permits existing-Worker deployment, version upload, rollback, secret management, and observability configuration. Durable Objects inherit permissions from their implementing Worker; they require no separate role. Deploying bindings does not require direct permissions on bound products. Validate the pinned Wrangler deployment with this restricted token and investigate any denied ancillary operation instead of restoring broad legacy access.

Important residual risk: bootstrap Admin can create/delete Workers across the selected account. Ongoing Editor is restricted to this Worker but can change code, secrets, and its Durable Object data. Use short expiry, protected CI, and preferably a dedicated demo account. Wrangler OAuth login does not currently support granular authorization; use an account-owned API token for scoped automation.

### Runtime credentials

| Runtime operation | Authentication |
| --- | --- |
| Workers AI inference | `env.AI` binding; no API token stored in the application |
| Own conversation/state storage | Durable Object binding; no API token |
| Static asset serving | Static Assets binding; no API token |
| Turnstile validation | Widget secret, stored as `TURNSTILE_SECRET_KEY`; this is not a Cloudflare account API token |
| Customer account inspection/mutation | Not supported; no customer credentials collected |

Do not add Workers AI permissions to the deployment token merely because the application uses an AI binding. Test binding deployment separately from REST inference or local remote-binding tooling.

### Optional, separate temporary tokens

| Use | Permissions and scope | Lifecycle |
| --- | --- | --- |
| Offline REST embedding generation or model evaluation | **Workers AI: Read** and **Workers AI: Edit**, scoped to the demo account, as required by Cloudflare's REST quick start | Create only if using REST rather than the deployed binding; keep out of app/normal CI; revoke after use |
| CLI live-log inspection | **Workers Metadata Read-Only**, scoped to this Worker; includes Durable Object observability | Use a separate token for observation-only access; the deployment Editor role already includes this access |
| Automated Turnstile management | Turnstile edit permission | Not needed when the user creates the widget in the dashboard |
| Automated Access setup | Relevant Access application/policy edit permissions | Not needed for the public Turnstile-protected MVP |

No DNS edit, Zone edit, Workers Routes edit, Account Settings edit, KV, R2, D1, Vectorize, billing, membership, token-admin, or support-ticket permissions are required by the chosen MVP. If later adding a custom domain, treat its zone permissions and routing as a separate explicitly approved change.

Prefer setting the Turnstile secret directly in the dashboard or via Wrangler's interactive secret input. Never put its value in a command argument or a committed configuration file. A CI token capable of deploying code remains sensitive even if it cannot directly read secrets.

## 5. Costs, operational limits, and optional enhancements

1. Start with Free-tier quotas where sufficient. Free quota exhaustion causes errors; it is not unlimited capacity.
2. Hosted embedding and LLM calls use one fixed `DemoControls` actor. Atomic reservations persist across session reset/deployments and roll at 00:00 UTC. See the [implemented guards](../README.md#public-demo-controls) for defaults and accounting limitations. The separately approved REST evaluation CLI is outside this hosted budget.
3. Treat model-token budget accounting as an application guardrail, not a guarantee against all platform charges. Monitor Workers and Durable Objects usage separately.
4. Keep model availability/authentication failures explicit. Do not silently switch models, enable paid plans, or return mock answers as live inference.
5. Optional AI Gateway integration can add routed-request rate/spend limits and observability. It is not needed to launch; if adopted, configure payload logging deliberately and ensure every inference call uses the gateway.
6. The user selected anonymous Turnstile-protected access. Reviewer-only Cloudflare Access is not required for this demo.
7. Optional custom domain, MCP interface, and larger retrieval corpus remain post-MVP work. The user-approved Clef/Llama comparison has been measured without enabling public inference.

## 6. Official references

Revalidate dashboard labels and API behavior when implementing; these references were reviewed on 2026-11-30.

1. [Agents SDK: getting started](https://developers.cloudflare.com/agents/getting-started/)
2. [Agents SDK: Lifecycle, compatibility, and SQLite configuration](https://developers.cloudflare.com/agents/getting-started/add-to-existing-project/)
3. [Durable Objects: getting started](https://developers.cloudflare.com/durable-objects/get-started/)
4. [Workers AI bindings](https://developers.cloudflare.com/workers-ai/configuration/bindings/)
5. [EmbeddingGemma 2](https://developers.cloudflare.com/workers-ai/models/embeddinggemma-2/)
6. [Llama 3.3 70B Fast](https://developers.cloudflare.com/workers-ai/models/llama-3.3-70b-instruct-fp8-fast/)
7. [Clef-flash](https://developers.cloudflare.com/workers-ai/models/clef-flash/)
8. [Workers Static Assets configuration](https://developers.cloudflare.com/workers/static-assets/binding/)
9. [workers.dev configuration and access](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/)
10. [GitHub Actions deployment and token setup](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/)
11. [API token permissions](https://developers.cloudflare.com/fundamentals/api/reference/permissions/)
12. [Workers AI REST authentication](https://developers.cloudflare.com/workers-ai/get-started/rest-api/)
13. [Workers AI pricing and quotas](https://developers.cloudflare.com/workers-ai/platform/pricing/)
14. [Durable Objects pricing and Free-tier support](https://developers.cloudflare.com/durable-objects/platform/pricing/)
15. [Turnstile setup](https://developers.cloudflare.com/turnstile/get-started/)
16. [Turnstile server-side validation](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)
17. [Workers Logs configuration, Issues, and Monitors](https://developers.cloudflare.com/workers/observability/logs/workers-logs/)
18. [Current Workers roles, granular scopes, and legacy replacements](https://developers.cloudflare.com/workers/authorization/workers/)
19. [Granular Wrangler authentication](https://developers.cloudflare.com/workers/authorization/)
20. [Durable Objects roles and permissions](https://developers.cloudflare.com/workers/authorization/durable-objects/)
21. [Turnstile server validation and eventual-consistency replay behavior](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)
22. [Turnstile test keys and their metadata limitations](https://developers.cloudflare.com/turnstile/troubleshooting/testing/)
