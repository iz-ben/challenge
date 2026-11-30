import { runInDurableObject as runInObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import {
  indexedCandidateProvider,
  loadDemoIndex,
} from "../src/agent-candidate";
import type { ConversationProvider } from "../src/conversation";
import { fixtures } from "../src/fixtures";
import type { TriageSession } from "../src/session";

async function runInDurableObject(
  stub: DurableObjectStub<TriageSession>,
  callback: (
    instance: TriageSession,
    state: DurableObjectState,
  ) => Promise<void>,
) {
  await runInObject(stub, async (instance, state) => {
    await state.storage.put("inferenceVerifiedUntil", Date.now() + 3600000);
    const controls = vi
      .spyOn(instance, "controls")
      .mockReturnValue(
        env.DEMO_CONTROLS.getByName(`test:${crypto.randomUUID()}`),
      );
    try {
      await callback(instance, state);
    } finally {
      controls.mockRestore();
    }
  });
}

function input() {
  const fixture = fixtures.find((value) => value.id === "binding-reference");
  if (!fixture) throw new Error("Missing test fixture.");
  return fixture.input;
}
function session() {
  return env.TRIAGE.getByName(`session:${crypto.randomUUID()}`);
}
function askingProvider() {
  let calls = 0;
  const provider: ConversationProvider = {
    async decide() {
      calls++;
      return {
        response: JSON.stringify(
          calls % 2
            ? { kind: "tool", request: { tool: "inspect_configuration" } }
            : { kind: "ask" },
        ),
      };
    },
  };
  return { provider, calls: () => calls };
}

describe("persistent agent coordination", () => {
  it("resets while Gemma is pending without starting Llama or restoring state", async () => {
    await runInDurableObject(session(), async (instance, state) => {
      let start!: () => void;
      const ready = new Promise<void>((resolve) => {
        start = resolve;
      });
      const classifier = vi
        .spyOn(instance, "candidateProvider")
        .mockReturnValue({
          async classify() {
            start();
            return new Promise(() => {});
          },
        });
      const model = askingProvider();
      const conversation = vi
        .spyOn(instance, "conversationProvider")
        .mockReturnValue(model.provider);
      try {
        const pending = instance.chat(input(), crypto.randomUUID());
        await ready;
        await instance.reset();
        expect(await pending).toMatchObject({
          error: expect.stringContaining("cancelled"),
        });
        expect(model.calls()).toBe(0);
        expect((await instance.snapshot()).agentTurns).toBeUndefined();
        expect(
          await state.storage.get("inferenceVerifiedUntil"),
        ).toBeUndefined();
        await runInObject(instance.controls(), async (_controls, storage) => {
          expect(await storage.storage.get("ledger")).toMatchObject({
            requests: 1,
            output: 0,
          });
        });
      } finally {
        classifier.mockRestore();
        conversation.mockRestore();
      }
    });
  });
  it("persists the candidate and deduplicates both models without storing vectors", async () => {
    await runInDurableObject(session(), async (instance) => {
      const index = await loadDemoIndex();
      const reference = index.referenceEmbeddings.find(
        (entry) => entry.issueClass === "missing_binding",
      );
      if (!reference) throw new Error("Missing reference.");
      const embed = vi.fn(async () => ({
        vectors: [reference.vector],
        promptTokens: 12,
      }));
      const classifier = vi
        .spyOn(instance, "candidateProvider")
        .mockReturnValue(indexedCandidateProvider({ embed }));
      const model = askingProvider();
      const conversation = vi
        .spyOn(instance, "conversationProvider")
        .mockReturnValue(model.provider);
      try {
        const id = crypto.randomUUID();
        const first = await instance.chat(input(), id);
        expect(first).toHaveProperty("turn");
        expect(await instance.chat(input(), id)).toEqual(first);
        expect(embed).toHaveBeenCalledTimes(1);
        expect(model.calls()).toBe(2);
        expect(
          (await instance.snapshot()).agentTurns?.[0]?.candidate.status,
        ).toBe("classified");
        expect(JSON.stringify(await instance.snapshot())).not.toContain(
          '"vector"',
        );
      } finally {
        classifier.mockRestore();
        conversation.mockRestore();
      }
    });
  });
  it("leaves internal inference disabled without the production gate", async () => {
    const result = await session().chat(input(), crypto.randomUUID());
    expect(result).toMatchObject({
      error: expect.stringContaining("inference is disabled"),
    });
  });

  it("persists redacted turns and deduplicates without additional inference", async () => {
    const stub = session();
    await runInDurableObject(stub, async (instance, state) => {
      const model = askingProvider();
      const spy = vi
        .spyOn(instance, "conversationProvider")
        .mockReturnValue(model.provider);
      try {
        const id = crypto.randomUUID();
        const message = "Authorization: Bearer test-only-private-value";
        const first = await instance.chat(input(), id, message);
        expect(first).toHaveProperty("turn");
        expect(await instance.chat(input(), id, message)).toEqual(first);
        expect(model.calls()).toBe(2);
        expect(
          await instance.chat(input(), id, "different evidence"),
        ).toHaveProperty("error");
        const snapshot = await instance.snapshot();
        expect(snapshot.agentTurns).toHaveLength(1);
        expect(JSON.stringify(snapshot)).not.toContain(
          "test-only-private-value",
        );
        await state.storage.put("session", {
          ...snapshot,
          expiresAt: Date.now() - 1,
        });
        expect(await instance.chat(input(), crypto.randomUUID())).toMatchObject(
          { status: 403 },
        );
        await state.storage.put("inferenceVerifiedUntil", Date.now() + 3600000);
        expect(
          await instance.chat(input(), crypto.randomUUID()),
        ).toHaveProperty("turn");
        expect(model.calls()).toBe(4);
        expect((await instance.snapshot()).agentTurns).toHaveLength(1);
      } finally {
        spy.mockRestore();
      }
    });
    expect((await stub.snapshot()).agentTurns).toHaveLength(1);
    expect((await session().snapshot()).agentTurns).toBeUndefined();
    await stub.reset();
    expect((await stub.snapshot()).agentTurns).toBeUndefined();
  });

  it("shares concurrent duplicate work, rejects other work, and cancels on reset without resurrection", async () => {
    await runInDurableObject(session(), async (instance) => {
      let started!: () => void;
      const ready = new Promise<void>((resolve) => {
        started = resolve;
      });
      let calls = 0;
      const spy = vi.spyOn(instance, "conversationProvider").mockReturnValue({
        async decide() {
          calls++;
          started();
          return new Promise(() => {});
        },
      });
      try {
        const id = crypto.randomUUID();
        const first = instance.chat(input(), id);
        await ready;
        const duplicate = instance.chat(input(), id);
        const other = await instance.chat(input(), crypto.randomUUID());
        expect(other).toHaveProperty("error");
        await instance.reset();
        const [result, repeated] = await Promise.all([first, duplicate]);
        expect(result).toEqual(repeated);
        expect(result).toMatchObject({
          error: expect.stringContaining("cancelled"),
        });
        expect(calls).toBe(1);
        expect((await instance.snapshot()).agentTurns).toBeUndefined();
      } finally {
        spy.mockRestore();
      }
    });
  });

  it("does not retry failed or interrupted receipts and keeps reset available at the attempt limit", async () => {
    await runInDurableObject(session(), async (instance, state) => {
      let calls = 0;
      const spy = vi.spyOn(instance, "conversationProvider").mockReturnValue({
        async decide() {
          calls++;
          throw new Error("private provider body");
        },
      });
      try {
        const id = crypto.randomUUID();
        expect(await instance.chat(input(), id)).toHaveProperty("error");
        expect(await instance.chat(input(), id)).toMatchObject({
          error: expect.stringContaining("No retry inference"),
        });
        expect(calls).toBe(1);
        expect((await instance.snapshot()).agentTurns).toBeUndefined();
        for (let index = 1; index < 10; index++) {
          await state.storage.put("lastInferenceAttempt", Date.now() - 10000);
          expect(
            await instance.chat(input(), crypto.randomUUID()),
          ).toHaveProperty("error");
        }
        expect(await instance.chat(input(), crypto.randomUUID())).toMatchObject(
          { error: expect.stringContaining("ten diagnostic/agent attempts") },
        );
        expect(calls).toBe(10);
        await runInObject(instance.controls(), async (_controls, storage) => {
          expect(await storage.storage.get("ledger")).toMatchObject({
            requests: 10,
            output: 5120,
          });
        });
        await instance.reset();
        await state.storage.put("session", {
          turns: [],
          expiresAt: Date.now() + 100000,
        });
        await state.storage.put("agentReceipts", [
          {
            id: crypto.randomUUID(),
            signature: "test",
            operation: "test",
            status: "pending",
          },
        ]);
        expect(await instance.chat(input(), crypto.randomUUID())).toMatchObject(
          { error: expect.stringContaining("interrupted agent attempt") },
        );
        expect(calls).toBe(10);
        await state.storage.put("session", {
          turns: [],
          expiresAt: Date.now() - 1,
        });
        await instance.snapshot();
        expect(await state.storage.get("agentReceipts")).toBeUndefined();
      } finally {
        spy.mockRestore();
      }
    });
  });

  it("requires current verification and throttles new turns without charging duplicates or rejections", async () => {
    await runInDurableObject(session(), async (instance, state) => {
      const model = askingProvider();
      const spy = vi
        .spyOn(instance, "conversationProvider")
        .mockReturnValue(model.provider);
      try {
        await state.storage.delete("inferenceVerifiedUntil");
        expect(await instance.chat(input(), crypto.randomUUID())).toMatchObject(
          { status: 403 },
        );
        await state.storage.put("inferenceVerifiedUntil", Date.now() - 1);
        expect(await instance.chat(input(), crypto.randomUUID())).toMatchObject(
          { status: 403 },
        );
        expect(model.calls()).toBe(0);
        expect(
          await instance.chat(
            {
              ...input(),
              configuration: JSON.stringify({ note: "\u{1f600}".repeat(9000) }),
            },
            crypto.randomUUID(),
          ),
        ).toMatchObject({
          error: expect.stringContaining("32 KiB"),
        });
        await state.storage.put("inferenceVerifiedUntil", Date.now() + 3600000);
        const id = crypto.randomUUID();
        const first = await instance.chat(input(), id);
        expect(first).toHaveProperty("turn");
        expect(await instance.chat(input(), id)).toEqual(first);
        expect(await instance.chat(input(), crypto.randomUUID())).toMatchObject(
          {
            status: 429,
            retryAfterSeconds: expect.any(Number),
          },
        );
        expect(model.calls()).toBe(2);
        await runInObject(instance.controls(), async (_controls, storage) => {
          expect(await storage.storage.get("ledger")).toMatchObject({
            requests: 2,
            output: 1024,
          });
        });
        await state.storage.put("lastInferenceAttempt", Date.now() - 10000);
        expect(
          await instance.chat(input(), crypto.randomUUID()),
        ).toHaveProperty("turn");
        expect(model.calls()).toBe(4);
      } finally {
        spy.mockRestore();
      }
    });
  });

  it("shares one global budget across sessions, even after a session reset", async () => {
    const controlName = `test:${crypto.randomUUID()}`;
    const controls = env.DEMO_CONTROLS.getByName(controlName);
    await runInObject(controls, async (instance) => {
      const limits = vi.spyOn(instance, "budgetLimits").mockReturnValue({
        value: {
          requests: 2,
          input: 250000,
          output: 20000,
          verification: 200,
        },
      });
      try {
        for (let index = 0; index < 2; index++) {
          await runInDurableObject(session(), async (sessionInstance) => {
            const shared = vi
              .spyOn(sessionInstance, "controls")
              .mockImplementation(() =>
                env.DEMO_CONTROLS.getByName(controlName),
              );
            const model = askingProvider();
            const provider = vi
              .spyOn(sessionInstance, "conversationProvider")
              .mockReturnValue(model.provider);
            try {
              const result = await sessionInstance.chat(
                input(),
                crypto.randomUUID(),
              );
              if (!index)
                expect(result).toMatchObject({ turn: expect.anything() });
              else {
                expect(result).toMatchObject({ status: 429 });
                expect(model.calls()).toBe(0);
              }
              await sessionInstance.reset();
            } finally {
              shared.mockRestore();
              provider.mockRestore();
            }
          });
        }
      } finally {
        limits.mockRestore();
      }
    });
  });
});
