import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import {
  indexedCandidateProvider,
  loadDemoIndex,
} from "../src/agent-candidate";
import { turnstileAction } from "../src/demo-controls";
import { demoScenarios } from "../src/demo-scenarios";
import { fixtures } from "../src/fixtures";
import worker from "../src/index";
import type { SessionState, SessionTurn } from "../src/schema";

const origin = "https://triage.example";

async function request(
  path: string,
  method = "GET",
  body?: unknown,
  cookie?: string,
) {
  return exports.default.fetch(
    new Request(`${origin}${path}`, {
      method,
      headers: {
        origin,
        "content-type": "application/json",
        ...(cookie ? { cookie } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    }),
  );
}

async function createSession() {
  const response = await request("/api/session", "POST", {});
  expect(response.status).toBe(201);
  const cookie = response.headers.get("set-cookie")?.split(";")[0];
  if (!cookie) throw new Error("Session cookie missing.");
  expect(response.headers.get("set-cookie")).toContain(
    "HttpOnly; Secure; SameSite=Strict",
  );
  return cookie;
}

function input() {
  const fixture = fixtures[1];
  if (!fixture) throw new Error("Missing fixture.");
  return fixture.input;
}

describe("Worker session boundary", () => {
  it("exposes only safe named agent fixtures and reports disabled inference without an AI binding", async () => {
    const response = await request("/api/fixtures?mode=agent");
    expect(await response.json()).toEqual(
      demoScenarios.map(({ id, title, input }) => ({ id, title, input })),
    );
    expect((await request("/api/fixtures?mode=invalid")).status).toBe(400);
    const health = await worker.fetch(new Request(`${origin}/api/health`), {
      ...env,
      INFERENCE_ENABLED: "true",
    });
    expect(await health.json()).toMatchObject({ inferenceEnabled: false });
  });

  it("routes verified chat through the agent, deduplicates both models, and preserves throttle status", async () => {
    const cookie = await createSession();
    const stub = env.TRIAGE.getByName(
      `session:${cookie.slice("__Host-triage=".length)}`,
    );
    await runInDurableObject(stub, async (instance, storage) => {
      const ai = {
        async run(): Promise<never> {
          throw new Error("Real AI must not run in this test.");
        },
      };
      async function chat(body: unknown) {
        return worker.fetch(
          new Request(`${origin}/api/chat`, {
            method: "POST",
            headers: { origin, cookie, "content-type": "application/json" },
            body: JSON.stringify(body),
          }),
          { ...env, INFERENCE_ENABLED: "true", AI: ai },
        );
      }
      let calls = 0;
      const provider = vi
        .spyOn(instance, "conversationProvider")
        .mockReturnValue({
          async decide() {
            calls++;
            return {
              response:
                calls % 2
                  ? { kind: "tool", request: { tool: "inspect_configuration" } }
                  : { kind: "ask" },
            };
          },
        });
      const index = await loadDemoIndex();
      const reference = index.referenceEmbeddings.find(
        (entry) => entry.issueClass === "missing_binding",
      );
      if (!reference) throw new Error("Missing test reference.");
      const embed = vi.fn(async () => ({
        vectors: [reference.vector],
        promptTokens: 12,
      }));
      const candidate = vi
        .spyOn(instance, "candidateProvider")
        .mockReturnValue(indexedCandidateProvider({ embed }));
      try {
        const evidence = fixtures.find(
          (fixture) => fixture.id === "binding-reference",
        )?.input;
        if (!evidence) throw new Error("Missing fixture.");
        const body = {
          id: crypto.randomUUID(),
          input: evidence,
          message: "Checking the alias.",
        };
        expect((await chat(body)).status).toBe(403);
        expect(calls).toBe(0);
        expect(embed).not.toHaveBeenCalled();
        await storage.storage.put(
          "inferenceVerifiedUntil",
          Date.now() + 3600000,
        );
        expect(
          (await chat({ ...body, message: "x".repeat(2001) })).status,
        ).toBe(400);
        const response = await chat(body);
        expect(response.status).toBe(200);
        const saved = await response.json();
        expect(await (await chat(body)).json()).toEqual(saved);
        expect(calls).toBe(2);
        expect(embed).toHaveBeenCalledTimes(1);
        const rejected = await chat({ ...body, id: crypto.randomUUID() });
        expect(rejected.status).toBe(429);
        expect(Number(rejected.headers.get("retry-after"))).toBeGreaterThan(0);
        expect((await instance.snapshot()).agentTurns).toHaveLength(1);
        await instance.reset();
        expect((await chat({ ...body, id: crypto.randomUUID() })).status).toBe(
          403,
        );
      } finally {
        provider.mockRestore();
        candidate.mockRestore();
      }
    });
  });

  it("verifies only the cookie-owned challenge, rejects replay, and revokes authorization on reset", async () => {
    const controls = env.DEMO_CONTROLS.getByName("global-demo-controls");
    await runInDurableObject(controls, async (instance) => {
      const options = vi.spyOn(instance, "turnstileOptions").mockReturnValue({
        TURNSTILE_SITE_KEY: "fixture-sitekey",
        TURNSTILE_SECRET_KEY: "fixture-secret",
        TURNSTILE_HOSTNAME: "triage.example",
      });
      const fetcher = vi.spyOn(globalThis, "fetch");
      try {
        expect((await request("/api/session/challenge")).status).toBe(401);
        const cookie = await createSession();
        const challengeResponse = await request(
          "/api/session/challenge",
          "GET",
          undefined,
          cookie,
        );
        const challenge = await challengeResponse.json<{
          cData: string;
          siteKey: string;
          action: string;
        }>();
        expect(challenge.siteKey).toBe("fixture-sitekey");
        expect(challenge.action).toBe(turnstileAction);
        expect(challenge.cData).not.toBe(cookie.slice("__Host-triage=".length));
        expect(JSON.stringify(challenge)).not.toContain("fixture-secret");
        fetcher.mockResolvedValue(
          Response.json({
            success: true,
            hostname: "triage.example",
            action: turnstileAction,
            cdata: challenge.cData,
            challenge_ts: new Date().toISOString(),
          }),
        );
        const token = crypto.randomUUID();
        const verified = await request(
          "/api/session/verify",
          "POST",
          { token },
          cookie,
        );
        expect(verified.status).toBe(200);
        expect(await verified.json()).toMatchObject({
          verifiedUntil: expect.any(Number),
        });
        const other = await createSession();
        await request("/api/session/challenge", "GET", undefined, other);
        expect(
          (await request("/api/session/verify", "POST", { token }, other))
            .status,
        ).toBe(403);
        expect(fetcher).toHaveBeenCalledTimes(1);
        expect((await request("/api/chat", "POST", {}, cookie)).status).toBe(
          503,
        );
        const stub = env.TRIAGE.getByName(
          `session:${cookie.slice("__Host-triage=".length)}`,
        );
        await runInDurableObject(stub, async (_session, state) => {
          expect(
            await state.storage.get("inferenceVerifiedUntil"),
          ).toBeGreaterThan(Date.now());
        });
        expect(
          (await request("/api/session", "DELETE", undefined, cookie)).status,
        ).toBe(200);
        await runInDurableObject(stub, async (_session, state) => {
          expect(
            await state.storage.get("inferenceVerifiedUntil"),
          ).toBeUndefined();
          expect(await state.storage.get("inferenceChallenge")).toBeUndefined();
        });
        expect(
          challengeResponse.headers.get("content-security-policy"),
        ).toContain("frame-src https://challenges.cloudflare.com");
      } finally {
        options.mockRestore();
        fetcher.mockRestore();
      }
    });
  });

  it("fails closed when Turnstile is unconfigured and rejects malformed or cross-origin verification", async () => {
    const cookie = await createSession();
    expect(
      (await request("/api/session/challenge", "GET", undefined, cookie))
        .status,
    ).toBe(503);
    expect(
      (
        await request(
          "/api/session/verify",
          "POST",
          { token: "x".repeat(2049) },
          cookie,
        )
      ).status,
    ).toBe(400);
    const response = await exports.default.fetch(
      new Request(`${origin}/api/session/verify`, {
        method: "POST",
        headers: {
          origin: "https://other.example",
          "content-type": "application/json",
          cookie,
        },
        body: JSON.stringify({ token: "not-verified" }),
      }),
    );
    expect(response.status).toBe(403);
  });

  it("does not restore verification if reset occurs during Siteverify", async () => {
    const controls = env.DEMO_CONTROLS.getByName("global-demo-controls");
    await runInDurableObject(controls, async (instance) => {
      const options = vi.spyOn(instance, "turnstileOptions").mockReturnValue({
        TURNSTILE_SITE_KEY: "fixture-sitekey",
        TURNSTILE_SECRET_KEY: "fixture-secret",
        TURNSTILE_HOSTNAME: "triage.example",
      });
      let started!: () => void;
      const ready = new Promise<void>((resolve) => {
        started = resolve;
      });
      let finish!: (value: Response) => void;
      const fetcher = vi
        .spyOn(globalThis, "fetch")
        .mockImplementation(async () => {
          started();
          return new Promise<Response>((resolve) => {
            finish = resolve;
          });
        });
      try {
        const cookie = await createSession();
        const challenge = await (
          await request("/api/session/challenge", "GET", undefined, cookie)
        ).json<{ cData: string }>();
        const pending = request(
          "/api/session/verify",
          "POST",
          { token: crypto.randomUUID() },
          cookie,
        );
        await ready;
        await request("/api/session", "DELETE", undefined, cookie);
        finish(
          Response.json({
            success: true,
            hostname: "triage.example",
            action: turnstileAction,
            cdata: challenge.cData,
            challenge_ts: new Date().toISOString(),
          }),
        );
        expect((await pending).status).toBe(403);
      } finally {
        options.mockRestore();
        fetcher.mockRestore();
      }
    });
  });

  it("reports foundation mode and never invokes AI for health or chat", async () => {
    const health = await request("/api/health");
    expect(await health.json()).toMatchObject({
      inferenceEnabled: false,
      mode: "deterministic-foundation",
    });
    expect(
      (await request("/api/chat", "POST", {}, await createSession())).status,
    ).toBe(503);
  });

  it("requires a session and rejects cross-origin or incorrectly typed submissions", async () => {
    expect((await request("/api/diagnose", "POST", {})).status).toBe(401);
    const response = await exports.default.fetch(
      new Request(`${origin}/api/session`, {
        method: "POST",
        headers: {
          origin: "https://other.example",
          "content-type": "application/json",
        },
        body: "{}",
      }),
    );
    expect(response.status).toBe(403);
    expect(
      (
        await exports.default.fetch(
          new Request(`${origin}/api/session`, {
            method: "POST",
            headers: { origin, "content-type": "text/plain" },
            body: "{}",
          }),
        )
      ).status,
    ).toBe(415);
  });

  it("persists redacted evidence, isolates sessions, and deletes state", async () => {
    const cookie = await createSession();
    const other = await createSession();
    const response = await request(
      "/api/diagnose",
      "POST",
      {
        id: crypto.randomUUID(),
        input: {
          ...input(),
          error:
            "CACHE binding failed. Authorization: Bearer fake-sensitive-token",
          configuration:
            '{"name":"demo","vars":{"API_TOKEN":"fake-private-value"}}',
        },
      },
      cookie,
    );
    expect(response.status).toBe(200);
    const state = (await (
      await request("/api/session", "GET", undefined, cookie)
    ).json()) as SessionState;
    expect(state.turns).toHaveLength(1);
    expect(JSON.stringify(state)).not.toContain("fake-sensitive-token");
    expect(JSON.stringify(state)).not.toContain("fake-private-value");
    expect(
      await (await request("/api/session", "GET", undefined, other)).json(),
    ).toMatchObject({ turns: [] });
    expect(
      (await request("/api/session", "DELETE", undefined, cookie)).status,
    ).toBe(200);
    expect(
      await (await request("/api/session", "GET", undefined, cookie)).json(),
    ).toMatchObject({ turns: [] });
  });

  it("deduplicates request IDs and rejects reuse with different evidence", async () => {
    const cookie = await createSession();
    const submission = { id: crypto.randomUUID(), input: input() };
    const first = (await (
      await request("/api/diagnose", "POST", submission, cookie)
    ).json()) as SessionTurn;
    const second = (await (
      await request("/api/diagnose", "POST", submission, cookie)
    ).json()) as SessionTurn;
    expect(second.createdAt).toBe(first.createdAt);
    const conflict = await request(
      "/api/diagnose",
      "POST",
      {
        ...submission,
        input: { ...submission.input, error: "different error" },
      },
      cookie,
    );
    expect(conflict.status).toBe(400);
    expect(await conflict.json()).toMatchObject({
      error: expect.stringContaining("different evidence"),
    });
    const state = (await (
      await request("/api/session", "GET", undefined, cookie)
    ).json()) as SessionState;
    expect(state.turns).toHaveLength(1);
  });

  it("bounds saved turns and keeps reset available after reaching the limit", async () => {
    const cookie = await createSession();
    for (let index = 0; index < 10; index++) {
      expect(
        (
          await request(
            "/api/diagnose",
            "POST",
            { id: crypto.randomUUID(), input: input() },
            cookie,
          )
        ).status,
      ).toBe(200);
    }
    const rejected = await request(
      "/api/diagnose",
      "POST",
      { id: crypto.randomUUID(), input: input() },
      cookie,
    );
    expect(rejected.status).toBe(400);
    expect(await rejected.json()).toMatchObject({
      error: expect.stringContaining("ten diagnostic turns"),
    });
    expect(
      (await request("/api/session", "DELETE", undefined, cookie)).status,
    ).toBe(200);
    expect(
      (
        await request(
          "/api/diagnose",
          "POST",
          { id: crypto.randomUUID(), input: input() },
          cookie,
        )
      ).status,
    ).toBe(200);
  });

  it("rejects malformed/oversized input without persisting a turn", async () => {
    const cookie = await createSession();
    expect(
      (
        await request(
          "/api/diagnose",
          "POST",
          {
            id: crypto.randomUUID(),
            input: { ...input(), configuration: "{" },
          },
          cookie,
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await request(
          "/api/diagnose",
          "POST",
          { padding: "x".repeat(40001) },
          cookie,
        )
      ).status,
    ).toBe(400);
    const response = await exports.default.fetch(
      new Request(`${origin}/api/diagnose`, {
        method: "POST",
        headers: { origin, "content-type": "application/json", cookie },
        body: "{",
      }),
    );
    expect(response.status).toBe(400);
    expect(
      await (await request("/api/session", "GET", undefined, cookie)).json(),
    ).toMatchObject({ turns: [] });
  });

  it("removes expired evidence before returning session memory", async () => {
    const cookie = await createSession();
    const id = cookie.slice("__Host-triage=".length);
    const stub = env.TRIAGE.getByName(`session:${id}`);
    await request(
      "/api/diagnose",
      "POST",
      { id: crypto.randomUUID(), input: input() },
      cookie,
    );
    await runInDurableObject(stub, async (_instance, state) => {
      const session = await state.storage.get<SessionState>("session");
      if (!session) throw new Error("Session not persisted.");
      await state.storage.put("session", {
        ...session,
        expiresAt: Date.now() - 1,
      });
    });
    expect(
      await (await request("/api/session", "GET", undefined, cookie)).json(),
    ).toMatchObject({ turns: [] });
  });
});
