import { z } from "zod";
import { agentSubmissionSchema } from "./agent-schema";
import { demoScenarios } from "./demo-scenarios";
import { InputError } from "./errors";
import { fixtures } from "./fixtures";
import { sanitizeDiagnosticInput } from "./privacy";
import { inputSchema } from "./schema";

export { DemoControls } from "./demo-controls";
export { TriageSession } from "./session";

const cookieName = "__Host-triage";
const sessionPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const submissionSchema = z
  .object({
    id: z.uuid(),
    input: inputSchema,
  })
  .strict();
const verificationSubmissionSchema = z
  .object({ token: z.string().min(1).max(2048) })
  .strict();
type RuntimeEnv = Omit<Env, "INFERENCE_ENABLED" | "AI"> & {
  INFERENCE_ENABLED: string;
  AI?: Pick<Ai, "run">;
};

function inferenceAvailable(env: RuntimeEnv): boolean {
  return env.INFERENCE_ENABLED === "true" && Boolean(env.AI);
}

function sessionId(request: Request): string | undefined {
  const cookie = request.headers
    .get("cookie")
    ?.split(";")
    .map((value) => value.trim())
    .find((value) => value.startsWith(`${cookieName}=`));
  const value = cookie?.slice(cookieName.length + 1);
  return value && sessionPattern.test(value) ? value : undefined;
}

function json(
  data: unknown,
  status = 200,
  extraHeaders: HeadersInit = {},
): Response {
  const headers = new Headers(extraHeaders);
  headers.set("cache-control", "no-store");
  return Response.json(data, { status, headers });
}

async function readBody(request: Request): Promise<unknown> {
  if (!request.body) throw new InputError("A JSON request body is required.");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 40000) {
      await reader.cancel();
      throw new InputError("The request body exceeds 40,000 bytes.");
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
      throw new InputError("The request body must be valid JSON.");
    throw error;
  }
}

async function route(
  request: Request,
  env: RuntimeEnv,
  requestId: string,
): Promise<Response> {
  const url = new URL(request.url);
  if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
  if (url.pathname === "/api/health" && request.method === "GET") {
    return json({
      status: "ok",
      mode: inferenceAvailable(env) ? "agent-demo" : "deterministic-foundation",
      inferenceEnabled: inferenceAvailable(env),
      revision: env.REVISION,
    });
  }
  if (url.pathname === "/api/fixtures" && request.method === "GET") {
    const mode = url.searchParams.get("mode") ?? "deterministic";
    if (mode !== "agent" && mode !== "deterministic")
      throw new InputError("Choose deterministic or agent fixtures.");
    return json(
      (mode === "agent"
        ? demoScenarios
        : fixtures.filter((fixture) => fixture.split === "reference")
      ).map(({ id, title, input }) => ({ id, title, input })),
    );
  }
  if (!["GET", "POST", "DELETE"].includes(request.method)) {
    return json({ error: "Method not allowed." }, 405);
  }
  if (request.method !== "GET") {
    if (request.headers.get("origin") !== url.origin)
      return json({ error: "A same-origin request is required." }, 403);
    if (
      request.method === "POST" &&
      request.headers.get("content-type")?.split(";")[0]?.trim() !==
        "application/json"
    ) {
      return json({ error: "Use application/json." }, 415);
    }
  }
  if (url.pathname === "/api/session" && request.method === "POST") {
    const id = crypto.randomUUID();
    return json({ created: true }, 201, {
      "set-cookie": `${cookieName}=${id}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=604800`,
    });
  }
  const id = sessionId(request);
  if (!id) return json({ error: "Create a session first." }, 401);
  const session = env.TRIAGE.getByName(`session:${id}`);
  if (url.pathname === "/api/session/challenge" && request.method === "GET") {
    const configuration = await env.DEMO_CONTROLS.getByName(
      "global-demo-controls",
    ).publicConfiguration();
    if ("error" in configuration)
      return json({ error: configuration.error }, configuration.status);
    if (configuration.value.hostname !== url.hostname)
      return json({ error: "Use the configured demo hostname." }, 403);
    return json({
      ...configuration.value,
      ...(await session.challenge()),
    });
  }
  if (url.pathname === "/api/session/verify" && request.method === "POST") {
    const body = verificationSubmissionSchema.safeParse(
      await readBody(request),
    );
    if (!body.success)
      throw new InputError(
        "Supply only a Turnstile token of at most 2,048 characters.",
      );
    const result = await session.verifyInference(body.data.token, url.hostname);
    if ("error" in result) {
      console.warn({
        event: "session_verification_rejected",
        requestId,
        revision: env.REVISION,
        status: result.status,
      });
      return json(
        { error: result.error },
        result.status,
        result.retryAfterSeconds
          ? { "retry-after": String(result.retryAfterSeconds) }
          : {},
      );
    }
    console.log({
      event: "session_verification_completed",
      requestId,
      revision: env.REVISION,
    });
    return json(result.value);
  }
  if (url.pathname === "/api/session" && request.method === "GET")
    return json(await session.snapshot());
  if (url.pathname === "/api/session" && request.method === "DELETE") {
    await session.reset();
    return json({ deleted: true }, 200, {
      "set-cookie": `${cookieName}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`,
    });
  }
  if (url.pathname === "/api/chat" && request.method === "POST") {
    if (!inferenceAvailable(env))
      return json(
        {
          error:
            "Live inference is disabled. Use the explicitly labeled deterministic preview.",
        },
        503,
      );
    const body = agentSubmissionSchema.safeParse(await readBody(request));
    if (!body.success)
      throw new InputError(
        "Supply a request UUID, valid diagnostic fields, and a follow-up of at most 2,000 characters.",
      );
    if (new TextEncoder().encode(JSON.stringify(body.data)).byteLength > 32768)
      throw new InputError(
        "Submitted agent evidence and follow-up exceed 32 KiB.",
      );
    const result = await session.chat(
      body.data.input,
      body.data.id,
      body.data.message,
    );
    if ("error" in result) {
      console.warn({
        event: "chat_rejected",
        requestId,
        turnId: body.data.id,
        revision: env.REVISION,
        status: result.status ?? 400,
      });
      return json(
        { error: result.error },
        result.status ?? 400,
        result.retryAfterSeconds
          ? { "retry-after": String(result.retryAfterSeconds) }
          : {},
      );
    }
    console.log({
      event: "chat_completed",
      requestId,
      turnId: result.turn.id,
      revision: env.REVISION,
      issueClass: result.turn.report.issueClass,
      disposition: result.turn.report.disposition,
    });
    return json(result.turn);
  }
  if (url.pathname === "/api/diagnose" && request.method === "POST") {
    const body = submissionSchema.safeParse(await readBody(request));
    if (!body.success)
      throw new InputError(
        "Supply a request UUID and valid diagnostic fields: error, configuration, format, and optional deployment context.",
      );
    const serialized = JSON.stringify(body.data.input);
    if (new TextEncoder().encode(serialized).byteLength > 32768)
      throw new InputError("Submitted diagnostic evidence exceeds 32 KiB.");
    const clean = sanitizeDiagnosticInput(body.data.input);
    const result = await session.submit(clean, body.data.id);
    if ("error" in result) {
      console.warn({
        event: "diagnostic_rejected",
        requestId,
        revision: env.REVISION,
      });
      throw new InputError(result.error);
    }
    const turn = result.turn;
    console.log({
      event: "diagnostic_completed",
      requestId,
      turnId: turn.id,
      revision: env.REVISION,
      issueClass: turn.report.issueClass,
      disposition: turn.report.disposition,
    });
    return json(turn);
  }
  return json({ error: "API endpoint not found." }, 404);
}

export default {
  async fetch(request: Request, env: RuntimeEnv): Promise<Response> {
    const requestId = crypto.randomUUID();
    const startedAt = Date.now();
    let response: Response;
    try {
      response = await route(request, env, requestId);
    } catch (error) {
      if (
        error instanceof InputError ||
        (error instanceof Error && error.name === "InputError")
      ) {
        response = json({ error: error.message }, 400);
      } else {
        console.error({
          event: "request_failed",
          requestId,
          revision: env.REVISION,
          errorType: error instanceof Error ? error.name : "unknown",
        });
        response = json(
          {
            error: "The diagnostic request failed. Retry or reset the session.",
            requestId,
          },
          500,
        );
      }
    }
    const result = new Response(response.body, response);
    result.headers.set("x-request-id", requestId);
    result.headers.set("x-content-type-options", "nosniff");
    result.headers.set("referrer-policy", "no-referrer");
    result.headers.set(
      "content-security-policy",
      "default-src 'self'; script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; style-src 'self'; connect-src 'self' https://challenges.cloudflare.com; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    );
    console.log({
      event: "request_completed",
      requestId,
      revision: env.REVISION,
      status: result.status,
      durationMs: Date.now() - startedAt,
    });
    return result;
  },
} satisfies ExportedHandler<Env>;
