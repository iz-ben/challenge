import { appendFile, readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { type ParseError, parse } from "jsonc-parser";
import { z } from "zod";

const revisionSchema = z.string().regex(/^[0-9a-f]{40}$/);
const healthSchema = z
  .object({
    status: z.literal("ok"),
    mode: z.enum(["deterministic-foundation", "agent-demo"]),
    inferenceEnabled: z.boolean(),
    revision: revisionSchema,
  })
  .strict()
  .refine(
    (health) =>
      health.mode ===
      (health.inferenceEnabled ? "agent-demo" : "deterministic-foundation"),
  );

export function releaseInferenceEnabled(raw: string | undefined): boolean {
  if (raw !== "true" && raw !== "false")
    throw new Error("RELEASE_INFERENCE_ENABLED must be exactly true or false.");
  return raw === "true";
}

export function releaseTarget(rawUrl: string, revision: string): URL {
  if (!revisionSchema.safeParse(revision).success)
    throw new Error("Release revision must be a full lowercase commit SHA.");
  const url = new URL(rawUrl);
  if (
    url.protocol !== "https:" ||
    !/^workers-triage\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.workers\.dev$/.test(
      url.hostname,
    ) ||
    url.port ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  )
    throw new Error(
      "DEMO_URL must be the root HTTPS workers-triage.<subdomain>.workers.dev URL.",
    );
  return new URL("/api/health", url);
}

async function boundedJson(response: Response): Promise<unknown> {
  if (!response.body) throw new Error("Release response has no JSON body.");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 16384) {
      await reader.cancel();
      throw new Error("Release response exceeds 16 KiB.");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch (error) {
    if (error instanceof SyntaxError)
      throw new Error("Release response is not valid JSON.");
    throw error;
  }
}

export async function currentRelease(
  repository: string,
  revision: string,
  token: string,
  request: typeof fetch = fetch,
): Promise<boolean> {
  if (
    !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository) ||
    !revisionSchema.safeParse(revision).success ||
    !token
  )
    throw new Error(
      "A repository, full commit SHA, and GitHub token are required.",
    );
  const response = await request(
    `https://api.github.com/repos/${repository}/git/ref/heads/main`,
    {
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
      },
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    },
  );
  if (response.status !== 200) {
    await response.body?.cancel();
    throw new Error(`Cannot verify current main: HTTP ${response.status}.`);
  }
  const parsed = z
    .object({
      ref: z.literal("refs/heads/main"),
      object: z.object({ type: z.literal("commit"), sha: revisionSchema }),
    })
    .safeParse(await boundedJson(response));
  if (!parsed.success)
    throw new Error("GitHub returned invalid main metadata.");
  return parsed.data.object.sha === revision;
}

export async function smokeRelease(
  rawUrl: string,
  revision: string,
  inferenceEnabled: boolean,
  request: typeof fetch = fetch,
  pause: () => Promise<void> = () =>
    new Promise((resolve) => setTimeout(resolve, 2000)),
): Promise<void> {
  const target = releaseTarget(rawUrl, revision);
  for (let attempt = 1; attempt <= 8; attempt++) {
    const response = await request(target, {
      headers: { accept: "application/json" },
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    let reason: string;
    if (response.status !== 200) {
      await response.body?.cancel();
      reason = `HTTP ${response.status}`;
    } else {
      const health = healthSchema.safeParse(await boundedJson(response));
      if (!health.success)
        throw new Error("Health metadata is invalid or inconsistent.");
      if (health.data.revision !== revision)
        reason = "the expected revision has not propagated";
      else if (health.data.inferenceEnabled !== inferenceEnabled)
        reason = `inference is not confirmed ${inferenceEnabled ? "enabled" : "disabled"}`;
      else return;
    }
    console.warn(`Release health attempt ${attempt}/8 failed: ${reason}.`);
    if (attempt === 8)
      throw new Error(`Release health failed after 8 attempts: ${reason}.`);
    await pause();
  }
}

async function main(): Promise<void> {
  const revision = process.env.GITHUB_SHA ?? "";
  const rawUrl = process.env.DEMO_URL ?? "";
  const target = releaseTarget(rawUrl, revision);
  const inferenceEnabled = releaseInferenceEnabled(
    process.env.RELEASE_INFERENCE_ENABLED,
  );
  const command = process.argv[2];
  if (command === "preflight") {
    if (process.env.GITHUB_REF !== "refs/heads/main")
      throw new Error("Production deployment must be dispatched from main.");
    const errors: ParseError[] = [];
    const config: unknown = parse(
      await readFile("wrangler.jsonc", "utf8"),
      errors,
    );
    if (
      errors.length ||
      !z
        .object({
          name: z.literal("workers-triage"),
          workers_dev: z.literal(true),
          vars: z.object({ INFERENCE_ENABLED: z.literal("false") }),
        })
        .safeParse(config).success
    )
      throw new Error(
        "Release configuration must target workers-triage with inference disabled.",
      );
    const current = await currentRelease(
      process.env.GITHUB_REPOSITORY ?? "",
      revision,
      process.env.GITHUB_TOKEN ?? "",
    );
    const output = process.env.GITHUB_OUTPUT;
    const summary = process.env.GITHUB_STEP_SUMMARY;
    if (!output || !summary)
      throw new Error("GitHub output files are required.");
    await appendFile(
      summary,
      `\n**Requested production inference:** \`${inferenceEnabled}\`. ${inferenceEnabled ? "Anonymous Turnstile-verified visitors can make billable requests within the existing demo caps. Health verification alone does not establish model readiness." : "Deterministic preview only; new inference requests are disabled."}\n`,
    );
    await appendFile(output, `current=${current}\n`);
    if (!current) {
      console.warn("Skipping superseded commit; no deployment was attempted.");
      await appendFile(
        summary,
        `\n**Skipped superseded release** \`${revision}\`. Main changed while this run was checking or waiting for approval. Dispatch the current main explicitly; no deployment was attempted.\n`,
      );
    }
  } else if (command === "smoke") {
    const summary = process.env.GITHUB_STEP_SUMMARY;
    if (!summary) throw new Error("GitHub summary file is required.");
    await smokeRelease(rawUrl, revision, inferenceEnabled);
    await appendFile(
      summary,
      `\n**Deployed and health-verified (inference ${inferenceEnabled ? "enabled; billable public demo" : "disabled"})**\n\nURL: ${target.origin}\n\nRevision/version tag: \`${revision}\`\n\nInference enabled: \`${inferenceEnabled}\`\n\nChecked: ${new Date().toISOString()}\n\nThe Worker version ID is in the Wrangler deploy step logs. The same source SHA can have enabled and disabled versions; record the mode and version UUID together. This GET-only receipt does not verify AI responses, Turnstile, Durable Object persistence, or browser flows.\n`,
    );
  } else {
    throw new Error("Use release.ts preflight or smoke.");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main();
