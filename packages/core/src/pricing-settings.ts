/**
 * Prices and promotions, set by the owner on the admin area's "Pricing &
 * promotions" page and read by every part of the service: sign-up (trial
 * length), the relay (free AI usage during the trial, if any), checkout
 * (plan price, top-up limits) and the website text.
 *
 * Kept in app_settings; read through a short cache so a change shows within
 * a minute everywhere, without a deploy.
 */
import type { Db, Queryable } from "./db";

export interface Pricing {
  /** Length of the free trial of the service, in days (0 = no trial). */
  trial_days: number;
  /** The plan's monthly price after the trial, in US cents. */
  monthly_price_cents: number;
  /** Free AI usage included each month during the trial, in cents. 0 = none: customers pay for AI usage from day one. */
  trial_free_usage_monthly_cents: number;
  /** Most of that free usage per day, in cents. */
  trial_free_usage_daily_cents: number;
  /** Smallest prepaid credit top-up, in cents. */
  topup_min_cents: number;
  /** Largest prepaid credit top-up, in cents. */
  topup_max_cents: number;
  /** What customers pay for AI usage on top of the provider's price, in percent (25 = provider price + 25%). */
  usage_margin_percent: number;
}

export const DEFAULT_PRICING: Pricing = {
  trial_days: 90,
  monthly_price_cents: 300,
  trial_free_usage_monthly_cents: 0,
  trial_free_usage_daily_cents: 100,
  topup_min_cents: 500,
  topup_max_cents: 50_000,
  usage_margin_percent: 25,
};

/** The limits each setting must stay inside, with plain-English names for error messages. */
export const PRICING_LIMITS: Record<keyof Pricing, { min: number; max: number; label: string }> = {
  trial_days: { min: 0, max: 365, label: "The free trial length (days)" },
  monthly_price_cents: { min: 100, max: 100_000, label: "The monthly price" },
  trial_free_usage_monthly_cents: { min: 0, max: 10_000, label: "Free AI usage per month during the trial" },
  trial_free_usage_daily_cents: { min: 0, max: 10_000, label: "Free AI usage per day during the trial" },
  topup_min_cents: { min: 100, max: 50_000, label: "The smallest top-up" },
  topup_max_cents: { min: 500, max: 500_000, label: "The largest top-up" },
  usage_margin_percent: { min: 0, max: 200, label: "The usage margin" },
};

export class PricingError extends Error {}

/** Checks a full set of settings; throws PricingError with a plain-English message. */
export function validatePricing(input: Record<string, unknown>): Pricing {
  const out = { ...DEFAULT_PRICING };
  for (const [k, lim] of Object.entries(PRICING_LIMITS) as [keyof Pricing, (typeof PRICING_LIMITS)[keyof Pricing]][]) {
    const v = input[k];
    if (v === undefined) continue;
    if (typeof v !== "number" || !Number.isInteger(v) || v < lim.min || v > lim.max) {
      const cents = k.endsWith("_cents");
      const fmt = (n: number) => (cents ? `$${(n / 100).toFixed(2)}` : String(n));
      throw new PricingError(`${lim.label} must be between ${fmt(lim.min)} and ${fmt(lim.max)}${cents ? ", in whole cents" : ", a whole number"}.`);
    }
    out[k] = v;
  }
  if (out.topup_min_cents > out.topup_max_cents) throw new PricingError("The smallest top-up can't be more than the largest.");
  if (out.trial_free_usage_daily_cents > 0 && out.trial_free_usage_monthly_cents > 0 && out.trial_free_usage_daily_cents > out.trial_free_usage_monthly_cents) {
    throw new PricingError("Free AI usage per day can't be more than per month.");
  }
  return out;
}

const CACHE_MS = 30_000;
const cache = new WeakMap<object, { at: number; value: Pricing }>();

/** The current settings (defaults where the owner hasn't set anything), cached briefly. */
export async function loadPricing(db: Queryable, opts: { fresh?: boolean } = {}): Promise<Pricing> {
  const hit = cache.get(db);
  if (!opts.fresh && hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  let value = DEFAULT_PRICING;
  try {
    const { rows } = await db.query<{ value: Record<string, unknown> }>("SELECT value FROM app_settings WHERE key = 'pricing'");
    if (rows[0]) value = validatePricing({ ...DEFAULT_PRICING, ...rows[0].value });
  } catch {
    value = hit?.value ?? DEFAULT_PRICING; // a bad or unreadable row never stops the service
  }
  cache.set(db, { at: Date.now(), value });
  return value;
}

export async function savePricing(db: Db | Queryable, p: Pricing, actorId: string): Promise<void> {
  await db.query(
    `INSERT INTO app_settings (key, value, updated_at, updated_by) VALUES ('pricing', $1, now(), $2)
     ON CONFLICT (key) DO UPDATE SET value = $1, updated_at = now(), updated_by = $2`,
    [JSON.stringify(p), actorId],
  );
  cache.delete(db);
}

/** What the website and console show (all of it is public on the pricing page anyway). */
export function publicPricing(p: Pricing) {
  return { ...p };
}

/** Free AI usage during the trial, as the relay's account checks read it (0 = none). */
export function pricingAllowance(db: Queryable) {
  return async () => {
    const p = await loadPricing(db);
    return { monthlyMicros: p.trial_free_usage_monthly_cents * 10_000, dailyMicros: p.trial_free_usage_daily_cents * 10_000 };
  };
}

/** The usage margin as a fraction (0.25 = provider price + 25%). */
export function pricingMargin(db: Queryable) {
  return async () => (await loadPricing(db)).usage_margin_percent / 100;
}
