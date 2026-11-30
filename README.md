# Workers Triage

A read-only Workers deployment troubleshooting project built on Cloudflare Workers and a SQLite-backed Durable Object with the Agents SDK Lifecycle.

**Current milestone: runnable deterministic foundation, not a finished AI agent or live deployment.** The UI explicitly identifies this mode. It never calls Workers AI or queries customer accounts.

## Run locally

```sh
nvm use
npm ci
npm run dev
```

Open the localhost URL printed by Wrangler. Load a sanitized example, select **Inspect evidence**, and update the input to answer follow-up questions. Memory survives reloads; **Delete session** removes its evidence.

The `local` Wrangler environment intentionally has no AI binding. The production configuration declares `AI`, but no inference code calls it yet. The missing-local-AI warning is expected; no Cloudflare credentials are needed locally or in tests.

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
- Embedding similarity ranking and abstention logic, tested with synthetic vectors only.
- Credential-free GitHub Actions CI; commits do not deploy.

Supported configuration inspection: KV, R2, D1, service bindings, Durable Objects, queue producers, AI, static assets, and vars. It does not verify resource existence or runtime secrets.

## Remaining before an AI/live demo

Generate genuine EmbeddingGemma 2 reference embeddings, expand/tune/evaluate the corpus, implement the Llama tool-selection loop, and add Turnstile and global inference budgets. Cloudflare-support routing needs explicit platform evidence; it is intentionally not reachable from these basic checks.

Then configure Cloudflare account resources and scoped credentials, implement the manually triggered production deployment workflow, and complete real-model, observability, and browser release gates in [plan.md](plan.md). Do not present the foundation as the completed assignment.

No deployment has been attempted. A future deployment token should use temporary Workers product-level Admin for creation and individual-Worker Editor for updates. No customer API token belongs in this application.

## AI-assisted development evidence

[PROMPT_HISTORY.md](PROMPT_HISTORY.md) contains the verbatim user prompts from the agreed cutoff. It is a prompt-only record, not a full Copilot transcript. Export the final session using `/share file`, omit pre-cutoff discussion, mark any secret redactions, and include the reviewed transcript before submission.
