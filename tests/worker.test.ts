import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { fixtures } from "../src/fixtures";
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
