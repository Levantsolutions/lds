/**
 * The relay's account checks and metering, around each model call.
 *
 * begin(): in one transaction, with the user's wallet row locked so two
 * requests at once can't spend the same money —
 *   1. the account is active and, while the owner charges for plans, has a
 *      hosted plan that serves (trialing until the trial ends, active,
 *      past_due during Stripe's retry window; never unpaid or canceled).
 *      While plans are free, any active account is served;
 *   2. the per-user rate limit (a token bucket);
 *   3. money: during the trial, this month's free allowance and today's cap
 *      first, then prepaid credit; after it, prepaid credit;
 *   4. a hold for the most this request can cost (see costCeiling in
 *      delegate.ts). When the full amount isn't free, a smaller hold that still
 *      covers the calls that always run is taken, and the optional extra pass
 *      is skipped. The request never spends more than its hold.
 *
 * finish(): records the usage row (metadata only), settles the hold and, for
 * prepaid credit, writes the ledger row and the new balance, in one
 * transaction. The customer pays only for a request that succeeded; a failed
 * one is recorded at $0.
 *
 * A hold that is never settled (the function was killed) stops counting when
 * it expires, so no money stays stuck.
 *
 * Money is in micro-dollars (1 = $0.000001).
 */
import type { Db, Queryable } from "./db";
import { RelayError } from "./errors";

export interface AccountConfig {
  /**
   * Free AI usage per calendar month (UTC) during the trial. Default $0: the
   * trial makes the service free, but AI usage is always paid by the customer
   * (prepaid credit, or their own AI key). Kept as a setting for promotions.
   */
  trialMonthlyMicros: number;
  /** Free AI usage per day (UTC) during the trial, when there is a monthly allowance. */
  trialDailyMicros: number;
  /**
   * When given, the allowance comes from the owner's pricing settings (the
   * admin area), read per request, instead of the two numbers above.
   */
  allowance?: () => Promise<{ monthlyMicros: number; dailyMicros: number }>;
  /**
   * Whether the owner charges for plans (admin area → Plans). Off: any active
   * account is served, and the free-usage promotion applies to everyone. When
   * not given, plans are charged for (the original behaviour, used by tests).
   */
  charging?: () => Promise<boolean>;
  /** Requests per minute per user, refilled continuously. */
  ratePerMinute: number;
  /** Requests allowed in a burst. */
  rateBurst: number;
  /** A hold not settled within this time no longer reserves money. Longer than any request can run. */
  holdTtlMs: number;
}

function int(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

/** Like int, but 0 is a valid setting. */
function whole(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return value !== undefined && value !== "" && Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

export function loadAccountConfig(env: Record<string, string | undefined> = process.env): AccountConfig {
  return {
    trialMonthlyMicros: whole(env.LESSUSAGE_TRIAL_MONTHLY_MICROS, 0),
    trialDailyMicros: whole(env.LESSUSAGE_TRIAL_DAILY_MICROS, 1_000_000),
    ratePerMinute: int(env.LESSUSAGE_RATE_PER_MINUTE, 30),
    rateBurst: int(env.LESSUSAGE_RATE_BURST, 10),
    holdTtlMs: int(env.LESSUSAGE_HOLD_TTL_MS, 120_000),
  };
}

export type Funding = "wallet" | "trial";

export interface Reservation {
  holdId: string;
  userId: string;
  funding: Funding;
  /** The most this request may be charged. */
  amountMicros: number;
}

export interface HoldRequest {
  /** What the calls that always run can cost. Below this, the request is refused. */
  minMicros: number;
  /** Including the optional extra pass. Taken when it is free. */
  maxMicros: number;
}

/** One usage_events row: metadata only. */
export interface UsageRecord {
  apiKeyId: string | null;
  mode: "bulk_read" | "code_write";
  provider: string;
  model: string | null;
  status: number;
  errorCode: string | null;
  inputUnits: number;
  outputUnits: number;
  thinkingUnits: number;
  chunks: number;
  calls: number;
  providerCostMicros: number;
  /** What the customer is charged. Never more than the hold. */
  costMicros: number;
  estimatedCost: boolean;
  durationMs: number;
  promptVersion: string;
}

export interface Accounts {
  begin(userId: string, hold: HoldRequest): Promise<Reservation>;
  finish(reservation: Reservation, usage: UsageRecord): Promise<void>;
}

const SERVING = new Set(["trialing", "active", "past_due"]);

const MESSAGES = {
  suspended:
    "This Less Usage account is suspended, so your coding tool is working as usual, without the savings. Contact Less Usage support from your account page to find out why.",
  trialMonth:
    "You've used this month's free AI allowance, so your coding tool is working as usual, without the savings. Add prepaid credit in your Less Usage account to keep saving tokens now, or wait for next month's allowance.",
  trialDay:
    "You've used today's free AI allowance, so your coding tool is working as usual, without the savings. It renews tomorrow, or add prepaid credit in your Less Usage account to keep saving tokens now.",
};

const num = (v: string | number | null | undefined) => Number(v ?? 0);

export function createAccounts(db: Db, cfg: AccountConfig): Accounts {
  async function rateLimit(q: Queryable, userId: string): Promise<void> {
    const key = `delegate:${userId}`;
    await q.query("INSERT INTO rate_limits (key, tokens) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING", [key, cfg.rateBurst]);
    const { rows } = await q.query<{ tokens: number; elapsed: number }>(
      "SELECT tokens, EXTRACT(EPOCH FROM clock_timestamp() - updated_at)::float8 AS elapsed FROM rate_limits WHERE key = $1 FOR UPDATE",
      [key],
    );
    const row = rows[0]!;
    const available = Math.min(cfg.rateBurst, row.tokens + Math.max(0, row.elapsed) * (cfg.ratePerMinute / 60));
    if (available < 1) throw new RelayError("rate_limited");
    await q.query("UPDATE rate_limits SET tokens = $2, updated_at = clock_timestamp() WHERE key = $1", [key, available - 1]);
  }

  /** Trial usage this month and today, and what open trial holds reserve. */
  async function trialUse(q: Queryable, userId: string): Promise<{ month: number; day: number; held: number }> {
    const { rows } = await q.query<{ month: string; day: string; held: string }>(
      `SELECT
         COALESCE(SUM(cost_micros), 0) AS month,
         COALESCE(SUM(cost_micros) FILTER (WHERE ts >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'), 0) AS day,
         (SELECT COALESCE(SUM(amount_micros), 0) FROM wallet_holds
           WHERE user_id = $1 AND funding = 'trial' AND settled_at IS NULL AND expires_at > now()) AS held
       FROM usage_events
       WHERE user_id = $1 AND funding = 'trial' AND ts >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`,
      [userId],
    );
    const r = rows[0]!;
    return { month: num(r.month), day: num(r.day), held: num(r.held) };
  }

  async function walletHeld(q: Queryable, userId: string): Promise<number> {
    const { rows } = await q.query<{ held: string }>(
      "SELECT COALESCE(SUM(amount_micros), 0) AS held FROM wallet_holds WHERE user_id = $1 AND funding = 'wallet' AND settled_at IS NULL AND expires_at > now()",
      [userId],
    );
    return num(rows[0]!.held);
  }

  return {
    async begin(userId, hold) {
      const need = Math.max(1, Math.ceil(hold.minMicros));
      const want = Math.max(need, Math.ceil(hold.maxMicros));
      return db.tx(async (q) => {
        // The wallet row is the per-user lock for everything below.
        await q.query("INSERT INTO wallets (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING", [userId]);
        const { rows: w } = await q.query<{ balance_micros: string; status: string }>(
          "SELECT w.balance_micros, u.status FROM wallets w JOIN users u ON u.id = w.user_id WHERE w.user_id = $1 FOR UPDATE OF w",
          [userId],
        );
        const account = w[0];
        if (!account) throw new RelayError("unauthorized");
        if (account.status !== "active") throw new RelayError("unauthorized", MESSAGES.suspended);

        const charging = cfg.charging ? await cfg.charging() : true;
        let trialing = false;
        if (charging) {
          const { rows: subs } = await q.query<{ status: string; trial_active: boolean }>(
            "SELECT status, (trial_ends_at IS NULL OR trial_ends_at > now()) AS trial_active FROM subscriptions WHERE user_id = $1 AND plan = 'hosted'",
            [userId],
          );
          const sub = subs[0];
          if (!sub || !SERVING.has(sub.status) || (sub.status === "trialing" && !sub.trial_active)) throw new RelayError("subscription_inactive");
          trialing = sub.status === "trialing";
        }

        await rateLimit(q, userId);

        // Money that is only reserved by requests still running isn't spent:
        // when that is all that stands in the way, the answer is "busy, try
        // again in a minute", not "you've run out".
        let busy = false;
        let trialMessage: string | undefined;
        let choice: { funding: Funding; room: number } | null = null;
        const allow = cfg.allowance ? await cfg.allowance() : { monthlyMicros: cfg.trialMonthlyMicros, dailyMicros: cfg.trialDailyMicros };
        // The free-usage promotion: during a plan's trial, or for everyone while plans are free.
        if ((trialing || !charging) && allow.monthlyMicros > 0) {
          const t = await trialUse(q, userId);
          const unspent = Math.min(allow.monthlyMicros - t.month, (allow.dailyMicros || allow.monthlyMicros) - t.day);
          if (unspent - t.held >= need) choice = { funding: "trial", room: unspent - t.held };
          else if (unspent >= need) busy = true;
          else trialMessage = allow.monthlyMicros - t.month < need ? MESSAGES.trialMonth : MESSAGES.trialDay;
        }
        if (!choice) {
          const balance = num(account.balance_micros);
          const held = await walletHeld(q, userId);
          if (balance - held >= need) choice = { funding: "wallet", room: balance - held };
          else if (balance >= need) busy = true;
        }
        if (!choice) throw busy ? new RelayError("rate_limited") : new RelayError("insufficient_balance", trialMessage);

        const amount = Math.min(want, choice.room);
        const { rows: h } = await q.query<{ id: string }>(
          "INSERT INTO wallet_holds (user_id, funding, amount_micros, expires_at) VALUES ($1, $2, $3, now() + make_interval(secs => $4)) RETURNING id",
          [userId, choice.funding, amount, cfg.holdTtlMs / 1000],
        );
        return { holdId: h[0]!.id, userId, funding: choice.funding, amountMicros: amount };
      });
    },

    async finish(r, u) {
      const cost = Math.min(r.amountMicros, Math.max(0, Math.ceil(u.costMicros)));
      await db.tx(async (q) => {
        const { rows } = await q.query<{ id: string }>(
          `INSERT INTO usage_events (user_id, api_key_id, mode, provider, model, status, error_code, funding,
             input_units, output_units, thinking_units, chunks, calls, provider_cost_micros, cost_micros, estimated_cost, duration_ms, prompt_version)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18) RETURNING id`,
          [
            r.userId, u.apiKeyId, u.mode, u.provider, u.model, u.status, u.errorCode, r.funding,
            u.inputUnits, u.outputUnits, u.thinkingUnits, u.chunks, u.calls, Math.round(u.providerCostMicros), cost, u.estimatedCost, Math.round(u.durationMs), u.promptVersion,
          ],
        );
        await q.query("UPDATE wallet_holds SET settled_at = now() WHERE id = $1 AND settled_at IS NULL", [r.holdId]);
        if (r.funding === "wallet" && cost > 0) {
          await q.query("INSERT INTO credits (user_id, delta_micros, kind, ref) VALUES ($1, $2, 'usage', $3)", [r.userId, -cost, `usage:${rows[0]!.id}`]);
          await q.query("UPDATE wallets SET balance_micros = balance_micros - $2, updated_at = now() WHERE user_id = $1", [r.userId, cost]);
        }
      });
    },
  };
}
