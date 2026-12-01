# Manual production releases

The disabled-inference **CLI bootstrap and protected GitHub release succeeded**. Required-reviewer approval and an explicit main-only environment policy were independently verified, and the approval gate was observed. The user-designated per-Worker Editor credential successfully deployed after a secret correction; its actual scope/expiry was not inspected. The user subsequently confirmed bootstrap revocation/removal from local configuration. The workflow forces inference disabled; genuine widget/model checks and release browser/observability gates remain separate work.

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

The source fix sets `script.async = false` before insertion; no `defer` attribute is set. The browser mock now rejects the same incompatible loading pattern. No new UI/page or server bypass is added. Merge/deploy the fix through the usual protected workflow, then repeat the [manual check](MANUAL_REVIEW.md#one-off-real-widget-check). Genuine verification/grant restoration/reset remain unconfirmed; preserve the failed attempt alongside any later success.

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

Merge the reviewed PR, then use **Actions > Deploy production > Run workflow > Branch: main**. There is no push, PR, schedule, arbitrary-SHA input, or automatic release trigger.

The credential-free job checks out the selected immutable commit and runs `npm ci`, Chromium installation, all checks/build, and generated-binding verification. Failed checks and non-main dispatches prevent deployment. The production job waits for environment approval and shares the fixed `workers-triage-production` concurrency group; it never automatically cancels an active release. GitHub may replace a pending run with a newer pending run; do not assume queue order.

After dependency installation and approval, preflight validates the fixed URL/configuration and fetches `main` from GitHub with a read-only token. If main no longer equals the dispatched SHA, the job records **Skipped superseded release** and does not deploy. Explicitly dispatch the new main after review. API/metadata errors fail closed. There is an unavoidable small race if main changes after that check; the shared lock prevents a newer workflow release from deploying concurrently and then being overwritten by an older one. Do not deploy from another workflow/dashboard/CLI concurrently.

Wrangler is lockfile-pinned. Deployment tags the version with the full commit SHA and sets runtime `REVISION` to that SHA, overriding `INFERENCE_ENABLED:false` even if someone changes its dashboard value. The preflight also refuses a source configuration with inference enabled. This intentionally disabled-only release path must be reviewed/changed in a later enablement milestone, not bypassed with a workflow input.

The final step makes only credential-free `GET /api/health` requests over HTTPS, refuses redirects, bounds time/body/retries, and checks exact revision, `status: ok`, deterministic mode, and `inferenceEnabled: false`. Stale revisions and HTTP failures get up to eight propagation attempts; invalid metadata, enabled inference, malformed bodies, and transport failures fail visibly. The Actions summary records URL, revision/version tag, and UTC check time. Preserve the Wrangler version ID in deploy logs alongside that receipt.

This cheap health check does **not** prove assets, model access, Turnstile, persistence/migrations, isolation, or browser behavior. Complete controlled genuine checks from the [plan](plan.md) before calling the demo live or enabling anonymous inference.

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

Inference is already disabled in this release path. If a later approved release enables it, the emergency action must make the effective flag false and verify health; a dashboard edit can be overwritten by the next source deployment. A known-good disabled version or reviewed false-flag forward fix is preferable to an unverified dashboard-only change. Cancellation/reset cannot guarantee that already-started model billing stops.

References: [GitHub deployment controls](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/control-deployments), [Wrangler commands](https://developers.cloudflare.com/workers/wrangler/commands/workers/), [Cloudflare rollback limits](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/), [least-privilege plan](plan.md#4-least-privilege-credentials-and-account-changes).
