# Workers Triage

A read-only Workers deployment troubleshooting project built on Cloudflare Workers and a SQLite-backed Durable Object with the Agents SDK Lifecycle.

**Current milestone: deterministic preview, offline embedding-classification pipeline, and an internal bounded agent loop. This is not a finished live agent.** The UI explicitly identifies deterministic mode. It never calls Workers AI or queries customer accounts.

## Run locally

```sh
nvm use
npm ci
npm run dev
```

Open the localhost URL printed by Wrangler. Load a sanitized example, select **Inspect evidence**, and update the input to answer follow-up questions. Memory survives reloads; **Delete session** removes its evidence.

The `local` Wrangler environment intentionally has no AI binding. The production configuration declares `AI`, but the application does not call it yet. The missing-local-AI warning is expected; no Cloudflare credentials are needed locally or in tests.

```sh
npm run check
npm run eval
```

`check` covers type checking, Biome, Workers-runtime tests, and a production packaging dry run. `eval` is only a preliminary deterministic baseline against five separately labeled synthetic cases, **not** real-model accuracy or a completed release evaluation.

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
- Credential-free GitHub Actions CI; commits do not deploy.

Supported configuration inspection: KV, R2, D1, service bindings, Durable Objects, queue producers, AI, static assets, and vars. It does not verify resource existence or runtime secrets.

## Optional real-model classification evaluation

First enable Workers AI on the chosen account and configure `CLOUDFLARE_ACCOUNT_ID` and a **separate** `CLOUDFLARE_AI_TOKEN` with the Workers AI permissions in [plan.md](plan.md). Configure credentials locally; never paste them into chat, commit them, or reuse the deployment token.

```sh
npm run embeddings:generate
npm run embeddings:evaluate
```

These commands make billable Workers AI REST requests using synthetic fixtures only. Generation embeds 21 references and 21 tuning cases; evaluation embeds 12 held-out cases with the saved policy unchanged. Artifacts stay in ignored `artifacts/`; failed generation preserves any previous index and writes `embedding-calibration-failure.json`. Its misranked cases and dominating unsafe matches explain why thresholds cannot cover all classes. Partial policies in that report are **not deployable**.

The shared `wrangler-evidence-v2` renderer embeds redacted error/context and parsed configuration facts, not raw configuration text, unrelated values, or corpus labels. The submitted-evidence and rendered-input bounds are conservative 8,192-byte limits, not tokenizer counts. Old-format indexes require regeneration. Similarities are not confidence probabilities; candidate classification is not diagnostic authority.

**Genuine EmbeddingGemma measurements:** tuning accepted 6/15 supported cases across all classes with zero unsafe acceptances. The unchanged held-out set then failed the release gate: 2/9 supported cases correctly accepted, nine total abstentions, and one unsupported acceptance (accepted precision 2/3). The policy was not retuned against those results. See [the measured report](evaluations/embeddinggemma-corpus-v2.json). **Calibration success is not release readiness; public inference stays disabled.**

Follow [MANUAL_REVIEW.md](MANUAL_REVIEW.md) before approving this milestone.

## Internal agent loop

`src/agent.ts` implements up to five unique tool steps and one final decision, using `@cf/meta/llama-3.3-70b-instruct-fp8-fast`. The model selects validated JSON actions; it cannot supply arbitrary tool arguments, credentials, URLs, fixes, or escalation recipients. Questions and recommendations come from server-side evidence rules. A revised structured input can change the diagnosis; follow-up messages remain user-reported context, not verified fixes.

Agent turns are stored separately from existing deterministic turns in the same session Durable Object. All prior evidence and reports are included chronologically; oversized context fails rather than silently dropping history. The 12,000-byte context cap is conservative, **not an exact tokenizer limit**. Model output is capped at 512 tokens, each call times out after 15 seconds, and missing token usage remains unknown.

Completed retries reuse saved results; simultaneous identical requests share the active attempt. Failed attempts are not automatically replayed and count toward the ten-attempt session limit. A persisted interrupted attempt requires reset, preventing blind replay after restart. Reset/expiry cancels active work and prevents late results from restoring deleted evidence; cancellation cannot guarantee that a provider stops billing.

**`/api/chat` is still disabled.** The internal binding provider also refuses inference while `INFERENCE_ENABLED` is false. Tests inject scripted providers without Cloudflare credentials. No genuine Llama run has been performed. Embedding candidates are explicitly unavailable until a validated real index is configured; the loop currently uses deterministic evidence rules, not fabricated embedding scores.

## Remaining before an AI/live demo

Resolve the failed classification release gate under a fresh evaluation protocol before treating this index as release-ready. Then connect validated candidates to the agent, validate the Llama contract, and add Turnstile, exact model-context accounting, and global inference budgets before connecting live chat/UI. Cloudflare-support routing needs explicit platform evidence; it is intentionally not reachable from these basic checks.

Then configure Cloudflare account resources and scoped credentials, implement the manually triggered production deployment workflow, and complete real-model, observability, and browser release gates in [plan.md](plan.md). Do not present the foundation as the completed assignment.

No deployment has been attempted. A future deployment token should use temporary Workers product-level Admin for creation and individual-Worker Editor for updates. No customer API token belongs in this application.

## AI-assisted development evidence

[PROMPT_HISTORY.md](PROMPT_HISTORY.md) contains the verbatim user prompts from the agreed cutoff. It is a prompt-only record, not a full Copilot transcript. Export the final session using `/share file`, omit pre-cutoff discussion, mark any secret redactions, and include the reviewed transcript before submission.
