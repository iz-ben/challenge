# Classification milestone manual review

This PR adds an offline classification pipeline, not a working LLM agent. No real model metrics or live deployment are claimed. Review against `main` before merging; do not deploy this preview publicly yet.

## Credential-free review

1. Run `nvm use`, `npm ci`, and `npm run check`. Run `npm run types` and confirm `git diff -- worker-configuration.d.ts` is empty. The local-AI warning is intentional.
2. Inspect `src/corpus.ts`. There must be 12 reference, 12 tuning, and 12 evaluation cases, with all three supported classes and unsupported/ambiguous negatives. Check every label and expected disposition against its evidence and linked documentation. Missing evidence must not become a confirmed fix or a Cloudflare-support claim.
3. Compare scenarios across splits for paraphrases or equivalent configurations that could inflate held-out performance. Automated validation catches duplicate IDs, scenarios, exact evidence, and recognizable secrets; it does **not** establish semantic independence. Record any questionable cases in the PR before accepting the corpus.
4. Inspect `src/embeddings.ts` and its tests. Reference and query rendering must share the task prefix, redaction, model, and 768 dimensions. Invalid dimensions, zero/non-finite vectors, duplicate/missing indexes, unexpected models, provider failures, and oversized inputs must fail explicitly. Missing usage stays `null`; the byte bound is not exact token accounting. Redaction cannot guarantee detection of every secret.
5. Trace `buildEmbeddingIndex` and `calibrate` in `src/embedding-index.ts`. Only reference/tuning data may influence the saved policy. A safe policy must reject every incorrectly classified or unsupported tuning case and accept at least one correct tuning case per class; impossible calibration must fail. `evaluateEmbeddingIndex` must use the saved policy unchanged on evaluation cases only.
6. Review artifact validation: the corpus hash covers the current evidence/labels/metadata, and incompatible model, dimensions, prefix, versions, reference identities, or calibration counts must reject the artifact. Inspect tests for stale artifacts, exact competing-class ties, large finite vectors, and unsafe held-out acceptance. Oracle vectors test orchestration, **not** model accuracy.
7. Run `npm run dev`, load each existing UI fixture, and select **Inspect evidence**. Confirm follow-up questions, account-admin summaries, reload persistence, and **Delete session** still work. The UI must stay explicitly deterministic; `/api/chat` remains disabled and no request should invoke Workers AI.
8. Check named-environment behavior: top-level KV/R2/D1/service/Durable Object/queue/AI bindings and vars must not leak into a named environment. Top-level assets settings should inherit unless explicitly overridden; an absent environment must still request evidence. Guidance observations must say they are guidance, not newly observed facts.
9. Verify the CLI's missing-credential failure without touching existing artifacts:

   ```sh
   env -u CLOUDFLARE_ACCOUNT_ID -u CLOUDFLARE_AI_TOKEN npm run embeddings:generate
   env -u CLOUDFLARE_ACCOUNT_ID -u CLOUDFLARE_AI_TOKEN npm run embeddings:evaluate
   ```

   Both must exit nonzero with configuration instructions and must not create or overwrite an artifact. CI needs no Cloudflare secrets; commits and merges must not deploy.

## Optional genuine Workers AI review

1. Complete Workers AI onboarding for the chosen account. Configure `CLOUDFLARE_ACCOUNT_ID` and a separate `CLOUDFLARE_AI_TOKEN` locally using the permissions in `plan.md`. Do not commit, paste, print, or pass the credential as a command argument. These commands incur real model usage; use only the synthetic corpus.
2. Run `npm run embeddings:generate`. Inspect `artifacts/embedding-index.json`: 12 reference vectors, 12 calibration samples including three negatives, 768 dimensions, matching model/prefix/corpus hash, zero unsafe tuning acceptances, and at least one accepted tuning case per class. Generation uses two bounded requests for 24 cases; provider-reported token usage may be unavailable. A calibration failure is a valid blocker, not permission to weaken safety silently.
3. Run `npm run embeddings:evaluate`. Inspect every case in `artifacts/embedding-evaluation.json`, including top matches, scores, margins, abstentions, and unsafe acceptances. The classification gate requires at least 90% supported accuracy and zero incorrect/unsupported acceptances, which is stricter than the planned 95% accepted-precision minimum. With only nine supported cases, all nine must be correctly accepted to reach 90%; these are small-synthetic-corpus results, not production generalization.
4. Keep the index/policy frozen while evaluating. Do not tune thresholds against held-out failures. If a result informs dataset/model changes, retire that evaluation set from held-out status, add fresh scenarios, regenerate, and document the change.
5. Treat a passing report as a classification-only gate. It does not validate escalation dispositions, the Llama loop, abuse controls, observability, or live readiness. Keep artifacts ignored; attach only reviewed, sanitized metrics to the PR.
