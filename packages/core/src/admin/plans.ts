/**
 * Plans: the owner (or anyone given pricing.manage) switches charging for
 * plans on and off, and creates, edits and retires plans. Off means Less Usage
 * is free; customers pay only for AI work through Less Usage.
 *
 * Saving makes Stripe charge each offered plan's saved price (a new Stripe
 * price when it changed; existing subscribers keep the price they signed up
 * at). If Stripe refuses, nothing is saved, so the website never shows a price
 * Stripe doesn't charge. The first offered plan is also the one the rest of the
 * service treats as "the plan" (sign-up trial, website wording).
 */
import { json } from "../http";
import { PLAN_LIMITS, PlansError, defaultPlan, loadPlans, planLookupKey, savePlans, validatePlans, type PlanSettings } from "../plans";
import { loadPricing, savePricing } from "../pricing-settings";
import { BadInput, type Ctx, type Route } from "./router";

async function getPlans(c: Ctx): Promise<Response> {
  const settings = await loadPlans(c.db, { fresh: true });
  const { rows } = await c.db.query<{ updated_at: Date; email: string | null }>(
    "SELECT s.updated_at, u.email FROM app_settings s LEFT JOIN users u ON u.id = s.updated_by WHERE s.key = 'plans'",
  );
  const subscribers = await c.db.query<{ price_plan: string | null; n: number }>(
    "SELECT COALESCE(price_plan, 'standard') AS price_plan, count(*)::int AS n FROM subscriptions WHERE plan = 'hosted' AND status IN ('trialing', 'active', 'past_due') GROUP BY 1",
  );
  return json(200, {
    settings,
    limits: PLAN_LIMITS,
    updated_at: rows[0]?.updated_at ?? null,
    updated_by: rows[0]?.email ?? null,
    stripe: Boolean(c.deps.stripe?.setPlanPrice),
    /** Live subscriptions per plan, so the owner sees who a change affects. */
    subscribers: Object.fromEntries(subscribers.rows.map((r) => [r.price_plan, r.n])),
  });
}

async function setPlans(c: Ctx): Promise<Response> {
  let next: PlanSettings;
  try {
    next = validatePlans(c.body);
  } catch (err) {
    throw new BadInput(err instanceof PlansError ? err.message : "Check the plans and try again.");
  }
  const before = await loadPlans(c.db, { fresh: true });
  // A plan's code names its Stripe price, so it can't be reused for a different plan later.
  for (const p of before.plans) {
    if (!next.plans.some((n) => n.id === p.id)) {
      const { rows } = await c.db.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM subscriptions WHERE plan = 'hosted' AND COALESCE(price_plan, 'standard') = $1 AND status IN ('trialing', 'active', 'past_due')",
        [p.id],
      );
      if ((rows[0]?.n ?? 0) > 0) throw new BadInput(`“${p.name}” has customers on it, so it can't be deleted. Stop offering it instead.`);
    }
  }
  const prices: Record<string, string> = {};
  let note: string | null = null;
  if (c.deps.stripe?.setPlanPrice) {
    try {
      for (const p of next.plans.filter((p) => p.active)) {
        prices[p.id] = await c.deps.stripe.setPlanPrice(p.monthly_price_cents, { lookupKey: planLookupKey(p.id), name: p.name });
      }
    } catch {
      return json(502, { error: { code: "stripe_failed", message: "Stripe didn't accept a price, so nothing was changed. Try again in a minute." } });
    }
  } else {
    note = "Payments aren't switched on yet, so Stripe will use these prices once they are.";
  }
  await savePlans(c.db, next, c.staff.userId);
  // The rest of the service reads "the plan" (sign-up trial, website wording) from Pricing.
  const first = defaultPlan(next);
  if (first) {
    const pricing = await loadPricing(c.db, { fresh: true });
    if (pricing.monthly_price_cents !== first.monthly_price_cents || pricing.trial_days !== first.trial_days) {
      await savePricing(c.db, { ...pricing, monthly_price_cents: first.monthly_price_cents, trial_days: first.trial_days }, c.staff.userId);
    }
  }
  await c.audit("plans.change", null, {
    charging: before.charging === next.charging ? next.charging : { from: before.charging, to: next.charging },
    plans: next.plans.map((p) => ({ id: p.id, price_cents: p.monthly_price_cents, trial_days: p.trial_days, active: p.active })),
    stripe_prices: prices,
  });
  return json(200, { ok: true, settings: next, note });
}

export const planRoutes: Route[] = [
  { method: "GET", path: "/plans", perm: ["pricing.manage", "finance.view"], handler: getPlans },
  { method: "POST", path: "/plans", perm: "pricing.manage", handler: setPlans },
];
