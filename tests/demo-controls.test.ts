import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { embeddingModel } from "../src/classifier";
import { conversationModel } from "../src/conversation";
import { turnstileAction } from "../src/demo-controls";

const dayMs = 86400000;
const configuration = {
  TURNSTILE_SITE_KEY: "fixture-sitekey",
  TURNSTILE_SECRET_KEY: "fixture-secret",
  TURNSTILE_HOSTNAME: "triage.example",
};
function controls() {
  return env.DEMO_CONTROLS.getByName(`test:${crypto.randomUUID()}`);
}
function success(challenge: string) {
  return {
    success: true,
    hostname: configuration.TURNSTILE_HOSTNAME,
    action: turnstileAction,
    cdata: challenge,
    challenge_ts: new Date(Date.now()).toISOString(),
  };
}
function reservation(
  model: typeof embeddingModel | typeof conversationModel = conversationModel,
) {
  return { model, input: 10, output: 512, turnId: crypto.randomUUID() };
}

describe("global demo controls", () => {
  it("atomically reserves concurrent requests and independently enforces all three inference limits", async () => {
    for (const limits of [
      { requests: 1, input: 100000, output: 100000 },
      { requests: 100, input: 10, output: 100000 },
      { requests: 100, input: 100000, output: 512 },
    ]) {
      await runInDurableObject(controls(), async (instance, state) => {
        const budget = vi.spyOn(instance, "budgetLimits").mockReturnValue({
          value: { ...limits, verification: 200 },
        });
        try {
          const results = await Promise.all([
            instance.reserve(reservation()),
            instance.reserve(reservation()),
          ]);
          expect(results.filter((result) => "value" in result)).toHaveLength(1);
          expect(results.find((result) => "error" in result)).toMatchObject({
            status: 429,
            retryAfterSeconds: expect.any(Number),
          });
          expect(await state.storage.get("ledger")).toMatchObject({
            requests: 1,
            input: 10,
            output: 512,
          });
          expect(
            await instance.reserve({
              ...reservation(embeddingModel),
              output: 512,
            }),
          ).toMatchObject({ status: 400 });
        } finally {
          budget.mockRestore();
        }
      });
    }
  });

  it("fails closed on missing/dummy configuration and all invalid verification evidence", async () => {
    await runInDurableObject(controls(), async (instance, state) => {
      const fetcher = vi.spyOn(globalThis, "fetch");
      const options = vi.spyOn(instance, "turnstileOptions");
      try {
        expect(
          await instance.verifyChallenge("token", crypto.randomUUID()),
        ).toMatchObject({ status: 503 });
        options.mockReturnValue({
          ...configuration,
          TURNSTILE_SITE_KEY: "1x00000000000000000000AA",
        });
        expect(await instance.publicConfiguration()).toMatchObject({
          status: 503,
        });
        options.mockReturnValue(configuration);
        expect(
          await instance.verifyChallenge("x".repeat(2049), crypto.randomUUID()),
        ).toMatchObject({ status: 400 });
        expect(fetcher).not.toHaveBeenCalled();
        const challenge = crypto.randomUUID();
        for (const result of [
          { success: false },
          { ...success(challenge), hostname: "other.example" },
          { ...success(challenge), action: "other-action" },
          { ...success(challenge), cdata: crypto.randomUUID() },
          {
            ...success(challenge),
            challenge_ts: new Date(Date.now() - 301000).toISOString(),
          },
          {
            ...success(challenge),
            challenge_ts: new Date(Date.now() + 60000).toISOString(),
          },
        ]) {
          fetcher.mockResolvedValue(Response.json(result));
          expect(
            await instance.verifyChallenge(crypto.randomUUID(), challenge),
          ).toMatchObject({ status: 403 });
        }
        fetcher.mockResolvedValue(
          new Response("private provider body", { status: 500 }),
        );
        expect(
          await instance.verifyChallenge("http-failure-token", challenge),
        ).toMatchObject({ status: 503 });
        fetcher.mockResolvedValue(new Response("{"));
        expect(
          await instance.verifyChallenge("malformed-token", challenge),
        ).toMatchObject({ status: 503 });
        fetcher.mockRejectedValue(new Error("private provider error"));
        expect(
          await instance.verifyChallenge("network-token", challenge),
        ).toEqual({
          error: "Turnstile verification is unavailable.",
          status: 503,
        });
        const stored = JSON.stringify(await state.storage.list());
        expect(stored).not.toContain("fixture-secret");
        expect(JSON.stringify(await state.storage.get("tokens"))).not.toContain(
          "network-token",
        );
      } finally {
        options.mockRestore();
        fetcher.mockRestore();
      }
    });
  });

  it("uses a Workers-compatible request and refuses provider redirects", async () => {
    await runInDurableObject(controls(), async (instance) => {
      const challenge = crypto.randomUUID();
      const options = vi
        .spyOn(instance, "turnstileOptions")
        .mockReturnValue(configuration);
      const requests: Request[] = [];
      let response = Response.json(success(challenge));
      const fetcher = vi
        .spyOn(globalThis, "fetch")
        .mockImplementation((input, init) => {
          requests.push(new Request(input, init));
          return Promise.resolve(response);
        });
      try {
        expect(
          await instance.verifyChallenge("valid-runtime-token", challenge),
        ).toEqual({ value: true });
        expect(requests[0]?.redirect).toBe("manual");
        for (const status of [302, 307, 308]) {
          response = new Response(null, {
            status,
            headers: { location: "https://other.example/siteverify" },
          });
          expect(
            await instance.verifyChallenge(`redirect-${status}`, challenge),
          ).toMatchObject({ status: 503 });
        }
        expect(fetcher).toHaveBeenCalledTimes(4);
        expect(requests.every((request) => request.redirect === "manual")).toBe(
          true,
        );
      } finally {
        options.mockRestore();
        fetcher.mockRestore();
      }
    });
  });

  it("claims tokens globally before validation, rejects rapid reuse, and caps failed verification attempts", async () => {
    await runInDurableObject(controls(), async (instance, state) => {
      const challenge = crypto.randomUUID();
      const options = vi
        .spyOn(instance, "turnstileOptions")
        .mockReturnValue(configuration);
      const limits = vi.spyOn(instance, "budgetLimits").mockReturnValue({
        value: { requests: 100, input: 250000, output: 20000, verification: 2 },
      });
      const fetcher = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValue(Response.json(success(challenge)));
      try {
        const results = await Promise.all([
          instance.verifyChallenge("same-token", challenge),
          instance.verifyChallenge("same-token", challenge),
        ]);
        expect(results.filter((result) => "value" in result)).toHaveLength(1);
        expect(results.find((result) => "error" in result)).toMatchObject({
          status: 403,
        });
        expect(
          await instance.verifyChallenge("same-token", crypto.randomUUID()),
        ).toMatchObject({ status: 403 });
        expect(fetcher).toHaveBeenCalledTimes(1);
        fetcher.mockResolvedValue(Response.json({ success: false }));
        expect(
          await instance.verifyChallenge("different-token", challenge),
        ).toMatchObject({ status: 403 });
        expect(
          await instance.verifyChallenge("third-token", challenge),
        ).toMatchObject({ status: 429 });
        expect(fetcher).toHaveBeenCalledTimes(2);
        expect(await state.storage.get("ledger")).toMatchObject({
          verification: 2,
          requests: 0,
        });
        expect(fetcher.mock.calls[0]?.[0]).toBe(
          "https://challenges.cloudflare.com/turnstile/v0/siteverify",
        );
        expect(fetcher.mock.calls[0]?.[1]).toMatchObject({
          redirect: "manual",
          method: "POST",
          signal: expect.any(AbortSignal),
        });
      } finally {
        options.mockRestore();
        limits.mockRestore();
        fetcher.mockRestore();
      }
    });
  });

  it("rolls budgets at UTC midnight without permitting cross-day token replay and cleans expired hashes", async () => {
    await runInDurableObject(controls(), async (instance, state) => {
      const nextDay = (Math.floor(Date.now() / dayMs) + 1) * dayMs;
      const clock = vi.spyOn(Date, "now").mockReturnValue(nextDay - 1000);
      const options = vi
        .spyOn(instance, "turnstileOptions")
        .mockReturnValue(configuration);
      const limits = vi.spyOn(instance, "budgetLimits").mockReturnValue({
        value: { requests: 1, input: 250000, output: 20000, verification: 200 },
      });
      const challenge = crypto.randomUUID();
      const fetcher = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValue(Response.json(success(challenge)));
      try {
        expect(
          await instance.verifyChallenge("midnight-token", challenge),
        ).toHaveProperty("value");
        expect(await instance.reserve(reservation())).toHaveProperty("value");
        expect(await instance.reserve(reservation())).toMatchObject({
          status: 429,
        });
        clock.mockReturnValue(nextDay + 1000);
        expect(await instance.reserve(reservation())).toHaveProperty("value");
        expect(
          await instance.verifyChallenge("midnight-token", crypto.randomUUID()),
        ).toMatchObject({ status: 403 });
        clock.mockReturnValue(nextDay + 601000);
        await instance.alarm();
        expect(await state.storage.get("tokens")).toBeUndefined();
        expect(await state.storage.get("ledger")).toMatchObject({
          requests: 1,
        });
      } finally {
        clock.mockRestore();
        options.mockRestore();
        limits.mockRestore();
        fetcher.mockRestore();
      }
    });
  });
});
