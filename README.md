# Workers Triage

A read-only Workers deployment troubleshooting project built on Cloudflare Workers and a SQLite-backed Durable Object with the Agents SDK Lifecycle.

**Demo project: Gemma classification is integrated with the bounded Llama agent and six known walkthroughs passed real REST inference. No customer usage is expected.** A [deterministic preview](https://workers-triage.leobenkim.workers.dev) is deployed with inference disabled through the protected manual GitHub workflow. The user reports real Turnstile verification working after the loader/backend fixes; deployed-model/browser verification remains unfinished. An explicit manual live-deployment opt-in is prepared, not yet exercised.

Documentation: [delivery plan](doc/plan.md), [manual review](doc/MANUAL_REVIEW.md), [deployment runbook](doc/DEPLOYMENT.md), and [prompt history](doc/PROMPT_HISTORY.md).

Start with the [working demo scenarios](doc/DEMO_SCENARIOS.md): three current UI walkthroughs, four recorded Gemma successes, and an unsupported-case abstention.

## Run locally

```sh
nvm use
npm ci
npm run dev
```

Open the localhost URL printed by Wrangler. `/` is the chat-first workspace; `/workbench/` preserves the full evidence-focused interface. Both use the same cookie-owned session and saved turns. Locally, **Deterministic preview** makes no AI or Turnstile calls. Load a sanitized case and select **Inspect evidence**, or type an error and attach a redacted configuration under **Deployment context**.

On the conversation page, **New conversation** deletes the current session and evidence; on the workbench, use **Delete session**. Navigation between the pages does not create, copy, or reset the session. Saved evidence/history restore after reload, but the conversation composer clears completed messages rather than resubmitting them.

The `local` Wrangler environment intentionally has no AI binding. The production configuration declares `AI`, but inference remains disabled. The missing-local-AI warning is expected; no Cloudflare credentials are needed locally or in tests.

```sh
npx playwright install chromium
npm run check
npm run eval
```

`check` covers type checking, Biome, Workers-runtime tests, Chromium UI tests, and a production packaging dry run. Browser tests own a temporary local server on port 8791; that port must be free. Linux environments missing browser system libraries can use `npx playwright install --with-deps chromium` where installation is authorized (CI does this). `eval` is a preliminary deterministic baseline, **not** real-model accuracy or a completed release evaluation.

## Implemented

- Safe TOML and JSON/JSONC parsing and bounded input.
- Inspection of selected environment and supported configuration-defined bindings.
- Conservative handling of missing declarations, separately managed secrets, unsupported binding types, and competing permission/binding symptoms.
- Evidence, follow-up questions, recommended steps, and an account-admin escalation summary for reported role limitations.
- Session-owned cookies, same-origin mutation checks, seven-day expiry, ten-turn limit, request deduplication, and reset.
- Sanitized structured request/outcome logs with correlation IDs.
- A versioned 54-case synthetic corpus: 21 references, 21 tuning cases, and 12 unchanged held-out cases.
- Shared EmbeddingGemma 2 binding/REST providers, validated 768-dimensional vectors, safe input limits, cosine ranking, and tuning-only abstention calibration.
- Versioned, corpus-hashed local artifacts and frozen-policy held-out evaluation; orchestration tests use synthetic vectors only.
- Curated read-only guidance, explicitly separate from observed evidence.
- A schema-constrained Llama decision loop with an allowlisted read-only tool executor and server-enforced evidence/routing rules.
- Persistent agent follow-ups, tool provenance, usage, request deduplication, attempt limits, cancellation, and reset/expiry handling.
- A bundled genuine reference index, bounded Gemma candidates, per-step Llama decision schemas, and preserved real-agent walkthrough results.
- Cookie-owned Turnstile challenges, one-hour inference authorization, global token-replay protection, per-session throttling, and atomic daily inference reservations.
- Mode-aware known scenarios, gated HTTP chat, structured follow-ups, chronological mixed history, candidate/tool/usage provenance, and copy/download admin summaries.
- A responsive conversation-first home with message bubbles, example cases, a context disclosure, and expandable evidence/tool details; the original interface remains at `/workbench/`.
- Credential-free GitHub Actions CI; commits do not deploy.
- A main-only manual production workflow with checks, protected-environment wiring, serialized/stale-release guards, default-disabled inference with explicit billable live opt-in, and exact-mode/revision no-AI HTTPS health receipts. Disabled releases passed; live opt-in remains unexercised. Initial credential and widget failures are preserved in the runbook.

Supported configuration inspection: KV, R2, D1, service bindings, Durable Objects, queue producers, AI, static assets, and vars. It does not verify resource existence or runtime secrets.

## Optional real-model classification evaluation

First enable Workers AI on the chosen account and configure `CLOUDFLARE_ACCOUNT_ID` and a **separate** `CLOUDFLARE_AI_TOKEN` with the Workers AI permissions in [plan.md](doc/plan.md). Configure credentials locally; never paste them into chat, commit them, or reuse the deployment token.

```sh
npm run embeddings:generate
npm run embeddings:evaluate
```

These commands make billable Workers AI REST requests using synthetic fixtures only. Generation embeds 21 references and 21 tuning cases; evaluation embeds 12 held-out cases with the saved policy unchanged. Artifacts stay in ignored `artifacts/`; failed generation preserves any previous index and writes `embedding-calibration-failure.json`. Its misranked cases and dominating unsafe matches explain why thresholds cannot cover all classes. Partial policies in that report are **not deployable**.

The shared `wrangler-evidence-v2` renderer embeds redacted error/context and parsed configuration facts, not raw configuration text, unrelated values, or corpus labels. The submitted-evidence and rendered-input bounds are conservative 8,192-byte limits, not tokenizer counts. Old-format indexes require regeneration. Similarities are not confidence probabilities; candidate classification is not diagnostic authority.

**Genuine EmbeddingGemma measurements:** tuning accepted 6/15 supported cases across all classes with zero unsafe acceptances. The unchanged held-out set then failed the release gate: 2/9 supported cases correctly accepted, nine total abstentions, and one unsupported acceptance (accepted precision 2/3). The policy was not retuned against those results. See [the measured report](evaluations/embeddinggemma-corpus-v2.json). **Calibration success is not release readiness; public inference stays disabled.**

Follow [MANUAL_REVIEW.md](doc/MANUAL_REVIEW.md) before approving this milestone.

## Fresh three-model comparison

`npm run models:compare` makes approved, billable REST calls using the separate AI token above. It freezes a protocol manifest before inference, prepares every model before evaluating, and writes ignored `artifacts/classifier-comparison-v1.json`. The old 12 exposed cases are excluded; 24 new synthetic cases contain six per supported class and six unsupported cases. All models receive the same parsed-fact evidence, neutral batch indexes, and four-case evaluation batches. Gemma calibrates on the unchanged 21 references/21 tuning cases; Clef/Llama use fixed zero-shot criteria. This compares implemented strategies, not equal-training model capabilities.

**Measured on 2026-11-30; Gemma is the user-selected demo winner for conservative acceptance and low cost.** It accepted four cases correctly with zero unsafe acceptances in this comparison, at the cost of low coverage. None passed the original broad research gate (at least 17/18 supported correct, zero unsafe, and tuning safety). That gate and its results remain unchanged; it is not a prerequisite for documenting a curated demo.

| Model | Supported correct | Unsafe accepts | Abstentions / 24 | Eval batch p50 | Pros | Cons demonstrated |
| --- | --- | --- | --- | --- | --- | --- |
| EmbeddingGemma 2 | 4/18 | 0 | 20 | 515 ms | Cheap, inspectable references; tuning safety passed | Safe policy rejected most supported issues |
| Clef-flash | 17/18 | 4 | 3 | 499 ms | Fast typed choices and probability output | Tuning unsafe; accepted local/runtime negatives and the injection fixture |
| Llama 3.3 70B Fast | 17/18 | 1 | 6 | 2,284 ms | Rejected all six unsupported evaluation cases; potential reuse of the conversation model | Tuning unsafe; confused AI environment inheritance with missing binding; slower |

Latency is observed **per four-case request**, not per case or production throughput. Preparation is separate in the saved request records. Successful runs used 7,487 Gemma input tokens; 21,175 Clef input tokens; and 8,879 input/663 output Llama tokens. At documented prices these correspond to roughly $0.000013, $0.000805, and $0.004095 before free allowances. Usage/cost for the initial failed Llama contract attempt is unknown and excluded, so this is not an exact total invoice.

The first Llama attempt stopped during tuning because the decoder incorrectly required a JSON string. Cloudflare's [JSON-mode contract](https://developers.cloudflare.com/workers-ai/features/json-mode/) returns a structured object. The shared decoder now handles both encodings with the same strict action/classification validation and output bound. **Only Llama was rerun**, using `npm run models:compare -- --llama-only`; that writes separate `-llama` artifacts. Prompts, dataset, thresholds policy, and hashes did not change. Its first fresh evaluation was in this second run; Gemma/Clef results were not rerun or replaced.

Reviewed snapshots: [initial comparison](evaluations/classifier-comparison-v1.json) and [Llama-only completion](evaluations/classifier-comparison-v1-llama.json). Gemma was selected explicitly for the demo, not automatically promoted by the benchmark. No index is replaced and public inference remains disabled. These now-exposed cases are walkthrough examples, not fresh held-out evidence for subsequent model/prompt changes.

## Internal agent loop

`src/agent.ts` implements up to five unique tool steps and one final decision, using `@cf/meta/llama-3.3-70b-instruct-fp8-fast`. The model selects validated JSON actions; it cannot supply arbitrary tool arguments, credentials, URLs, fixes, or escalation recipients. Questions and recommendations come from server-side evidence rules. A revised structured input can change the diagnosis; follow-up messages remain user-reported context, not verified fixes.

Each integrated turn first obtains one Gemma candidate from `src/data/demo-embedding-index.json`. Its schema, corpus hash, reference identities, and calibration metadata are validated; scores, matches, usage, and index provenance persist with the turn, not vectors. Accepted candidates help recognize the documented alias/permission wording, but parsed facts and reported access context still control routing. Abstention or disagreement prevents a previously actionable report from finishing.

The first real agent attempt ignored prompt-only tool ordering and failed safely. Version 3 constrains each response schema to legal actions: configuration inspection first, no repeated/inapplicable tools, and no finish before required evidence/guidance checks. Server validation remains in place. Both Gemma and Llama calls are abortable and bounded at 15 seconds; failed attempts are not automatically retried.

Agent turns are stored separately from existing deterministic turns in the same session Durable Object. All prior evidence and reports are included chronologically; oversized context fails rather than silently dropping history. The 12,000-byte context cap is conservative, **not an exact tokenizer limit**. Model output is capped at 512 tokens, each call times out after 15 seconds, and missing token usage remains unknown.

Completed retries reuse saved results; simultaneous identical requests share the active attempt. Failed attempts are not automatically replayed and count toward the ten-attempt session limit. A persisted interrupted attempt requires reset, preventing blind replay after restart. Reset/expiry cancels active work and prevents late results from restoring deleted evidence; cancellation cannot guarantee that a provider stops billing.

**`/api/chat` returns 503 while `INFERENCE_ENABLED` is false or the AI binding is missing.** When deliberately enabled, it accepts `{ id, input, message }` and uses the existing cookie-owned, verified, throttled, globally budgeted session agent. There is no deterministic fallback for model/verification failures. Tests inject scripted providers; the separately approved CLI uses a private REST token.

```sh
npm run demo:evaluate
# One registered scenario, with a separate output file:
npm run demo:evaluate -- --scenario=environment-reference
```

These commands are billable. The default checks the four accepted comparison scenarios, unsupported `cmp-23`, and the staging-binding reference walkthrough. Reviewed real results: [five scenarios](evaluations/gemma-agent-demo-v3.json), [developer action](evaluations/gemma-agent-demo-developer-action-v3.json), and [the initial failure](evaluations/gemma-agent-demo-v2-failure.json). These are known examples, not fresh held-out accuracy, deployed-binding checks, or browser/persistence evidence. Durable Object persistence, deduplication, and reset during Gemma inference are separately tested in the Workers runtime.

## Remaining before an AI/live demo

Gemma integration, named REST flows, controls, gated widget/chat UI, and manual deployment workflow are implemented. Disabled releases passed genuine HTTPS/session checks. The user confirmed bootstrap revocation, widget secret storage, and successful manual widget testing after the deployed loader/Siteverify fixes. Individual grant/reload/reset summaries were not supplied. Next is an explicitly approved controlled deployed-binding/browser check, followed by remaining release/observability gates. A new broad classifier study is not required; generalization claims need fresh evaluation.

Keep session isolation, read-only tools, secret redaction, bounded inference cost, and a kill switch. Hosted access controls should match the demo audience; no customer rollout is planned. Cloudflare-support routing remains unavailable without explicit platform evidence.

Follow the [deployment runbook](doc/DEPLOYMENT.md) for **Actions > Deploy production > Run workflow** on `main`: leave the live checkbox unchecked for preview/disablement; explicitly check it only for approved billable anonymous access. Source defaults remain false. The [first deployed-model procedure](doc/DEPLOYMENT.md#controlled-first-deployed-model-check) covers one known turn and disabling again. No deployment or paid request was made while implementing this opt-in. Complete remaining gates before claiming a verified live demo.

The [protected release receipt](doc/DEPLOYMENT.md#protected-release-receipt-2026-11-30) and earlier bootstrap receipt record source commits, Worker version UUIDs, URL, UTC checks, the initial authentication failure, and limitations. The user-designated Editor credential successfully updated production; actual token scope/expiry and later bootstrap revocation were not independently inspected. No customer API token belongs in this application.

## Public-demo controls

Access is **anonymous with Turnstile**, not a reviewer allowlist. `GET /api/session/challenge` returns a public sitekey, action, and independent cookie-owned `cData`; `POST /api/session/verify` accepts only `{ "token": "..." }`. Server validation checks hostname, action, nonce, and five-minute freshness. Authorization lasts one hour and is revoked by reset/expiry. Tokens are atomically claimed globally before Siteverify, because its replay detection is eventually consistent; only hashes are retained for ten minutes.

Production Wrangler contains the real public `TURNSTILE_SITE_KEY` and exact `TURNSTILE_HOSTNAME` (`workers-triage.leobenkim.workers.dev`); the local environment keeps both empty. The user confirmed `TURNSTILE_SECRET_KEY` is stored as a Worker secret; its value was never supplied to this repository. [Early metadata checks](doc/DEPLOYMENT.md#real-turnstile-configuration-release-2026-11-30) passed at `f39b896`. After the loader and Workers-compatible Siteverify redirect fixes deployed, the user [accepted manual verification](doc/DEPLOYMENT.md#turnstile-verification-acceptance-2026-12-01) at `7454df4`. Missing configuration and invalid metadata still fail closed. Public dummy keys cannot satisfy the strict checks; tests mock Siteverify rather than weaken them.

The normal UI disables agent mode while inference is false. The user selected a [one-off manual widget check](doc/MANUAL_REVIEW.md#one-off-real-widget-check), not a new UI mode. Its initial loader failure and subsequent unsupported `redirect: "error"` backend failure remain documented alongside the user's successful retest. Parent CSP was not broadened. Public inference remains off until a separately approved live opt-in.

When the server enables inference, a fresh conversation defaults to **Gemma + Llama agent**; existing sessions restore the most recent saved turn's mode. A disabled server always keeps the UI in preview, and a restored preview does not load Turnstile even if AI becomes available. The workbench retains its preview-first behavior for new sessions. The official widget loads only in agent mode, sends its token separately from evidence, and waits for server verification.

Load a known scenario and select **Send message** on `/` or **Run agent** on `/workbench/`. A chat message supplies the error when none is attached; otherwise it is an unverified follow-up. Preview messages update the error instead of invoking a conversational model. Both interfaces still require an error and redacted configuration: this is not a new general-purpose/free-text support agent, and follow-ups never silently replace structured facts. Expand **Deployment context** when facts change. Candidate/abstention, provenance, read-only tool sequence, usage, and official sources remain available under each response's **Evidence and read-only checks**. Exports contain only the server-sanitized report. Reload restores history/authorization; reset revokes access and blocks late updates.

| Guard | Default |
| --- | --- |
| Daily model requests, including Gemma | 100 |
| Daily input credits | 250,000 |
| Daily reserved output tokens | 20,000 |
| Daily Siteverify attempts, including failures | 200 |
| Interval between new session inference attempts | 10 seconds |

`DemoControls` is an additional SQLite Durable Object class in the same Worker, not a separate service. Its fixed global actor reserves before every hosted model call; reservations survive session reset and are never refunded, including provider failures, unknown usage, or cancellation. Daily counters roll at 00:00 UTC. Input credits equal serialized request UTF-8 bytes plus 1,024 template-headroom credits; they are conservative accounting, **not exact tokenizer counts or a guarantee against all platform charges**. Output reserves the enforced 512-token cap per Llama call. The existing byte/context/turn bounds remain.

Limit exhaustion returns explicit errors with retry information; metadata-only reservation/rejection and 80%-threshold events support monitoring. There is no public budget-reset endpoint. The separate approved REST evaluation CLI does not use the hosted budget. `/api/chat` remains 503 in the source/default and currently deployed disabled mode; a later explicitly approved live opt-in changes that runtime mode only.

**Browser evidence:** `npm run test:browser` covers real local deterministic/DO flows on both pages, shared navigation/persistence/reset, mobile width, and mocked agent/widget flows including first-message transport retries, unverified follow-ups, escaping, and restored turns. These verify UI behavior, not genuine model or deployed-widget quality. HTTP tests separately exercise the real handler/session with scripted providers. Only Chromium is currently automated. Earlier REST measurements remain unchanged.

## AI-assisted development evidence

[PROMPT_HISTORY.md](doc/PROMPT_HISTORY.md) contains the verbatim user prompts from the agreed cutoff. It is a prompt-only record, not a full Copilot transcript. Export the final session using `/share file`, omit pre-cutoff discussion, mark any secret redactions, and include the reviewed transcript before submission.
