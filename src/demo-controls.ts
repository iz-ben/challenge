import { DurableObject } from "cloudflare:workers";
import { z } from "zod";
import { embeddingModel } from "./classifier";
import { conversationModel, maximumOutputTokens } from "./conversation";
import type { ControlFailure, ControlResult } from "./demo-control-error";

export const turnstileAction = "triage-session";
export const verificationDurationMs = 60 * 60 * 1000;
const tokenRetentionMs = 10 * 60 * 1000;
const dayMs = 24 * 60 * 60 * 1000;

export interface TurnstileConfiguration {
  TURNSTILE_SITE_KEY: string;
  TURNSTILE_HOSTNAME: string;
  TURNSTILE_SECRET_KEY?: string;
}
export interface BudgetLimits {
  requests: number;
  input: number;
  output: number;
  verification: number;
}
interface Ledger {
  day: number;
  requests: number;
  input: number;
  output: number;
  verification: number;
}
interface SeenToken {
  hash: string;
  expiresAt: number;
}
const reservationSchema = z
  .object({
    model: z.enum([embeddingModel, conversationModel]),
    input: z.number().int().positive().max(20000),
    output: z.number().int().nonnegative().max(maximumOutputTokens),
    turnId: z.uuid(),
  })
  .strict()
  .refine(
    (value) =>
      value.output ===
      (value.model === conversationModel ? maximumOutputTokens : 0),
  );
export type InferenceReservation = z.infer<typeof reservationSchema>;
const verificationSchema = z
  .object({
    success: z.literal(true),
    hostname: z.string(),
    action: z.literal(turnstileAction),
    cdata: z.uuid(),
    challenge_ts: z.iso.datetime(),
  })
  .loose();

export class DemoControls extends DurableObject<Env> {
  turnstileOptions(): TurnstileConfiguration {
    return this.env;
  }

  budgetLimits(): ControlResult<BudgetLimits> {
    const values = [
      this.env.DAILY_AI_REQUEST_LIMIT,
      this.env.DAILY_AI_INPUT_LIMIT,
      this.env.DAILY_AI_OUTPUT_LIMIT,
      this.env.DAILY_VERIFICATION_LIMIT,
    ];
    if (
      values.some(
        (value) =>
          !/^[1-9]\d*$/.test(value) ||
          !Number.isSafeInteger(Number(value)) ||
          Number(value) > 10000000,
      ) ||
      Number(this.env.DAILY_VERIFICATION_LIMIT) > 500
    )
      return { error: "Invalid demo budget configuration.", status: 503 };
    return {
      value: {
        requests: Number(values[0]),
        input: Number(values[1]),
        output: Number(values[2]),
        verification: Number(values[3]),
      },
    };
  }

  async publicConfiguration(): Promise<
    ControlResult<{ siteKey: string; hostname: string; action: string }>
  > {
    const options = this.turnstileOptions();
    if (
      !options.TURNSTILE_SITE_KEY ||
      !options.TURNSTILE_SECRET_KEY ||
      !/^[a-z0-9.-]+$/.test(options.TURNSTILE_HOSTNAME) ||
      /^[123]x0+(AA|AB|BB|FF)$/.test(options.TURNSTILE_SITE_KEY) ||
      /^[123]x0+AA$/.test(options.TURNSTILE_SECRET_KEY)
    )
      return {
        error:
          "Turnstile requires a real sitekey, secret, and exact demo hostname; dummy keys cannot authorize inference.",
        status: 503,
      };
    return {
      value: {
        siteKey: options.TURNSTILE_SITE_KEY,
        hostname: options.TURNSTILE_HOSTNAME,
        action: turnstileAction,
      },
    };
  }

  private async ledger(): Promise<Ledger> {
    const day = Math.floor(Date.now() / dayMs);
    const current = await this.ctx.storage.get<Ledger>("ledger");
    return current?.day === day
      ? current
      : { day, requests: 0, input: 0, output: 0, verification: 0 };
  }

  private rejected(turnId?: string): ControlFailure {
    console.warn({
      event: "demo_budget_rejected",
      revision: this.env.REVISION,
      ...(turnId ? { turnId } : {}),
      scope: turnId ? "inference" : "verification",
    });
    return {
      error: "The demo's daily allowance is exhausted. Try after 00:00 UTC.",
      status: 429,
      retryAfterSeconds: Math.ceil(
        ((Math.floor(Date.now() / dayMs) + 1) * dayMs - Date.now()) / 1000,
      ),
    };
  }

  private async scheduleCleanup(tokens: SeenToken[] = []): Promise<void> {
    const existing = await this.ctx.storage.getAlarm();
    await this.ctx.storage.setAlarm(
      Math.min(
        existing && existing > Date.now() ? existing : Infinity,
        (Math.floor(Date.now() / dayMs) + 1) * dayMs,
        ...tokens.map((token) => token.expiresAt),
      ),
    );
  }

  async reserve(raw: InferenceReservation): Promise<ControlResult<Ledger>> {
    const parsed = reservationSchema.safeParse(raw);
    if (!parsed.success)
      return { error: "Invalid inference reservation.", status: 400 };
    const reservation = parsed.data;
    const configured = this.budgetLimits();
    if ("error" in configured) return configured;
    const limits = configured.value;
    return this.ctx.blockConcurrencyWhile(async () => {
      const ledger = await this.ledger();
      if (
        ledger.requests + 1 > limits.requests ||
        ledger.input + reservation.input > limits.input ||
        ledger.output + reservation.output > limits.output
      )
        return this.rejected(reservation.turnId);
      ledger.requests++;
      ledger.input += reservation.input;
      ledger.output += reservation.output;
      await this.ctx.storage.put("ledger", ledger);
      await this.scheduleCleanup();
      console.log({
        event:
          Math.max(
            ledger.requests / limits.requests,
            ledger.input / limits.input,
            ledger.output / limits.output,
          ) >= 0.8
            ? "demo_budget_near_limit"
            : "demo_budget_reserved",
        revision: this.env.REVISION,
        turnId: reservation.turnId,
        model: reservation.model,
        requests: ledger.requests,
        reservedInput: ledger.input,
        reservedOutput: ledger.output,
      });
      return { value: ledger };
    });
  }

  async verifyChallenge(
    token: string,
    challenge: string,
  ): Promise<ControlResult<true>> {
    if (
      !z.string().min(1).max(2048).safeParse(token).success ||
      !z.uuid().safeParse(challenge).success
    )
      return { error: "Supply a bounded Turnstile token.", status: 400 };
    const configuration = await this.publicConfiguration();
    if ("error" in configuration) return configuration;
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(token),
    );
    const hash = Array.from(new Uint8Array(digest), (value) =>
      value.toString(16).padStart(2, "0"),
    ).join("");
    const configured = this.budgetLimits();
    if ("error" in configured) return configured;
    const limits = configured.value;
    const claim = await this.ctx.blockConcurrencyWhile(async () => {
      const tokens =
        (await this.ctx.storage.get<SeenToken[]>("tokens"))?.filter(
          (entry) => entry.expiresAt > Date.now(),
        ) ?? [];
      // Siteverify redemption is eventually consistent; claim globally first.
      if (tokens.some((entry) => entry.hash === hash))
        return {
          error:
            "This Turnstile token was already submitted. Refresh the widget.",
          status: 403 as const,
        };
      const ledger = await this.ledger();
      if (ledger.verification >= limits.verification) return this.rejected();
      tokens.push({ hash, expiresAt: Date.now() + tokenRetentionMs });
      ledger.verification++;
      await this.ctx.storage.put({ ledger, tokens });
      await this.scheduleCleanup(tokens);
      return { value: true as const };
    });
    if ("error" in claim) return claim;
    try {
      const response = await fetch(
        "https://challenges.cloudflare.com/turnstile/v0/siteverify",
        {
          method: "POST",
          redirect: "manual",
          signal: AbortSignal.timeout(5000),
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            secret: this.turnstileOptions().TURNSTILE_SECRET_KEY,
            response: token,
          }),
        },
      );
      if (!response.ok)
        return { error: "Turnstile verification is unavailable.", status: 503 };
      const result = verificationSchema.safeParse(await response.json());
      if (
        !result.success ||
        result.data.hostname !== configuration.value.hostname ||
        result.data.cdata !== challenge ||
        Date.parse(result.data.challenge_ts) < Date.now() - 300000 ||
        Date.parse(result.data.challenge_ts) > Date.now() + 30000
      )
        return {
          error:
            "Turnstile verification failed or expired. Refresh the widget.",
          status: 403,
        };
      return { value: true };
    } catch (error) {
      console.warn({
        event: "turnstile_provider_failed",
        revision: this.env.REVISION,
        errorType: error instanceof Error ? error.name : "unknown",
      });
      return { error: "Turnstile verification is unavailable.", status: 503 };
    }
  }

  async alarm(): Promise<void> {
    await this.ctx.blockConcurrencyWhile(async () => {
      const tokens =
        (await this.ctx.storage.get<SeenToken[]>("tokens"))?.filter(
          (entry) => entry.expiresAt > Date.now(),
        ) ?? [];
      if (tokens.length) await this.ctx.storage.put("tokens", tokens);
      else await this.ctx.storage.delete("tokens");
      const ledger = await this.ctx.storage.get<Ledger>("ledger");
      if (ledger && ledger.day !== Math.floor(Date.now() / dayMs))
        await this.ctx.storage.delete("ledger");
      if (tokens.length || ledger?.day === Math.floor(Date.now() / dayMs))
        await this.scheduleCleanup(tokens);
    });
  }
}
