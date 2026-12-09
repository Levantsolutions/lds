/**
 * Plans, and the owner's switch for charging for them, set on the admin
 * area's "Plans" page.
 *
 * While charging is off (the default), Less Usage itself is free for everyone:
 * no trial, no subscription, no card. Customers pay only for AI work done
 * through Less Usage (prepaid credit); with their own AI key it costs nothing.
 *
 * While charging is on, new customers start the first offered plan's free
 * trial at sign-up (no card), and anyone without a live plan picks one on the
 * Billing page. Each plan has its own Stripe price.
 *
 * Kept in app_settings like the prices, read through a short cache, so a
 * change reaches every part of the service within a minute without a deploy.
 * A setting that can't be read counts as "not charging": nobody is ever
 * locked out by an unreadable row.
 */
import { PRICE_LOOKUP } from "./billing";
import type { Db, Queryable } from "./db";

export interface PlanDef {
  /** Fixed once made: lower-case letters, digits and dashes. Names the plan's Stripe price. */
  id: string;
  name: string;
  /** One line under the name. */
  description: string;
  monthly_price_cents: number;
  /** Free trial when a customer starts this plan for the first time (0 = none). */
  trial_days: number;
  /** What's included, one line each, shown on the website and the Billing page. */
  features: string[];
  /** Offered to customers. A plan that is no longer offered keeps its current subscribers. */
  active: boolean;
}

export interface PlanSettings {
  /** Off: Less Usage is free. On: customers need a live plan to use Less Usage's AI. */
  charging: boolean;
  plans: PlanDef[];
}

export const PLAN_LIMITS = {
  maxPlans: 6,
  name: 40,
  description: 160,
  feature: 90,
  maxFeatures: 8,
  price: { min: 100, max: 100_000 },
  trial: { min: 0, max: 365 },
};

export const DEFAULT_PLANS: PlanSettings = {
  charging: false,
  plans: [
    {
      id: "standard",
      name: "Standard",
      description: "Everything in Less Usage, for one person.",
      monthly_price_cents: 300,
      trial_days: 90,
      features: ["Every supported AI app", "Your own AI key, free of AI charges", "Usage and savings reports"],
      active: true,
    },
  ],
};

export class PlansError extends Error {}

const ID = /^[a-z0-9][a-z0-9-]{1,31}$/;
const clean = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max + 1) : "");

/** Checks a full set of plans; throws PlansError with a plain-English message. */
export function validatePlans(input: unknown): PlanSettings {
  const o = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  if (typeof o.charging !== "boolean") throw new PlansError("Choose whether to charge for plans.");
  if (!Array.isArray(o.plans)) throw new PlansError("The list of plans is missing.");
  if (o.plans.length > PLAN_LIMITS.maxPlans) throw new PlansError(`Keep it to ${PLAN_LIMITS.maxPlans} plans at most.`);
  const seen = new Set<string>();
  const plans: PlanDef[] = o.plans.map((raw, i) => {
    const p = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const n = `Plan ${i + 1}`;
    const id = typeof p.id === "string" ? p.id : "";
    if (!ID.test(id)) throw new PlansError(`${n}: its code must be 2 to 32 lower-case letters, digits or dashes.`);
    if (seen.has(id)) throw new PlansError(`Two plans have the code “${id}”.`);
    seen.add(id);
    const name = clean(p.name, PLAN_LIMITS.name);
    if (!name) throw new PlansError(`${n} needs a name.`);
    if (name.length > PLAN_LIMITS.name) throw new PlansError(`${n}: keep the name to ${PLAN_LIMITS.name} characters.`);
    const description = clean(p.description, PLAN_LIMITS.description);
    if (description.length > PLAN_LIMITS.description) throw new PlansError(`“${name}”: keep the description to ${PLAN_LIMITS.description} characters.`);
    const price = p.monthly_price_cents;
    if (typeof price !== "number" || !Number.isInteger(price) || price < PLAN_LIMITS.price.min || price > PLAN_LIMITS.price.max) {
      throw new PlansError(`“${name}”: the monthly price must be between $1.00 and $1,000.00, in whole cents.`);
    }
    const trial = p.trial_days;
    if (typeof trial !== "number" || !Number.isInteger(trial) || trial < PLAN_LIMITS.trial.min || trial > PLAN_LIMITS.trial.max) {
      throw new PlansError(`“${name}”: the free trial must be 0 to 365 days.`);
    }
    const features = (Array.isArray(p.features) ? p.features : []).map((f) => clean(f, PLAN_LIMITS.feature)).filter(Boolean);
    if (features.length > PLAN_LIMITS.maxFeatures) throw new PlansError(`“${name}”: list ${PLAN_LIMITS.maxFeatures} things at most.`);
    if (features.some((f) => f.length > PLAN_LIMITS.feature)) throw new PlansError(`“${name}”: keep each line to ${PLAN_LIMITS.feature} characters.`);
    return { id, name, description, monthly_price_cents: price, trial_days: trial, features, active: p.active !== false };
  });
  if (o.charging && !plans.some((p) => p.active)) throw new PlansError("To charge for plans, offer at least one plan.");
  return { charging: o.charging, plans };
}

/** The plan new customers start on: the first one offered. */
export function defaultPlan(s: PlanSettings): PlanDef | null {
  return s.plans.find((p) => p.active) ?? null;
}

/** The Stripe lookup key for a plan's price. "standard" keeps the original key, so existing subscriptions carry on. */
export function planLookupKey(id: string): string {
  return id === "standard" ? PRICE_LOOKUP.hosted : `lessusage_plan_${id}`;
}

const CACHE_MS = 30_000;
const cache = new WeakMap<object, { at: number; value: PlanSettings }>();

export async function loadPlans(db: Queryable, opts: { fresh?: boolean } = {}): Promise<PlanSettings> {
  const hit = cache.get(db);
  if (!opts.fresh && hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  let value = DEFAULT_PLANS;
  try {
    const { rows } = await db.query<{ value: unknown }>("SELECT value FROM app_settings WHERE key = 'plans'");
    if (rows[0]) value = validatePlans(rows[0].value);
  } catch {
    // Unreadable: free for everyone rather than locking anyone out.
    value = { ...(hit?.value ?? DEFAULT_PLANS), charging: hit?.value.charging ?? false };
  }
  cache.set(db, { at: Date.now(), value });
  return value;
}

export async function savePlans(db: Db | Queryable, s: PlanSettings, actorId: string): Promise<void> {
  await db.query(
    `INSERT INTO app_settings (key, value, updated_at, updated_by) VALUES ('plans', $1, now(), $2)
     ON CONFLICT (key) DO UPDATE SET value = $1, updated_at = now(), updated_by = $2`,
    [JSON.stringify(s), actorId],
  );
  cache.delete(db);
}

/** Whether Less Usage charges for plans right now, for the relay and the licence check. */
export function chargingSwitch(db: Queryable): () => Promise<boolean> {
  return async () => (await loadPlans(db)).charging;
}

/** What the website and console show: the switch and the plans on offer. */
export function publicPlans(s: PlanSettings) {
  return { charging: s.charging, plans: s.plans.filter((p) => p.active) };
}
