# Workers Triage manual review

Run commands from the repository root; code and artifact paths below are relative to it. See the [delivery plan](plan.md) for account setup.

The current milestone is **Turnstile Siteverify redirect fix review** below. Earlier milestone instructions remain for reproducibility.

Gemma is selected for a curated synthetic demo, with no customer usage expected. Six known REST agent flows passed. The disabled-inference CLI bootstrap, basic genuine HTTPS/session checks, and first reviewer-approved GitHub release passed; real-widget/deployed-inference checks remain unfinished. Historical research and initial release failures are preserved.

## Turnstile Siteverify redirect fix review

1. Compare `fix/turnstile-siteverify-redirect` against merged `main`. The user reported `/api/session/verify` returning **Turnstile verification is unavailable.** This is a backend Siteverify failure, distinct from the earlier loader error and provider iframe's `data:,` CSP warning.
2. The Worker pins compatibility date `2026-11-30`, without `fetch_redirect_error`. [Workers request documentation](https://developers.cloudflare.com/workers/runtime-apis/request/#options) says `redirect: "error"` throws before sending a request unless that flag is enabled or the date is at least `2026-12-22`. The previous Siteverify request used that unsupported mode. A regression test constructing the outbound request in the actual Workers runtime reproduced a `TypeError` and the exact 503 response before the fix; old fetch-only mocks bypassed request construction and missed it.
3. The fix uses supported `redirect: "manual"` instead of changing the compatibility date or adding runtime flags. The existing `response.ok` guard rejects redirect responses; the secret/token must never be forwarded to a redirect target. The fixed HTTPS URL, five-second timeout, no-retry behavior, strict hostname/action/nonce/freshness checks, replay claims, budgets, and disabled inference remain unchanged. No CSP or browser UI changes belong to this fix.
4. Run `npm run check` and regenerate types without drift. The new regression exercises native request construction before returning mocked provider responses, accepts valid verification evidence, and rejects 302/307/308 redirects with one fetch each. It makes no real Siteverify or model calls. The Node-only release script's `redirect: "error"` remains valid and is deliberately unchanged.
5. After merge, deploy through the protected manual main workflow and confirm the exact revision with inference false. Repeat the one-off normal-browser procedure below with a fresh widget token: tokens from failed requests were already claimed and cannot be reused. A successful current grant, identical grant after reload, and deletion/401 are still required before declaring real verification complete. This source fix is not itself a deployment receipt or proof that the dashboard allowlist and key pair are correct.

## Turnstile ready loader fix review

1. Compare `fix/turnstile-ready-loading` against merged `main`. The application change sets the dynamically inserted script's `async` property to false before insertion; no `defer` attribute is added. Dynamic scripts otherwise default to async. The existing official URL, `turnstile.ready()` wait, timeout, CSP, and fail-closed verification path remain in place.
2. Read the failure evidence below. The first genuine browser attempt reported the provider's async/defer error. The old browser mock accepted any `ready()` call and missed this integration restriction. Its replacement rejects async/defer scripts, making the existing agent verification test fail against the old loader.
3. Run `npm run check` and regenerate types without drift. Browser tests still mock Turnstile and live-agent responses; they prove the corrected loading contract, not a genuine widget solve or deployed-model quality.
4. No new UI mode/page, backend bypass, credential, policy/index change, or inference enablement is introduced. The user chose the one-off browser procedure below instead. Diagnostic form submissions are blocked locally during that check, in addition to the unchanged false server flag.
5. After merge, deploy through the protected main workflow and confirm the exact revision with inference false. Then repeat the one-off procedure in a fresh private window. Do not retry the known-broken deployed loader or patch server guards to make it pass. Delete any failed check's session before closing its window.
6. Preserve the first failure. A successful real widget solve, restored grant after reload, and confirmed reset remain pending until the user supplies safe summaries after the fix is deployed.

## One-off real widget check

The user selected a manual browser check, **not a new application mode or page**. This uses the already-deployed widget and verification handlers. It temporarily overrides only the browser's disabled mode option, with a submit blocker as extra protection. The server inference flag, authorization checks, budgets, and deployed code remain unchanged.

**First user-executed attempt failed:** `Remove async/defer from the Turnstile api.js script tag before using turnstile.ready()`. The loader fix subsequently deployed at `d8ca8f3d3d21da2d46dcc2bf490429b1044f673c`; live browser diagnostics confirmed async/defer false and widget rendering without that application error. The user then reported the backend verification failure described above. No successful grant/reload evidence was supplied. The redirect fix must be merged/deployed before retrying; neither failure establishes a key/secret mismatch.

[Cloudflare's testing guidance](https://developers.cloudflare.com/turnstile/troubleshooting/testing/) says Playwright is detected as a bot. Prior live headless diagnostics also deliberately blocked verification POSTs; they were not real-human pass/fail checks. Use the normal-browser procedure below rather than weakening checks or broadening the parent's CSP to address an iframe policy.

A real solve can consume a daily Siteverify reservation; no model call is needed. Use a fresh private browser window with no customer evidence. Do not use dummy keys, bypass browser protections, or paste tokens/cookies/nonces into chat.

1. Open `https://workers-triage.leobenkim.workers.dev` and wait for startup to finish. Open DevTools on that exact origin. Review and run this snippet; it refuses an enabled-inference server and blocks all diagnostic form submissions in this page:

   ```js
   (async () => {
     if (location.origin !== "https://workers-triage.leobenkim.workers.dev")
       throw new Error("Open the exact demo origin first.");
     const response = await fetch("/api/health");
     if (!response.ok) throw new Error(`Health failed: ${response.status}`);
     const health = await response.json();
     if (health.inferenceEnabled !== false)
       throw new Error("Stop: server inference is not confirmed disabled.");
     const selector = document.querySelector("#mode");
     const form = document.querySelector("#diagnostic");
     if (!selector || selector.disabled || !form)
       throw new Error("Wait for page startup to finish.");
     form.addEventListener("submit", (event) => {
       event.preventDefault();
       event.stopImmediatePropagation();
     }, { capture: true });
     selector.querySelector('option[value="agent"]').disabled = false;
     selector.value = "agent";
     selector.dispatchEvent(new Event("change"));
     console.log("Widget check only: form submissions blocked; server inference off.");
   })();
   ```

2. Complete the real Managed widget if it requests interaction. The existing app must show **Verified until ...** after server verification. Do not click **Run agent** or load/submit evidence. The client label is intentionally overridden for this check; it does not mean server inference is enabled. If loading/verification fails, preserve only the visible error/status and skip to cleanup in step 5 rather than loosening any server check.
3. After success, run the snippet below. It reads the session's server grant and prints only a safe summary, never the challenge response, token, cookie, or nonce:

   ```js
   (async () => {
     if (location.origin !== "https://workers-triage.leobenkim.workers.dev")
       throw new Error("Open the exact demo origin first.");
     const response = await fetch("/api/session/challenge");
     if (!response.ok) throw new Error(`Challenge status: ${response.status}`);
     const grant = await response.json();
     const healthResponse = await fetch("/api/health");
     if (!healthResponse.ok) throw new Error(`Health failed: ${healthResponse.status}`);
     const health = await healthResponse.json();
     if (health.inferenceEnabled !== false)
       throw new Error("Stop: server inference is not confirmed disabled.");
     if (!Number.isFinite(grant.verifiedUntil) || grant.verifiedUntil <= Date.now())
       throw new Error("No current server verification grant.");
     console.log(JSON.stringify({
       checkedAt: new Date().toISOString(),
       revision: health.revision,
       inferenceEnabled: health.inferenceEnabled,
       verifiedUntil: new Date(grant.verifiedUntil).toISOString()
     }, null, 2));
   })();
   ```

4. Reload the page. Normal agent mode must be disabled again. Repeat step 1 to expose only this browser's verification UI; the existing server grant should restore **without a new solve**. Repeat step 3: its `verifiedUntil` should match the first report, while inference remains false.
5. Click **Delete session** and wait for the deletion message. Run the cleanup check below, then close the private window. A 401 confirms the cleared cookie cannot read a challenge; this does not separately prove seven-day expiry or every concurrency case.

   ```js
   (async () => {
     if (location.origin !== "https://workers-triage.leobenkim.workers.dev")
       throw new Error("Open the exact demo origin first.");
     const response = await fetch("/api/session/challenge");
     if (response.status !== 401)
       throw new Error(`Reset not confirmed: challenge status ${response.status}`);
     console.log("Session cleanup confirmed: challenge requires a new session (401).");
     location.reload();
   })();
   ```

6. Report only the two safe summaries, whether the same grant restored without another solve, and whether reset was confirmed. Any result is user-executed browser evidence, not agent-operated automation or model-quality evidence. If a widget fails, include only its visible error/code and browser type, not Network request/response bodies.

## Turnstile metadata release review

1. Compare `docs/turnstile-config-release` against merged `main`; this follow-up changes documentation only. Inspect [run 46470574311](https://github.com/iz-ben/challenge/actions/runs/46470574311): main SHA `f39b8963fe9534a56fc1a6b3ff3194cbad663b1a`, successful checks, current-main preflight, deploy, and health/receipt steps. Read the [release evidence](DEPLOYMENT.md#real-turnstile-configuration-release-2026-11-30).
2. Read `/api/health` on the preview origin. Until another release, expect the SHA above, deterministic mode, and inference false. The source SHA/version tag is not the Worker version UUID; obtain that UUID from authenticated deploy logs before using this version as a rollback target. Public log access was unavailable to this verification.
3. Live HTTP verification used a disposable cookie-owned session: challenge without cookie 401, secure session creation 201, configured challenge 200 with exact public sitekey/hostname/action and a UUID nonce, null verification grant, disabled chat 503, and successful session reset. Cookies/nonces stayed within the disposable check and were not recorded in the receipt. No model or Siteverify call was made. Metadata reproduction steps remain in the configuration review below.
4. Do not interpret these results as a real widget solve or a key/secret match. No browser/Siteverify/model request was made; agent mode remains disabled. Controlled no-AI widget verification and separately approved deployed-model checks are still needed before public inference. Do not weaken existing guards to make either pass.

## Real Turnstile configuration review

1. Compare `feat/real-turnstile-config` against merged `main`. Production public variables change to sitekey `0x4AAAAAAGZ7n5dRtuaL-dHj` and hostname `workers-triage.leobenkim.workers.dev`; generated types reflect the production/local union. No private secret, token, AI flag, budget, migration, model index/policy, or recorded evaluation should change.
2. Keep the local environment's sitekey/hostname empty, AI binding absent, and inference false. Run `npm run types`, `npm run typecheck`, `npm run lint`, `npm test -- tests/demo-controls.test.ts tests/worker.test.ts`, and `npm run build`. Type regeneration must be stable. Checks remain credential-free and must not contact Siteverify or either model.
3. Confirm in the Turnstile dashboard that the supplied widget is Managed and restricted to the exact hostname, and that the matching private secret is stored on the Worker as `TURNSTILE_SECRET_KEY`. Do not paste, print, export, or commit it. The user confirmed storage and bootstrap-token revocation; those dashboard operations were not independently inspected.
4. After merge, use the protected manual production workflow on `main`, approve its deployment, and inspect its revision/health receipt. Do not deploy the branch directly or enable inference. Ordinary Wrangler deployment preserves the existing secret while applying these public variables.
5. After that release, open DevTools only on the exact preview origin. A disposable metadata check can use `await fetch("/api/session", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })`, then `await fetch("/api/session/challenge")`. Expect 201 then 200; inspect public sitekey/hostname/action and a fresh nonce in the Network response. Finish with `await fetch("/api/session", { method: "DELETE" })`. Do not copy cookies/nonces into chat. This does not call Siteverify or AI.
6. If challenge returns 503, inspect secret presence, exact name, and configuration without logging values; a stored secret alone does not establish a correct key pair. A request on any hostname other than the configured one must remain rejected. Do not weaken hostname/action/nonce/freshness checks or switch to dummy keys.
7. Agent mode must remain unavailable while inference is false. Preview must not load the real widget. Therefore metadata success is not a genuine widget solve, verification grant, or deployed-model/browser result. Controlled widget verification and separately approved model checks are next release gates, not completed by this configuration PR.

## Protected release verification review

1. Compare `docs/protected-release-receipt` against merged `main`. Only documentation changes; no workflow, source configuration, model policy/index, migration, or evaluation result is altered. Read the [protected receipt](DEPLOYMENT.md#protected-release-receipt-2026-11-30).
2. Inspect [run 46464927726](https://github.com/iz-ben/challenge/actions/runs/46464927726), attempt 2. Confirm main SHA `e2f370469cd7cd7963ed117b5ba963719c3e1180`, successful checks, current-main preflight, deployment, and health/receipt steps. The deployed Worker version UUID from logs is `c190b8cc-508c-4b92-9dd1-c1450cb717e8`; it is not the source SHA.
3. Keep the failed first attempt visible: Cloudflare authentication failed before upload with codes `10000` and `9109`. The old disabled bootstrap stayed healthy. A user-corrected credential and newly approved retry succeeded; neither exact secret-entry mistake nor token scope/expiry was inspected. Do not claim a permission broadening was required.
4. Verify the environment has required reviewers and exactly one custom deployment rule, branch `main`. Those settings were read from GitHub's public API, and the run was observed waiting for approval before the user approved production. The user dispatched it in the UI; this CLI did not authenticate to GitHub or bypass the gate.
5. Open `/api/health` on the preview URL. Until another approved release, expect the deployed SHA above, deterministic mode, and inference false. This GET invokes no model. Do not rerun deployment solely to review documentation. The full release-gate checklist still includes deliberately unexercised stale/non-main/serialization cases and real-widget/AI/browser checks.
6. Revoke temporary bootstrap access now that the configured production credential's update succeeded, and remove the bootstrap value from local credential-loading configuration. Do not revoke the production Editor token or send any token value to chat. Actual revocation remains user work. Configure the real widget next, with inference still disabled.

## Disabled-inference bootstrap review

1. Compare `docs/disabled-bootstrap-receipt` against merged `main`. Changes are documentation-only: no code, variables, migration, index, threshold, model report, or workflow change. Review the [bootstrap receipt](DEPLOYMENT.md#bootstrap-receipt-2026-11-30) and distinguish its deployed source SHA from this later documentation commit.
2. Open `https://workers-triage.leobenkim.workers.dev/api/health`: expect revision `cf033c6e14bc8092ffdcb211b8c2806a64311db3`, `status: ok`, `mode: deterministic-foundation`, and `inferenceEnabled: false` until a later approved release. This is a cheap no-AI request. The recorded version UUID is `34eee639-640a-4a43-a6ce-98ba1ef9d56f`, not the source SHA.
3. Optionally inspect the public deterministic preview manually using synthetic examples only. Agent mode must remain unavailable. Try staging, inspect, reload, and delete; do not paste actual credentials or customer data. Automated live HTTP checks already verified the staging class/disposition, stored-turn snapshot, and empty snapshot after deletion, but no real browser automation has been run against the deployed URL.
4. Verify the receipt's scope: secure-cookie creation, missing-cookie 401, cross-origin 403, malformed-input 400, disabled-chat 503, unconfigured-challenge 503, and page CSP were checked over genuine HTTPS. These are not enabled-agent, Siteverify, broad abuse/expiry/concurrency, or observability-notification results.
5. Before another production release, configure main-only/reviewer-protected GitHub `production`, the public `DEMO_URL`, and a separate per-Worker Editor account/token secret. Do not put bootstrap Admin or REST AI credentials into that environment. Verify a normal manual update with the scoped token, then revoke bootstrap access. The GitHub CLI remains unauthenticated; no environment protections were verified or changed by the bootstrap.
6. Configure a real Turnstile widget for the exact deployed hostname and separately approve controlled AI-binding/browser checks before changing inference. Existing REST agent reports do not establish that the deployed binding works. Keep failed historical measurements unchanged.

## Manual production deployment review

1. Compare `feat/manual-production-deploy` against merged `main`. Inspect `.github/workflows/deploy.yml`, `scripts/release.ts`, `tests/release.test.ts`, and the [runbook](DEPLOYMENT.md). No model policy/index/evaluation, migration, Wrangler defaults, or public inference behavior should change.
2. Run `npm run check` and `npm run types`; declarations must remain unchanged. The focused command is `npm test -- tests/release.test.ts`. Existing Chromium setup/port requirements still apply. These are credential-free scripted checks, not a workflow run, deployment, or real HTTPS evidence.
3. Verify `Deploy production` has only `workflow_dispatch`, no arbitrary revision/URL/enable-inference inputs, an explicit non-main failure, and a main guard on the production job. Checkout/setup-node actions are SHA-pinned, Node comes from `.nvmrc`, and Wrangler comes from `npm ci`. Both jobs check out the dispatched immutable SHA. Failed checks must block the production job.
4. Inspect the credential boundary: only the production environment's deploy step gets Cloudflare account/token secrets. Checks/PRs must not receive them. The GitHub token is `contents: read`; no write/OIDC/PR-triggered privileged workflow is introduced. Secrets do not appear in command arguments. Environment protections are dashboard configuration, not guaranteed by YAML: do not add the token until main-only deployment/reviewer rules are configured.
5. Trace serialization/staleness: the fixed group covers deployment through smoke, `cancel-in-progress` is false, and preflight checks current main after approval/dependency installation. A changed SHA records a clear skip and gates off deploy/smoke; GitHub API failure or invalid metadata fails closed. Review the documented small main-update race, pending-run replacement, and prohibition on simultaneous manual/dashboard releases.
6. Trace `releaseTarget` and smoke tests: only the fixed Worker's root `workers.dev` HTTPS URL is accepted. Redirects, credentials, paths, query strings, oversized/malformed data, and wrong/enabled-inference metadata fail. Healthy old revisions and HTTP failures have bounded propagation retries; only GET health is requested, without cookies, authorization, Turnstile, or AI. All scripted network tests must remain offline.
7. Review the real deploy command without executing it: full-SHA revision/tag, logged run ID, explicit false inference override, and source-config false-flag preflight. It deliberately cannot enable inference. Ordinary deploys preserve secret bindings but replace non-secret vars; no customer credential, bootstrap token, or Turnstile secret belongs in this workflow.
8. Read setup/failure/rollback guidance: separate first-create Admin access from per-Worker Editor updates, explicitly select a version UUID rather than SHA, inspect compatibility first, and never assume rollback undoes stored-state or class migrations. A failed smoke can follow a successful deployment. Receipt distinguishes tested revision/tag from Wrangler's version UUID.
9. After this PR merges and setup is approved, exercise GitHub controls deliberately: a non-main dispatch fails before deployment; a stale run skips after main advances; main waits for production approval; normal main dispatch deploys only after checks pass. Confirm pushes/PRs do not deploy, no competing Workers Builds integration exists, the Editor token is sufficient, and the real health revision equals the dispatched SHA. These hosted checks remain pending, not simulated successes.
10. Do not deploy or enable inference merely to review this PR. User setup and approved disabled-inference release are next. Then complete controlled real-widget/AI-binding/browser and usage/log/notification checks from the plan before public enablement; keep existing failed measurements intact.

## Gated chat UI review

1. Compare `feat/live-chat-ui` against merged `main`. Run `npm ci`, `npx playwright install chromium`, and `npm run check`. Linux CI installs browser system dependencies with `--with-deps`; do so locally only where authorized. Focused checks: `npm test -- tests/worker.test.ts` and `npm run test:browser`. Port 8791 must be free; tests start/stop their own credential-free local server. Regenerate types and confirm no drift.
2. Trace `src/index.ts`: health/fixture requests must make no model calls. Agent fixtures expose only named synthetic inputs, not expected labels/dispositions. `/api/chat` remains 503 with the flag false or AI binding absent; enabled requests require same-origin JSON, the existing cookie, strict schema, 32-KiB total bound, and the existing verified/throttled/global-budget session. Errors preserve status/retry information and never become deterministic answers.
3. Inspect `src/demo-scenarios.ts` and the CLI extraction. The six registered IDs, order, exact inputs, and expectations remain unchanged. Source/reviewed index, calibration policy, prompts, and old measurements must not change. The JSON import attribute is required by the native Node ESM browser runner; verify bundling and the existing schema tests still work.
4. Run `npm run dev` with unchanged configuration. Agent mode must be disabled. Load staging, inspect, reload, and confirm sanitized fields/history restore. Load the account-admin fixture; compare copy/download summary contents, then delete the session. Form/history must clear. Preview must never load Turnstile or POST chat.
5. Inspect `public/app.js`: agent mode loads only the official script, waits for `turnstile.ready`, supplies server action/cData/sitekey, disables automatic response fields, and submits the token separately. Render/expiry/error/load failures must disable inference visibly. Reload asks the server about existing verification instead of trusting browser storage; tokens are never logged or persisted in local storage.
6. Review structured evidence/follow-ups and history. The client sends follow-up outside `input`; actual server-sanitized data replaces the fields after save. History merges old preview and agent turns chronologically, treats follow-ups as unverified, and shows candidate/abstention, index/reference provenance, tool sequence, and unknown/known usage correctly. No vectors or confidence-probability claims.
7. Review client lifecycle: controls prevent concurrent sends; user reset remains available during a request. Reset aborts the client request, invokes server reset, clears widget/grant/form/history, and invalidates late callbacks/responses. Uncertain transport failures retain an unchanged request UUID for manual retry; definitive errors do not auto-retry. HTTP/model/budget failures must stay visible with no extra inference.
8. Check safe rendering and both CSP sources. Text uses DOM text nodes; links require official HTTPS URLs; exports use sanitized text. `_headers` matters because Static Assets bypass Worker-first routing outside `/api/*`. Initial browser runs exposed the missing asset CSP allowance and DOM IDs shadowing `window.turnstile`/`form.reset`; those were fixed by scoped policy updates and non-colliding IDs, not disabled security checks.
9. Inspect browser evidence honestly: one test exercises real local preview/DO persistence, export, and reset. Four tests mock widget and live APIs using reviewed known reports, covering follow-up rendering (including HTML-like text), reload, failures, abstention, and late reset responses. These are Chromium UI tests, not fresh model, real Turnstile, or deployed-binding evidence. HTTP tests separately use the real handler/session with scripted providers.
10. Do not enable inference or deploy for this milestone. Next add the manual deployment workflow and actual account/widget/hostname setup, then approve real-widget/AI-binding smoke checks and browser review under controlled access before anonymous enablement. Follow the existing six scenarios, inspect platform usage/logs, and preserve failures. Full submission transcript export remains user work.

## Public-demo controls review

1. Compare `feat/public-demo-controls` against merged `main`. Run `npm run check`; focused tests are `npm test -- tests/demo-controls.test.ts tests/agent-session.test.ts tests/worker.test.ts`. Regenerate `npm run types` and confirm it leaves the committed declarations unchanged. No credentials, model inference, or real Siteverify calls belong in CI.
2. Review `wrangler.jsonc`: the new `v2` migration adds only SQLite `DemoControls`; existing session storage/class and `v1` remain intact. Local/production bindings and defaults must agree. `INFERENCE_ENABLED` stays false; no deployment workflow or live-chat wiring is added.
3. Trace `/api/session/challenge` and `/api/session/verify`. The existing cookie derives the session; `cData` is an independent nonce, not the cookie ID. The client supplies only a bounded token, never an expected hostname, nonce, budget, or DO name. POST requires same-origin JSON. Public configuration must never expose the secret.
4. Inspect `DemoControls.verifyChallenge`: a fixed HTTPS target, no redirects/retries, a five-second timeout, exact configured hostname/action/nonce, and five-minute freshness. Every invalid/malformed/provider failure must deny authorization. Token hashes are claimed atomically before network validation; parallel and cross-session reuse must fail even if Siteverify would accept both. Failed attempts count toward the daily verification cap. Hash cleanup must survive midnight without reopening the replay window.
5. Trace `TriageSession.verifyInference`: Siteverify runs outside storage critical sections. Reset/expiry during verification must prevent late authorization. Authorization lasts one hour; unverified/expired sessions cannot start hosted inference. Reset removes the nonce/grant. Completed duplicate turns reuse the result without another verification/model charge; new attempts are throttled for ten seconds, including after provider failure.
6. Inspect `budgetedProviders`: preflight/redaction remain before model spend. Every hosted Gemma query/Llama decision reserves on the fixed global actor before its provider call. Request/context/schema bytes plus 1,024 headroom determine input credits; 512 output tokens are reserved per Llama call. This is conservative accounting, not an exact tokenizer or invoice guarantee. Failed, cancelled, and unknown-usage calls are not refunded. The approved standalone REST CLI is deliberately separate.
7. Verify independent request/input/output exhaustion and concurrent reservations. Different sessions, reset, and redeploying the same class/name must not bypass the global ledger. UTC midnight resets daily counters but not still-live token claims. Limits return explicit errors/retry information. Verification cap configuration cannot exceed 500 to keep its bounded hash registry within storage limits. There is no public reset/limit-edit endpoint.
8. Review metadata-only `demo_budget_reserved`, `demo_budget_near_limit`, `demo_budget_rejected`, verification, and turn-failure events. Inference events correlate by turn ID; HTTP verification events by request ID. No token, hash, secret, evidence, or raw provider error bodies belong in logs. Unknown actual model usage remains `null`, separate from reserved credits. Dashboard notifications remain deployment work.
9. For later live setup, create a Managed widget restricted to the exact intended demo hostname. Set public `TURNSTILE_SITE_KEY`/`TURNSTILE_HOSTNAME` in Wrangler and store `TURNSTILE_SECRET_KEY` interactively or in the dashboard. Dummy keys are refused: their successful response lacks the action/cdata and usable hostname needed here. Tests mock complete Siteverify metadata, never relax these checks. Verify with the real widget once its UI is connected; do not flip inference or deploy during this milestone.
10. Run the existing local fixture UI, reload, and delete the session. It remains deterministic; health makes no AI call, `/api/chat` stays 503, and unconfigured challenge endpoints return 503. CSP adds only the Turnstile HTTPS origin for scripts/frames/connections; no unsafe-inline or arbitrary external origin. Next work is widget/chat integration, then deployed-binding/browser verification and manual deployment.

## Gemma agent-integration review

1. Compare `feat/gemma-agent-integration` against merged `main`. Run `npm run check`, then `npm run types` and verify generated declarations are unchanged. Focused checks: `npm test -- tests/agent.test.ts tests/agent-session.test.ts tests/embeddings.test.ts tests/embedding-index.test.ts`. No credentials or paid inference belong in CI.
2. Inspect `src/data/demo-embedding-index.json` and `loadDemoIndex`. This is the previously generated genuine 21-reference index, not oracle vectors. Corpus/model/renderer/dimensions, reference identities, and safe tuning counts must validate. Its timestamp/threshold differs slightly from the separately generated comparison policy; the new agent reports must match this bundled artifact. Do not rewrite earlier reports or retune it.
3. Trace `agent-candidate.ts`, `classifyEvidence`, and `bounded-inference.ts`. Only one query runs per attempted integrated turn. Redaction and context preflight precede inference; candidate metadata is capped at 2,048 bytes and context reserves 4,096 bytes for candidate/policy growth. Signals reach both binding/REST requests; timeout/reset stops further decisions and late persistence, but cannot guarantee cancelled-provider billing stops. No vectors enter session state.
4. Review `diagnose`'s optional server-supplied candidate hint. It only helps recognize the demonstrated undefined-alias or explicit Cloudflare deployment-API access wording. It does not bypass mixed symptoms, parsed alias/environment facts, reported permission context, or missing evidence. Abstention/disagreement removes actionable steps/escalation until confirmed; a candidate cannot establish a Cloudflare fault.
5. Inspect the version-3 decision schema and runtime guards. The first permitted action is configuration inspection. Later schemas expose only relevant, unfinished tools; matching guidance/required checks precede finish. Ask requires an unresolved server question. A provider ignoring the schema still cannot execute repeated/inapplicable tools or fabricate fixes, URLs, credentials, or ticket actions.
6. Trace `TriageSession`: provider/index work runs outside `blockConcurrencyWhile`. Receipts reserve before inference, completed/concurrent retries reuse the candidate and turn, failed/interrupted attempts are not blindly replayed, and ten attempts remain the cap. Test reset during the **Gemma** stage: no Llama call or restored turn. Legacy unavailable candidates and prompt versions remain readable.
7. Review `evaluations/gemma-agent-demo-v2-failure.json` before the v3 success files. The first real attempt skipped required checks and failed. Five v3 scenarios and the separate developer-action reference all passed expected class/disposition; verify tools and account-admin summary individually. These known/reference examples are demonstrations, not fresh held-out accuracy or deployed/browser evidence.
8. For approved billable reproduction, load the separate AI credentials and run `npm run demo:evaluate`. To isolate a registered input, use `npm run demo:evaluate -- --scenario=environment-reference` or `--scenario=cmp-15`; subset output uses a separate filename. Failed expectations must exit nonzero while preserving an honest ignored artifact. Missing credentials must fail before inference/output.
9. Run the existing local fixture UI, reload, and delete the session. It must remain explicitly deterministic, and `/api/chat` must remain 503. Do not flip `INFERENCE_ENABLED`, add customer credentials, or deploy for this milestone. The real REST CLI is a private review path, not a public inference bypass.
10. Inspect metadata-only logs and accounting: candidate and tool/model events share the turn ID; candidate token usage is separate from Llama prompt/completion usage. Unknown usage stays `null`; failure/provider bodies and credentials must not appear. Access mode, global budgets, live chat UI, and deployment remain next work.

## Fresh classifier-comparison review

1. Compare `feat/classifier-comparison` against merged `main`. Run `nvm use`, `npm ci`, and `npm run check`; run `npm run types` and confirm no generated binding drift. Focused tests: `npm test -- tests/model-comparison.test.ts tests/embeddings.test.ts tests/embedding-index.test.ts tests/agent.test.ts`. Oracle vectors/scripted outputs are orchestration checks, not real accuracy evidence.
2. Review every `src/comparison-corpus.ts` label against its evidence and sources. There are six cases per supported class plus six negatives. The original 42 reference/tuning cases must be unchanged; the old 12 exposed evaluation cases must be absent from fresh scoring. Audit semantic near-duplicates across both corpora; duplicate-rendering checks cannot prove independence. Missing aliases at both levels differ from top-level-only aliases in a named environment.
3. Inspect `src/comparison-protocol.ts`, `src/comparison-providers.ts`, and `src/model-comparison.ts`. Prompts/ontology, dataset hash, JSON schema, bounds, batch size, and gates freeze before evaluation. The CLI persists a manifest before its first call; every model's preparation precedes fresh inference. Payloads contain parsed-fact evidence and neutral `case_0`/indexes, never scenario IDs, labels, dispositions, or expected evidence.
4. Trace the distinct strategies: Gemma uses existing strict tuning-only calibration and cannot evaluate with an explanatory partial policy. Clef uses typed choices/probabilities; Llama uses strict indexed JSON. Direct models receive no labeled training examples and fit no confidence threshold. Their failed tuning gate still permits explicitly research-only scoring, but always blocks eligibility. Review unique/count/index restoration, all probability keys, finite values/sum/maximal choice, exact-tie abstention, malformed-output failures, and unknown usage.
5. Inspect `src/workers-ai-rest.ts` and `src/workers-ai-json.ts`. Only the fixed three models and Cloudflare REST host are allowed. Each call has a 60-second timeout and no automatic retries; credentials/provider bodies must not enter artifacts or errors. Inputs are bounded at 8,192 bytes each; the entire direct-model request is capped at 12,000 bytes. No silent state truncation is permitted. JSON strings and Cloudflare JSON-mode objects share a 4,096-byte output bound and then undergo the caller's strict schema validation.
6. Review `evaluations/classifier-comparison-v1.json` and its separate `-llama.json` completion. Dataset/protocol hashes must match both files and current source. The initial Llama attempt failed during tuning and has **no** accuracy result; the completion reused identical prompts/data and records `json_object` responses. Gemma/Clef initial results were not rerun or replaced. No artifact from the older embedding evaluation should be overwritten.
7. Inspect individual mistakes as well as aggregate scores. Gemma: 4/18 supported correct, zero unsafe, 20 abstentions. Clef: 17/18 correct, four unsafe (including local EACCES, runtime R2, and the injection fixture), three abstentions. Llama: 17/18 correct, one wrong supported class (`cmp-12`), six abstentions. Clef/Llama also fail tuning safety. The original broad benchmark requires at least 17/18 correct, zero unsafe, and tuning safety. Demo selection does not alter those gates or claim they passed.
8. Check per-request timing and token records. Evaluation is six requests of four cases per model; Gemma preparation is three requests for 42 cases, while direct-model tuning is six requests for 21. Compare evaluation-only request latency, not mixed preparation batches or per-case latency. Unknown usage remains `null`, especially for the initial contract failure. Price estimates exclude free quotas and that unknown attempt.
9. Test the missing-credential CLI boundary without paid calls:

   ```sh
   env -u CLOUDFLARE_ACCOUNT_ID -u CLOUDFLARE_AI_TOKEN npm run models:compare
   ```

   It must exit nonzero before writing any manifest/result. For an approved billable reproduction, use the separate AI token and run `npm run models:compare`; `-- --llama-only` writes separate files rather than replacing the original comparison. A reproduction does not make already-exposed cases fresh. Any prompt/model/policy change informed by them requires another version/protocol and held-out cases.
10. Run the local UI fixtures, reload, and delete the session. Confirm deterministic behavior, same-origin/session protections, and `/api/chat` 503 remain unchanged. The shared JSON decoder's native-object case must work without permitting arbitrary tool actions. No classifier is wired into the live agent, no production flag/credentials/workflow changes occur, and Cloudflare-support routing stays unavailable.

## Credential-free review

1. Run `nvm use`, `npm ci`, and `npm run check`. Run `npm run types` and confirm `git diff -- worker-configuration.d.ts` is empty. The local-AI warning is intentional.
2. Inspect `src/corpus.ts`. There must be 21 reference, 21 tuning, and 12 unchanged evaluation cases, with all three supported classes and unsupported/ambiguous negatives. Check every label and expected disposition against its evidence and linked documentation. Missing evidence must not become a confirmed fix or a Cloudflare-support claim.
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
2. Run `npm run embeddings:generate`. Inspect `artifacts/embedding-index.json`: 21 reference vectors, 21 calibration samples including six negatives, 768 dimensions, matching model/prefix/corpus hash and `wrangler-evidence-v2`, zero unsafe tuning acceptances, and at least one accepted tuning case per class. Generation uses three bounded requests for 42 cases; provider-reported usage may be unavailable. A calibration failure writes a separate tuning diagnostic report and must not replace a prior index.
3. Run `npm run embeddings:evaluate`. Inspect every case in `artifacts/embedding-evaluation.json`, including top matches, scores, margins, abstentions, and unsafe acceptances. The classification gate requires at least 90% supported accuracy and zero incorrect/unsupported acceptances, which is stricter than the planned 95% accepted-precision minimum. With only nine supported cases, all nine must be correctly accepted to reach 90%; these are small-synthetic-corpus results, not production generalization.
4. Keep the index/policy frozen while evaluating. Do not tune thresholds against held-out failures. If a result informs dataset/model changes, retire that evaluation set from held-out status, add fresh scenarios, regenerate, and document the change.
5. Treat a passing report as a classification-only gate. It does not validate escalation dispositions, the Llama loop, abuse controls, observability, or live readiness. Keep artifacts ignored; attach only reviewed, sanitized metrics to the PR.

## Bounded agent-loop review

1. Compare `feat/bounded-agent-loop` against merged `main`. Run `nvm use`, `npm ci`, and `npm run check`. To focus on the new behavior, run `npm test -- tests/agent.test.ts tests/agent-session.test.ts tests/worker.test.ts`. These tests use scripted responses, not genuine model-quality evidence.
2. Inspect `src/agent-schema.ts`, `src/agent-tools.ts`, and `src/conversation.ts`. Only configuration inspection, binding comparison, reported-permission inspection, and class-specific curated guidance are allowed. Requests have no URL, command execution, credential, or ticket argument. Native provider tool calls and free-form generated diagnoses are not executed; the adapter requests schema-constrained JSON and the runtime validates it again.
3. Trace `src/agent.ts`: configuration inspection must precede other tools; repeated or mismatched guidance requests fail. Finishing requires the relevant checks and a server-supported disposition. Unsupported/mixed/incomplete evidence must not become a confirmed fix or Cloudflare fault. `ask` uses server-generated questions, not model-authored credential requests. Verify the missing-Wrangler-version and updated-structured-evidence cases.
4. Check model bounds and failure paths: at most five tool steps/six decisions, 512 output tokens, 15-second per-call timeout, finite nonnegative usage or `null`, and a conservative 12,000-byte serialized-context cap. Inspect the tests proving malformed/unauthorized output, stalled providers, recognizable-secret redaction, and oversized **history** fail explicitly. The byte bound does not complete the exact token-accounting release gate.
5. Review context and memory: earlier inputs/reports/follow-ups remain chronological, and revisions are rechecked rather than trusting older conclusions. Follow-up text is user-reported context; update the structured evidence fields to supply new facts. Model-selected tools and provenance are persisted. An escalation summary must distinguish account-admin help and unverified attempted fixes; possible Cloudflare-support routing stays unavailable.
6. Inspect `TriageSession.chat`: provider calls must occur outside `blockConcurrencyWhile`; short storage sections reserve and finalize attempts. Completed retries return the original turn, concurrent identical work shares one attempt, conflicting/new work is rejected while busy, and persisted pending receipts fail closed after interruption. Failed attempts consume the session limit and are not automatically replayed. Check the reset-during-inference test: no late response may restore deleted state.
7. Confirm old deterministic sessions still work: `turns` remains intact, new `agentTurns` is optional, and both survive/reset/expire correctly. The shared ten-attempt cap includes deterministic turns plus reserved agent attempts. Review receipt cleanup on seven-day expiry and restart behavior; no automatic provider retry is promised after a crash.
8. Run `npm run dev` and exercise all existing fixtures, reload, and **Delete session**. The UI and health endpoint must remain explicitly deterministic. `/api/chat` must still return 503, and the internal real provider must refuse inference while the flag is disabled. Inspect sanitized model/tool/outcome logs for turn correlation, never prompt/configuration/message bodies.
9. Do **not** enable public inference for this PR. The candidate is explicitly `unavailable` because no validated real index is configured. Real EmbeddingGemma/Llama integration, genuine contract/evaluation runs, Turnstile, global budget enforcement, exact token accounting, and the live chat UI remain later release work.

## Calibration repair review

1. Compare `fix/calibration-corpus` against merged `main`; run `npm run check`. Verify only reference/tuning data expanded: the 12 held-out cases and their labels must be unchanged. Review added producer-versus-consumer, partial environment declarations, authentication scopes, and local/runtime hard negatives for semantic split leakage.
2. Inspect `embeddingInput`: redaction and input bounds precede parsing; selected environment, expected alias presence, supported aliases, and reported permission context are explicit. Raw configuration values and labels are not embedded. References, tuning, evaluation, and future queries share this renderer; old-format artifacts must reject.
3. Inspect `CalibrationError` and its CLI handling. Failure retains the original message/nonzero exit, writes a separate diagnostic artifact, and never writes an index. Diagnostics contain fixture IDs, labels, scores, matches, and dominating unsafe cases, not credentials/configuration/vectors. A best safe **partial** policy is explanatory only; all three classes still require accepted coverage with zero unsafe tuning acceptances.
4. Review `evaluations/embeddinggemma-corpus-v2.json`: raw-rendering expansion failed; parsed-fact calibration accepted 6/15 supported cases safely; frozen held-out evaluation failed with 2/9 supported correct and one unsupported acceptance. Inspect failures as well as abstentions. Do not mistake tuning coverage or calibration success for a passing release gate.
5. If reproducing the real calls, load credentials in the shell running each command, then run `npm run embeddings:generate` and `npm run embeddings:evaluate`. Never print or commit credentials. Local vectors/full reports remain ignored by Git and Biome in `artifacts/`. Older failure/evaluation files can remain after generation, so check timestamps, evidence-format version, and the evaluated index generation/policy before comparing results.
6. Do not adjust thresholds using the held-out failures or silently replace those cases. Any further model/representation work informed by them needs a fresh held-out protocol. Public chat, candidate integration, and live inference remain blocked; the committed report is a reviewed measurement summary, not a production index.
