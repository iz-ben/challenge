# Workers Triage

A read-only Workers deployment troubleshooting project built on Cloudflare Workers and a SQLite-backed Durable Object with the Agents SDK Lifecycle.

**Current milestone: deterministic preview plus an offline embedding-classification pipeline, not a finished AI agent or live deployment.** The UI explicitly identifies deterministic mode. It never calls Workers AI or queries customer accounts.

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
- A versioned 36-case synthetic corpus with separate reference, tuning, and evaluation splits.
- Shared EmbeddingGemma 2 binding/REST providers, validated 768-dimensional vectors, safe input limits, cosine ranking, and tuning-only abstention calibration.
- Versioned, corpus-hashed local artifacts and frozen-policy held-out evaluation; orchestration tests use synthetic vectors only.
- Curated read-only guidance, explicitly separate from observed evidence.
- Credential-free GitHub Actions CI; commits do not deploy.

Supported configuration inspection: KV, R2, D1, service bindings, Durable Objects, queue producers, AI, static assets, and vars. It does not verify resource existence or runtime secrets.

## Optional real-model classification evaluation

First enable Workers AI on the chosen account and configure `CLOUDFLARE_ACCOUNT_ID` and a **separate** `CLOUDFLARE_AI_TOKEN` with the Workers AI permissions in [plan.md](plan.md). Configure credentials locally; never paste them into chat, commit them, or reuse the deployment token.

```sh
npm run embeddings:generate
npm run embeddings:evaluate
```

These commands make billable Workers AI REST requests using synthetic fixtures only. Generation embeds 12 references and 12 tuning cases; evaluation embeds 12 held-out cases with the saved policy unchanged. Artifacts stay in ignored `artifacts/`; failed generation preserves any previous index. Unsafe calibration fails rather than silently weakening the policy.

The 8,192-byte input bound is conservative, not a tokenizer count. Similarities are not confidence probabilities. Candidate classification is not diagnostic authority; the classification gate does not evaluate disposition, the future agent loop, or production readiness. **No genuine model run or accuracy measurement has been completed.**

Follow [MANUAL_REVIEW.md](MANUAL_REVIEW.md) before approving this milestone.

## Remaining before an AI/live demo

Generate genuine EmbeddingGemma 2 reference embeddings, validate the corpus separation and measured calibration/evaluation results, implement the Llama tool-selection loop, and add Turnstile and global inference budgets. Cloudflare-support routing needs explicit platform evidence; it is intentionally not reachable from these basic checks.

Then configure Cloudflare account resources and scoped credentials, implement the manually triggered production deployment workflow, and complete real-model, observability, and browser release gates in [plan.md](plan.md). Do not present the foundation as the completed assignment.

No deployment has been attempted. A future deployment token should use temporary Workers product-level Admin for creation and individual-Worker Editor for updates. No customer API token belongs in this application.

## AI-assisted development evidence

[PROMPT_HISTORY.md](PROMPT_HISTORY.md) contains the verbatim user prompts from the agreed cutoff. It is a prompt-only record, not a full Copilot transcript. Export the final session using `/share file`, omit pre-cutoff discussion, mark any secret redactions, and include the reviewed transcript before submission.
