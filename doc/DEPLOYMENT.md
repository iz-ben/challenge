# Manual production releases

The disabled-inference **CLI bootstrap and protected GitHub releases succeeded**. Required-reviewer approval and an explicit main-only environment policy were independently verified, and the approval gate was observed. The user-designated per-Worker Editor credential successfully deployed after a secret correction; its actual scope/expiry was not inspected. The user subsequently confirmed bootstrap revocation/removal from local configuration. Real Turnstile verification is now user-reported working. The workflow defaults to disabled inference; an explicit manual opt-in is prepared for controlled deployed-model verification, not yet exercised.

## Turnstile verification acceptance (2026-12-01)

The loader fix deployed at `d8ca8f3d3d21da2d46dcc2bf490429b1044f673c`. Live Chromium diagnostics confirmed async/defer false and widget rendering without the earlier `ready()` error. Provider-frame CSP warnings did not establish the application's verification outcome, and the diagnostic deliberately blocked verification POSTs.

The user then identified `/api/session/verify` returning **Turnstile verification is unavailable.** At the pinned `2026-11-30` compatibility date, `redirect: "error"` rejects before sending a Workers fetch unless an additional compatibility flag is enabled. A native Workers request-construction regression reproduced the exact caught `TypeError`/503. PR #15 changes Siteverify to supported `redirect: "manual"`; the existing non-2xx guard still rejects redirects without forwarding the secret/token. No CSP, metadata guard, replay protection, budget, or inference default was relaxed.

| Field | Observed value |
| --- | --- |
| Deployed source | `7454df443a4619ae966404f998554b17c3095447` (PR #15) |
| Independent HTTPS health check | 2026-12-01: exact current-main revision, `status: ok`, deterministic mode, `inferenceEnabled: false` |
| Manual widget result | User reported: `looks good .amual testing ok` after the fresh-challenge retest instructions |
| Evidence limits | User-reported verification success; individual grant/reload/reset summaries were not supplied |
| Release metadata | Workflow run and Worker version UUID not independently retrieved for this release |

This clears the reported verification blocker on the basis of the user's normal-browser acceptance. It is not deployed-model evidence or an independent dashboard audit. No model calls were made by the health check. Cloudflare's [testing guidance](https://developers.cloudflare.com/turnstile/troubleshooting/testing/) says Playwright is bot-detected; headless noncompletion must not substitute for the human result.

## Real Turnstile configuration release (2026-11-30)

Production `wrangler.jsonc` now sets public sitekey `0x4AAAAAAGZ7n5dRtuaL-dHj` and exact hostname `workers-triage.leobenkim.workers.dev`. These values are public, not credentials. The local environment intentionally retains empty widget configuration and no AI binding. `INFERENCE_ENABLED` remains false in both environments.

| Field | Observed value |
| --- | --- |
| Manual workflow | [Deploy production run 46470574311](https://github.com/iz-ben/challenge/actions/runs/46470574311), attempt 1, success |
| Deployed source commit/version tag | `f39b8963fe9534a56fc1a6b3ff3194cbad663b1a` |
| Deploy job | `142031483467`: current-main preflight, deploy, and health/receipt steps succeeded |
| Independent HTTPS health/metadata checked | `2026-11-30T17:18:18.071Z` |
| Worker version UUID | Not independently retrieved; consult the authenticated deploy job logs, not the source SHA |

The user confirmed the private `TURNSTILE_SECRET_KEY` was stored directly as a Worker secret. Its value was not requested, read, logged, or committed. The Managed widget's dashboard hostname allowlist, key/secret match, and actual Siteverify success have not been independently checked.

The user merged the configuration and ran the protected main workflow. Public run/job metadata confirmed successful checks, preflight, deployment, and smoke. Independent HTTPS health matched the exact source SHA above with deterministic mode and inference false. Public log download returned HTTP 403, so no new Worker version UUID is claimed.

A genuine disposable-session check returned 401 without a cookie, created a secure HttpOnly cookie with 201, and received 200 from `/api/session/challenge`. The response matched the configured public sitekey/hostname, action `triage-session`, and a UUID nonce; `verifiedUntil` was null. `/api/chat` still returned 503. The session was reset with a successful DELETE. No cookie/nonce value was logged.

These requests made no AI or Siteverify calls. A 200 challenge proves the configuration/secret-presence guard passed, not that the private secret matches the sitekey or that a user completed verification. Follow the [release review](MANUAL_REVIEW.md#turnstile-metadata-release-review). This documentation-only follow-up is not deployed.

The standard UI intentionally keeps agent mode disabled while inference is false, so this configuration milestone cannot itself prove the real widget/browser flow. Do not enable public inference just to render a widget. Controlled real-widget verification, separately approved deployed-model checks, and browser/observability release gates remain pending.

The user subsequently selected a one-off private-browser check using the existing widget code, with only a temporary local selector override and a form-submit blocker. Its first attempt failed with Turnstile's instruction to remove async/defer before using `turnstile.ready()`. This is a loader failure, not evidence that the sitekey/secret pair is wrong.

The loader fix sets `script.async = false` before insertion; no `defer` attribute is set. The browser mock rejects the same incompatible loading pattern. No new UI/page or server bypass was added. The later deployed loader/backend fixes and user acceptance are recorded above; preserve these earlier failures alongside that result.

## Protected release receipt (2026-11-30)

| Field | Observed value |
| --- | --- |
| Public deterministic preview | https://workers-triage.leobenkim.workers.dev |
| Deployed source commit/version tag | `e2f370469cd7cd7963ed117b5ba963719c3e1180` |
| Worker version UUID | `c190b8cc-508c-4b92-9dd1-c1450cb717e8` |
| Manual workflow | [Deploy production run 46464927726](https://github.com/iz-ben/challenge/actions/runs/46464927726), attempt 2, success |
| Protection evidence | Required reviewers configured; exactly one selected deployment rule: branch `main`; run paused for approval before production |
| Deploy job | `142016827647`: current-main preflight, deploy, and health/receipt steps succeeded |
| Deployment completed | `2026-11-30T16:51:38Z` |
| Independent HTTPS health checked | `2026-11-30T16:52:06.260Z`: exact revision, `status: ok`, deterministic mode, `inferenceEnabled: false` |

Attempt 1 passed checks and current-main preflight, then failed before upload at the Worker service API with authentication code `10000`; Wrangler's account diagnostic also returned invalid-token code `9109`. The bootstrap revision remained healthy with inference disabled. The user corrected/re-saved the production credential and approved the retry. Attempt 2 completed checks, deployment, and no-AI health verification successfully. The exact secret-entry issue was not inspected; no permission broadening was requested, and credential values were never included in the repository.

The GitHub CLI remained unauthenticated: the user dispatched/approved the workflow in GitHub; public run/job metadata, masked logs, environment policies, and independent health were used for verification. This proves an approved production update using the configured credential, not independently audited least-privilege scope. Bootstrap revocation was pending at release time; the user confirmed it in the later widget setup. Main required-CI branch protection and the absence of competing Workers Builds were not independently inspected.

No model or Siteverify call was made by the release/smoke path. The earlier deterministic persistence/reset evidence is in the bootstrap receipt below. Non-main rejection, stale-run skipping, simultaneous release serialization, code rollback, real Turnstile, deployed AI, enabled browser flows, and observability notifications have not been deliberately exercised against production. The full CI/CD and AI release gates must not be presented as complete. This later documentation commit is not the deployed application revision.

## Bootstrap receipt (2026-11-30)

| Field | Observed value |
| --- | --- |
| Public deterministic preview | https://workers-triage.leobenkim.workers.dev |
| Deployed source commit/version tag | `cf033c6e14bc8092ffdcb211b8c2806a64311db3` |
| Worker version UUID | `34eee639-640a-4a43-a6ce-98ba1ef9d56f` |
| Source CI | [Successful main run](https://github.com/iz-ben/challenge/actions/runs/46457522145) |
| Deployment path | Approved local CLI bootstrap, not GitHub Actions |
| Health checked | `2026-11-30T16:21:02.517Z`: exact revision, `status: ok`, deterministic mode, `inferenceEnabled: false` |
| HTTPS/API checks completed | `2026-11-30T16:21:43.348Z` |

Wrangler reported `TRIAGE`, `DEMO_CONTROLS`, `AI`, and `ASSETS` bindings. Genuine HTTPS checks verified the preview page/CSP, missing-cookie 401, secure cookie creation, known synthetic fixture exposure, disabled chat 503, unconfigured Turnstile challenge 503, cross-origin rejection 403, malformed evidence rejection 400, and the staging fixture's deterministic `environment_config_mismatch` / `developer_action` result. A separate snapshot request restored the stored turn; delete followed by another snapshot returned empty history. The smoke session was reset.

These were live HTTP checks, not browser automation. No embedding, Llama, Siteverify, or REST evaluation request was made. At bootstrap time, the protected GitHub release had not yet run; its later outcome is recorded above. The AI binding's functionality, real widget, browser flows, expiry/concurrency/abuse behavior, observability notifications, and actual token scope/expiry remain unverified. An `AI` binding appearing in deployment output is not proof of model access.

This historical receipt describes the bootstrap source revision, not the current protected release above. Never copy the bootstrap credential into GitHub or enable inference merely to make a release pass.

## One-time setup

Configure these controls **before the first dispatch**; declaring `environment: production` in YAML does not create its protection rules.

| Location | Required configuration |
| --- | --- |
| GitHub Actions | Enable Actions. Protect `main` with required CI. Review changes to release scripts/workflows as privileged code. |
| GitHub environment `production` | Allow only `main`. Require reviewer approval and disable administrator bypass where available. If the repository/plan cannot enforce these controls, do not add the deployment token or release until an equivalent protected path is agreed. |
| Environment secret `CLOUDFLARE_ACCOUNT_ID` | Selected demo account ID; supplied explicitly to avoid account discovery. |
| Environment secret `CLOUDFLARE_API_TOKEN` | Existing-Worker **Editor**, scoped only to `workers-triage`, with short expiry. Not a REST AI token, bootstrap Admin token, or Turnstile secret. |
| Environment variable `DEMO_URL` | Exact root URL `https://workers-triage.<account-subdomain>.workers.dev`, with no path, query, credentials, or port. Obtain the account's Workers subdomain from the dashboard. Custom domains are outside this release workflow. |
| Cloudflare | Enable Workers/Workers AI on the selected account. Disable Workers Builds or any other automatic Git deployment for this Worker. Verify billing/plan expectations before creating resources. |

Never put credentials into repository variables, commands, source, chat, logs, or PRs. In Actions, account/token secrets are passed only to the deploy step, after checks, environment approval, and a fresh-main check. Other steps receive no Cloudflare credentials. `npm ci` and scripts still execute trusted reviewed code; scoped tokens are not a sandbox against malicious main-branch code.

## First creation and credential transition

Per-Worker tokens cannot target a nonexistent Worker. Bootstrap separately from normal CI using short-lived Workers **product-level Admin** access limited to the selected demo account, or have the account owner create it. Never store bootstrap Admin in the normal deployment environment.

1. Use a reviewed `main` checkout with credential-free checks passing. Load bootstrap `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` securely into the local environment without printing them or placing values in shell arguments/history.
2. Keep `INFERENCE_ENABLED` false and use the exact revision:

   ```sh
   REVISION="$(git rev-parse HEAD)"
   npm run deploy -- --var "REVISION:$REVISION" "INFERENCE_ENABLED:false" \
     --tag "$REVISION" --message "Reviewed disabled-inference bootstrap"
   ```

3. This creates/updates `workers-triage`, assets, the AI binding, and the `v1`/`v2` SQLite Durable Object classes. Confirm the real `workers.dev` URL and health metadata in the dashboard. A successful dry run is not proof of account permissions or binding functionality.
4. Create the individual-Worker Editor token, add it to the protected GitHub environment, and verify a normal manual update succeeds with it. Investigate denied ancillary operations rather than silently granting legacy Workers Scripts/account/zone access. Revoke bootstrap access after the scoped update is proven.

Turnstile configuration is not required for this disabled-inference release. Later, create a Managed widget restricted to the exact hostname, set the public sitekey/hostname in Wrangler, and supply `TURNSTILE_SECRET_KEY` interactively/dashboard-side. Ordinary deploys retain secrets but replace ordinary variables from source/CLI; do not rely on a dashboard-only inference flag. No widget or AI smoke runs in ordinary CI.

## Normal release

Merge the reviewed PR, then use **Actions > Deploy production > Run workflow > Branch: main**. Leave **Enable anonymous Turnstile-protected AI** unchecked for the default deterministic preview or to disable inference. Checking it explicitly requests a billable, anonymous Turnstile-gated agent release. The run and deployment-job names show the requested mode before production approval. There is no push, PR, schedule, arbitrary-SHA input, or automatic release trigger.

The credential-free job checks out the selected immutable commit and runs `npm ci`, Chromium installation, all checks/build, and generated-binding verification. Failed checks and non-main dispatches prevent deployment. The production job waits for environment approval and shares the fixed `workers-triage-production` concurrency group; it never automatically cancels an active release. GitHub may replace a pending run with a newer pending run; do not assume queue order.

After dependency installation and approval, preflight validates the fixed URL/configuration and fetches `main` from GitHub with a read-only token. If main no longer equals the dispatched SHA, the job records **Skipped superseded release** and does not deploy. Explicitly dispatch the new main after review. API/metadata errors fail closed. There is an unavoidable small race if main changes after that check; the shared lock prevents a newer workflow release from deploying concurrently and then being overwritten by an older one. Do not deploy from another workflow/dashboard/CLI concurrently.

Wrangler is lockfile-pinned. Deployment tags the version with the full commit SHA, sets runtime `REVISION` to that SHA, and explicitly overrides `INFERENCE_ENABLED` with the selected boolean. `RELEASE_INFERENCE_ENABLED` must be exactly `true` or `false`; missing/malformed selections fail preflight. The source configuration must still contain `INFERENCE_ENABLED: "false"`: live enablement is per-dispatch, never a persistent default or a dashboard-only setting.

The final step makes only credential-free `GET /api/health` requests over HTTPS, refuses redirects, bounds time/body/retries, and checks the exact revision plus the requested inference flag and its matching mode (`agent-demo` or `deterministic-foundation`). Stale revisions, old modes, and HTTP failures get up to eight propagation attempts; invalid/inconsistent metadata, malformed bodies, and transport failures fail visibly. Mode propagation also matters when enabling/disabling the same source SHA. The Actions summary records URL, revision/version tag, requested mode, and UTC check time. Preserve the Wrangler version UUID and mode together: source SHA alone cannot distinguish enabled and disabled deployments of the same code.

This cheap health check does **not** prove assets, model access, Turnstile, persistence/migrations, isolation, or browser behavior. A live opt-in exposes the existing agent to any verified visitor within the existing daily caps; it is not private or time-limited automatically. Approval must account for that exposure and potential spend. No deployment or model call was authorized as part of implementing this opt-in.

## Controlled first deployed-model check

After review/merge, the account owner may explicitly dispatch and approve a live opt-in. Confirm Workers AI account readiness and usage visibility first; do not approve a plan upgrade or paid overage implicitly. Keep other release dispatches paused during the check.

1. Select the live checkbox on `main`, approve the clearly labeled production job, and confirm the exact revision with `inferenceEnabled: true` and `mode: "agent-demo"`. A failed smoke is not a successful model check or an automatic rollback.
2. In a normal private browser, open `/` for the conversation interface or `/workbench/` for the original evidence interface. Select **Gemma + Llama agent** if not already selected, complete Turnstile, and load only **Staging binding not inherited** (`environment-reference`). No DevTools mode override is needed after a live release. Use only the bundled synthetic evidence, then select **Send message** on `/` or **Run agent** on `/workbench/` once. One integrated turn permits at most one Gemma query plus six Llama decisions; existing global reservations still apply.
3. Expect an integrated candidate and real read-only tool trace ending in class `environment_config_mismatch`, disposition `developer_action`. Capture a safe summary of deployed revision, class/disposition, tool names, request count, reported usage, and outcome; keep tokens/cookies/nonces/provider bodies out of the report. An error is a failed check, not permission to fall back, retune, switch models, or automatically retry.
4. Reload and confirm the completed turn remains without another inference request. Navigation between the conversation and workbench must show the same session, not a second conversation. Open a separate private session and confirm isolation; delete test sessions afterward (**New conversation** on `/`, **Delete session** on `/workbench/`). Check sanitized request/turn/model/tool events and Workers AI usage in the dashboard. These are new deployed checks, not inferred from earlier REST success.
5. Dispatch/approve the same main with the live checkbox **unchecked**, then confirm the exact revision, deterministic mode, and `inferenceEnabled: false`. Reload and confirm agent mode is disabled. Record both mode/version receipts, the genuine test outcome (including failures), and any lifecycle checks not completed.

This first known scenario does not complete the other supported/unsupported/follow-up, failure, observability, or alerting release gates. Stop if caps are exhausted; failed/cancelled requests are not refunded and resetting a session must not reset the global ledger.

## Failure, rollback, and kill switch

A failed job does not mean production was unchanged. Inspect the deploy logs first: Wrangler may have published successfully before the health step failed. Never blindly replay a release, auto-roll back, delete state, regenerate migrations, or enable inference to make health pass.

Record the last known-good **Worker version UUID**, its source commit/tag, and current bindings before each release. For an approved incident response, stop/hold other release dispatches and wait for any active deployment to finish before manual changes. Inspect Cloudflare deployment/usage/log metadata without pasting secrets or customer evidence.

For code rollback only, inspect available versions and select an explicit compatible UUID:

```sh
npx wrangler deployments list --env=''
npx wrangler versions list --env=''
npx wrangler rollback <KNOWN_GOOD_VERSION_UUID> --env='' \
  --message "Approved rollback after failed release"
```

These are real, credentialed production commands, **not** part of local review. Use the same scoped Editor access securely; the rollback command asks for confirmation. Do not substitute a Git commit SHA for the version UUID. After rollback, verify health against the **old version's commit** and disabled flag, refresh browser assets, and record the rollback/version in the incident notes. The failed run's expected-SHA smoke is supposed to fail against an older version.

Rollback changes deployed code/version configuration, **not stored Durable Object data or connected resources**. Cloudflare may prohibit rollback across Durable Object class lifecycle migrations; this project has `v1` session and `v2` controls classes. Even when allowed, older code must understand current session/receipt/budget schemas and assets. Do not assume a rollback reverses a migration or daily reservations. If compatibility is uncertain or rollback is prohibited, use a reviewed forward fix retaining both classes/state; do not delete namespaces or the global budget actor.

To disable inference through the normal protected path, dispatch current `main` with the live checkbox **unchecked**, approve it, and verify exact-revision health with inference false. This requires checks/approval/deployment and is not instantaneous. For an approved urgent response, a known-good compatible **disabled** Worker version or reviewed false-flag forward fix remains available; record its mode as well as UUID. A dashboard-only edit can be overwritten by the next release. Hold other pending live dispatches so they cannot re-enable inference afterward. Cancellation/reset/disablement cannot guarantee that already-started model billing stops.

References: [GitHub deployment controls](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/control-deployments), [Wrangler commands](https://developers.cloudflare.com/workers/wrangler/commands/workers/), [Cloudflare rollback limits](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/), [least-privilege plan](plan.md#4-least-privilege-credentials-and-account-changes).
