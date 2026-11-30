import { DurableObject } from "cloudflare:workers";
import { Lifecycle } from "agents/lifecycle";
import { Scheduler } from "agents/schedules";
import { runAgentTurn } from "./agent";
import {
  type CandidateProvider,
  indexedCandidateProvider,
} from "./agent-candidate";
import { type AgentTurn, agentSubmissionSchema } from "./agent-schema";
import { budgetedProviders } from "./budgeted-inference";
import {
  bindingConversationProvider,
  type ConversationProvider,
} from "./conversation";
import {
  type ControlFailure,
  type ControlResult,
  DemoControlError,
} from "./demo-control-error";
import { verificationDurationMs } from "./demo-controls";
import { diagnose } from "./diagnostics";
import { bindingEmbeddingProvider } from "./embeddings";
import { InputError } from "./errors";
import { redact, sanitizeDiagnosticInput } from "./privacy";
import type { DiagnosticInput, SessionState, SessionTurn } from "./schema";

const retentionMs = 7 * 24 * 60 * 60 * 1000;

export type SubmissionResult = { turn: SessionTurn } | { error: string };
export type AgentSubmissionResult =
  | { turn: AgentTurn }
  | { error: string; status?: number; retryAfterSeconds?: number };

interface AgentReceipt {
  id: string;
  signature: string;
  operation: string;
  status: "pending" | "failed" | "completed";
}

export class TriageSession extends DurableObject<Env> {
  private activeAgent:
    | {
        id: string;
        signature: string;
        controller: AbortController;
        started: boolean;
        promise: Promise<AgentSubmissionResult>;
      }
    | undefined;
  readonly scheduler = new Scheduler({
    callbacks: {
      expire: async () => {
        const state = await this.ctx.storage.get<SessionState>("session");
        if (state && state.expiresAt <= Date.now()) {
          if (this.activeAgent?.started) this.activeAgent.controller.abort();
          await this.ctx.storage.delete([
            "session",
            "expiryTask",
            "agentReceipts",
            "inferenceChallenge",
            "inferenceVerifiedUntil",
            "lastInferenceAttempt",
          ]);
        }
      },
    },
  });

  readonly lifecycle = Lifecycle.install(this).use(this.scheduler);

  private async readState(): Promise<SessionState> {
    const state = await this.ctx.storage.get<SessionState>("session");
    if (state && state.expiresAt > Date.now()) return state;
    if (state) {
      if (this.activeAgent?.started) this.activeAgent.controller.abort();
      await this.ctx.storage.delete([
        "session",
        "agentReceipts",
        "inferenceChallenge",
        "inferenceVerifiedUntil",
        "lastInferenceAttempt",
      ]);
    }
    return { turns: [], expiresAt: Date.now() + retentionMs };
  }

  async snapshot(): Promise<SessionState> {
    await this.lifecycle.start();
    return this.ctx.blockConcurrencyWhile(() => this.readState());
  }

  controls() {
    return this.env.DEMO_CONTROLS.getByName("global-demo-controls");
  }

  async challenge(): Promise<{ cData: string; verifiedUntil: number | null }> {
    await this.lifecycle.start();
    return this.ctx.blockConcurrencyWhile(async () => {
      const state = await this.readState();
      const cData =
        (await this.ctx.storage.get<string>("inferenceChallenge")) ??
        crypto.randomUUID();
      await this.ctx.storage.put("inferenceChallenge", cData);
      await this.saveState(state);
      const until = await this.ctx.storage.get<number>(
        "inferenceVerifiedUntil",
      );
      return {
        cData,
        verifiedUntil: until && until > Date.now() ? until : null,
      };
    });
  }

  async verifyInference(
    token: string,
    hostname: string,
  ): Promise<ControlResult<{ verifiedUntil: number }>> {
    await this.lifecycle.start();
    const configuration = await this.controls().publicConfiguration();
    if ("error" in configuration) return configuration;
    if (configuration.value.hostname !== hostname)
      return { error: "Use the configured demo hostname.", status: 403 };
    const challenge = await this.ctx.blockConcurrencyWhile(async () => {
      await this.readState();
      return this.ctx.storage.get<string>("inferenceChallenge");
    });
    if (!challenge)
      return { error: "Request a session challenge first.", status: 403 };
    const result = await this.controls().verifyChallenge(token, challenge);
    if ("error" in result) return result;
    return this.ctx.blockConcurrencyWhile(async () => {
      const state = await this.readState();
      if (
        (await this.ctx.storage.get<string>("inferenceChallenge")) !== challenge
      )
        return {
          error: "The session was reset or expired. Request a new challenge.",
          status: 403 as const,
        };
      const verifiedUntil = Date.now() + verificationDurationMs;
      await this.saveState(state);
      await this.ctx.storage.put("inferenceVerifiedUntil", verifiedUntil);
      return { value: { verifiedUntil } };
    });
  }

  private async inferencePermission(): Promise<ControlFailure | undefined> {
    const until = await this.ctx.storage.get<number>("inferenceVerifiedUntil");
    if (!until || until <= Date.now())
      return {
        error: "Complete a fresh Turnstile challenge before inference.",
        status: 403,
      };
    const interval = Number(this.env.SESSION_INFERENCE_INTERVAL_MS);
    if (!Number.isSafeInteger(interval) || interval < 1000 || interval > 60000)
      return {
        error: "Invalid inference throttle configuration.",
        status: 503,
      };
    const previous = await this.ctx.storage.get<number>("lastInferenceAttempt");
    if (previous !== undefined && Date.now() - previous < interval)
      return {
        error: "Wait before starting another inference turn.",
        status: 429,
        retryAfterSeconds: Math.ceil(
          (interval - (Date.now() - previous)) / 1000,
        ),
      };
  }

  private async saveState(state: SessionState): Promise<void> {
    const oldTask = await this.ctx.storage.get<string>("expiryTask");
    if (oldTask) await this.scheduler.cancel(oldTask);
    const expiresAt = Date.now() + retentionMs;
    const task = await this.scheduler.set(new Date(expiresAt), "expire");
    await this.ctx.storage.put({
      session: { ...state, expiresAt },
      expiryTask: task.id,
    });
  }

  conversationProvider(): ConversationProvider {
    if (String(this.env.INFERENCE_ENABLED) !== "true" || !this.env.AI)
      throw new InputError(
        "Agent inference is disabled until hosted demo access and inference-cost controls are ready.",
      );
    return bindingConversationProvider(this.env.AI);
  }

  candidateProvider(): CandidateProvider | undefined {
    if (String(this.env.INFERENCE_ENABLED) !== "true") return undefined;
    if (!this.env.AI)
      throw new InputError("Gemma inference requires the AI binding.");
    return indexedCandidateProvider(bindingEmbeddingProvider(this.env.AI));
  }

  async chat(
    input: DiagnosticInput,
    id: string,
    message = "",
  ): Promise<AgentSubmissionResult> {
    const parsed = agentSubmissionSchema.safeParse({ input, id, message });
    if (!parsed.success)
      return {
        error:
          "Supply a valid agent request UUID, evidence, and bounded follow-up.",
      };
    if (
      new TextEncoder().encode(JSON.stringify(parsed.data)).byteLength > 32768
    )
      return { error: "Submitted agent evidence and follow-up exceed 32 KiB." };
    const submission = {
      ...parsed.data,
      input: sanitizeDiagnosticInput(parsed.data.input),
      message: redact(parsed.data.message),
    };
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(JSON.stringify(submission)),
    );
    const signature = [...new Uint8Array(digest)]
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
    await this.lifecycle.start();
    if (this.activeAgent) {
      if (
        this.activeAgent.id === id &&
        this.activeAgent.signature === signature
      )
        return this.activeAgent.promise;
      return {
        error:
          this.activeAgent.id === id
            ? "This request ID was already used with different evidence."
            : "Another agent turn is in progress; no additional inference was started.",
      };
    }
    const controller = new AbortController();
    const promise = this.executeAgentSubmission(
      submission,
      signature,
      controller.signal,
    );
    this.activeAgent = { id, signature, controller, promise, started: false };
    try {
      return await promise;
    } finally {
      if (this.activeAgent?.promise === promise) this.activeAgent = undefined;
    }
  }

  private async executeAgentSubmission(
    submission: { input: DiagnosticInput; id: string; message: string },
    signature: string,
    signal: AbortSignal,
  ): Promise<AgentSubmissionResult> {
    const prepared = await this.ctx.blockConcurrencyWhile<
      | AgentSubmissionResult
      | {
          state: SessionState;
          provider: ConversationProvider;
          candidateProvider: CandidateProvider | undefined;
          operation: string;
        }
    >(async () => {
      const state = await this.readState();
      const receipts =
        (await this.ctx.storage.get<AgentReceipt[]>("agentReceipts")) ?? [];
      const receipt = receipts.find((entry) => entry.id === submission.id);
      if (receipt) {
        if (receipt.signature !== signature)
          return {
            error: "This request ID was already used with different evidence.",
          };
        const previous = state.agentTurns?.find(
          (turn) => turn.id === submission.id,
        );
        if (previous) return { turn: previous };
        if (receipt.status === "pending")
          return {
            error:
              "This agent attempt was interrupted. Reset before more inference; no retry inference was started.",
          };
        return {
          error:
            "This agent attempt failed or was interrupted. No retry inference was started; use a new request ID or reset.",
        };
      }
      if (state.turns.some((turn) => turn.id === submission.id))
        return {
          error: "This request ID belongs to a deterministic diagnostic.",
        };
      if (receipts.some((entry) => entry.status === "pending"))
        return {
          error:
            "An interrupted agent attempt remains pending. Reset before starting more inference.",
        };
      if (state.turns.length + receipts.length >= 10)
        return {
          error:
            "This session has reached ten diagnostic/agent attempts. Reset it to start again.",
        };
      try {
        const provider = this.conversationProvider();
        const candidateProvider = this.candidateProvider();
        const denied = await this.inferencePermission();
        if (denied) {
          console.warn({
            event: "agent_access_rejected",
            turnId: submission.id,
            revision: this.env.REVISION,
            status: denied.status,
          });
          return denied;
        }
        const operation = crypto.randomUUID();
        await this.saveState(state);
        await this.ctx.storage.put("lastInferenceAttempt", Date.now());
        await this.ctx.storage.put("agentReceipts", [
          ...receipts,
          { id: submission.id, signature, operation, status: "pending" },
        ]);
        return { state, provider, candidateProvider, operation };
      } catch (error) {
        if (error instanceof InputError) return { error: error.message };
        throw error;
      }
    });
    if ("error" in prepared) return prepared;
    if ("turn" in prepared) return { turn: prepared.turn };
    if (this.activeAgent?.signature === signature)
      this.activeAgent.started = true;
    try {
      const budgeted = budgetedProviders(
        prepared.provider,
        prepared.candidateProvider,
        this.controls(),
        submission.id,
      );
      // Network inference must not hold blockConcurrencyWhile's short critical section.
      const turn = await runAgentTurn(
        budgeted.provider,
        submission,
        prepared.state,
        signal,
        budgeted.candidate,
      );
      return await this.ctx.blockConcurrencyWhile(async () => {
        const state = await this.readState();
        const receipts =
          (await this.ctx.storage.get<AgentReceipt[]>("agentReceipts")) ?? [];
        if (
          !receipts.some(
            (entry) =>
              entry.operation === prepared.operation &&
              entry.status === "pending",
          )
        )
          return {
            error:
              "The session was reset or expired; the agent result was not saved.",
          };
        await this.saveState({
          ...state,
          agentTurns: [...(state.agentTurns ?? []), turn],
        });
        await this.ctx.storage.put(
          "agentReceipts",
          receipts.map((entry) =>
            entry.operation === prepared.operation
              ? { ...entry, status: "completed" }
              : entry,
          ),
        );
        console.log({
          event: "agent_turn_completed",
          turnId: turn.id,
          revision: this.env.REVISION,
          issueClass: turn.report.issueClass,
          disposition: turn.report.disposition,
        });
        return { turn };
      });
    } catch (error) {
      await this.ctx.blockConcurrencyWhile(async () => {
        const receipts =
          await this.ctx.storage.get<AgentReceipt[]>("agentReceipts");
        if (receipts)
          await this.ctx.storage.put(
            "agentReceipts",
            receipts.map((entry) =>
              entry.operation === prepared.operation
                ? { ...entry, status: "failed" }
                : entry,
            ),
          );
      });
      console.warn({
        event: "agent_turn_failed",
        turnId: submission.id,
        revision: this.env.REVISION,
        errorType: error instanceof Error ? error.name : "unknown",
      });
      return {
        ...(error instanceof DemoControlError ? error.failure : {}),
        error:
          error instanceof InputError
            ? error.message
            : "Agent execution failed; no completed turn was saved.",
      };
    }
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
      const receipts =
        (await this.ctx.storage.get<AgentReceipt[]>("agentReceipts")) ?? [];
      if (receipts.some((entry) => entry.id === id))
        return { error: "This request ID belongs to an agent attempt." };
      const previous = state.turns.find((turn) => turn.id === id);
      if (previous) {
        if (JSON.stringify(previous.input) !== JSON.stringify(input)) {
          return {
            error: "This request ID was already used with different evidence.",
          };
        }
        return { turn: previous };
      }
      if (state.turns.length + receipts.length >= 10)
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
      await this.saveState({ ...state, turns: [...state.turns, turn] });
      return { turn };
    });
    return result;
  }

  async reset(): Promise<void> {
    this.activeAgent?.controller.abort();
    await this.lifecycle.start();
    await this.ctx.blockConcurrencyWhile(async () => {
      const task = await this.ctx.storage.get<string>("expiryTask");
      if (task) await this.scheduler.cancel(task);
      await this.ctx.storage.delete([
        "session",
        "expiryTask",
        "agentReceipts",
        "inferenceChallenge",
        "inferenceVerifiedUntil",
        "lastInferenceAttempt",
      ]);
    });
  }
}
