import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import {
  indexedCandidateProvider,
  loadDemoIndex,
} from "../src/agent-candidate";
import type { ConversationProvider } from "../src/conversation";
import { fixtures } from "../src/fixtures";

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
    await runInDurableObject(session(), async (instance) => {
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
        for (let index = 1; index < 10; index++)
          expect(
            await instance.chat(input(), crypto.randomUUID()),
          ).toHaveProperty("error");
        expect(await instance.chat(input(), crypto.randomUUID())).toMatchObject(
          { error: expect.stringContaining("ten diagnostic/agent attempts") },
        );
        expect(calls).toBe(10);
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
});
