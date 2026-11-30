import { DurableObject } from "cloudflare:workers";
import { Lifecycle } from "agents/lifecycle";
import { Scheduler } from "agents/schedules";
import { diagnose } from "./diagnostics";
import { InputError } from "./errors";
import type { DiagnosticInput, SessionState, SessionTurn } from "./schema";

const retentionMs = 7 * 24 * 60 * 60 * 1000;

export type SubmissionResult = { turn: SessionTurn } | { error: string };

export class TriageSession extends DurableObject<Env> {
  readonly scheduler = new Scheduler({
    callbacks: {
      expire: async () => {
        const state = await this.ctx.storage.get<SessionState>("session");
        if (state && state.expiresAt <= Date.now()) {
          await this.ctx.storage.delete(["session", "expiryTask"]);
        }
      },
    },
  });

  readonly lifecycle = Lifecycle.install(this).use(this.scheduler);

  private async readState(): Promise<SessionState> {
    const state = await this.ctx.storage.get<SessionState>("session");
    if (state && state.expiresAt > Date.now()) return state;
    if (state) await this.ctx.storage.delete("session");
    return { turns: [], expiresAt: Date.now() + retentionMs };
  }

  async snapshot(): Promise<SessionState> {
    await this.lifecycle.start();
    return this.ctx.blockConcurrencyWhile(() => this.readState());
  }

  async submit(input: DiagnosticInput, id: string): Promise<SubmissionResult> {
    let report: SessionTurn["report"];
    try {
      report = diagnose(input);
    } catch (error) {
      if (error instanceof InputError) return { error: error.message };
      throw error;
    }
    await this.lifecycle.start();
    const result = await this.ctx.blockConcurrencyWhile<
      { turn: SessionTurn } | { error: string }
    >(async () => {
      const state = await this.readState();
      const previous = state.turns.find((turn) => turn.id === id);
      if (previous) {
        if (JSON.stringify(previous.input) !== JSON.stringify(input)) {
          return {
            error: "This request ID was already used with different evidence.",
          };
        }
        return { turn: previous };
      }
      if (state.turns.length >= 10)
        return {
          error:
            "This session has reached ten diagnostic turns. Reset it to start again.",
        };
      const turn: SessionTurn = {
        id,
        input,
        createdAt: new Date().toISOString(),
        report,
      };
      const oldTask = await this.ctx.storage.get<string>("expiryTask");
      if (oldTask) await this.scheduler.cancel(oldTask);
      const expiresAt = Date.now() + retentionMs;
      const task = await this.scheduler.set(new Date(expiresAt), "expire");
      await this.ctx.storage.put({
        session: { turns: [...state.turns, turn], expiresAt },
        expiryTask: task.id,
      });
      return { turn };
    });
    return result;
  }

  async reset(): Promise<void> {
    await this.lifecycle.start();
    await this.ctx.blockConcurrencyWhile(async () => {
      const task = await this.ctx.storage.get<string>("expiryTask");
      if (task) await this.scheduler.cancel(task);
      await this.ctx.storage.delete(["session", "expiryTask"]);
    });
  }
}
