/**
 * AI usage pricing: the owner (or anyone given pricing.manage) changes the
 * usage margin, top-up limits and the free-AI-usage promotion here. The plans,
 * their prices and trials, and whether they're charged for at all, are on the
 * Plans page (admin/plans.ts); the first offered plan's price and trial are
 * also kept here, in step. Every page and the relay read these within two
 * minutes; nothing needs a code change.
 *
 * A new monthly price is also set up in Stripe for new subscriptions; existing
 * subscribers keep the price they signed up at (Stripe's rule).
 */
import { json } from "../http";
import { defaultPlan, loadPlans, savePlans } from "../plans";
import { PRICING_LIMITS, PricingError, loadPricing, savePricing, validatePricing, type Pricing } from "../pricing-settings";
import { BadInput, type Ctx, type Route } from "./router";

async function getPricing(c: Ctx): Promise<Response> {
  const pricing = await loadPricing(c.db, { fresh: true });
  const { rows } = await c.db.query<{ updated_at: Date; email: string | null }>(
    "SELECT s.updated_at, u.email FROM app_settings s LEFT JOIN users u ON u.id = s.updated_by WHERE s.key = 'pricing'",
  );
  let stripePriceCents: number | null = null;
  try {
    stripePriceCents = (await c.deps.stripe?.getPlanPrice?.()) ?? null;
  } catch {
    // Shown as unknown; saving still sets it.
  }
  return json(200, {
    pricing,
    limits: PRICING_LIMITS,
    updated_at: rows[0]?.updated_at ?? null,
    updated_by: rows[0]?.email ?? null,
    stripe: Boolean(c.deps.stripe?.setPlanPrice),
    /** What Stripe charges new subscriptions now; the page warns when it differs from the saved price. */
    stripe_price_cents: stripePriceCents,
  });
}

async function setPricing(c: Ctx): Promise<Response> {
  let next: Pricing;
  try {
    next = validatePricing(c.body);
  } catch (err) {
    throw new BadInput(err instanceof PricingError ? err.message : "Check the values and try again.");
  }
  const before = await loadPricing(c.db, { fresh: true });
  let stripePrice: string | null = null;
  let stripeNote: string | null = null;
  // Every save makes Stripe charge the saved price (nothing happens when it already does),
  // so the website and checkout always agree.
  if (c.deps.stripe?.setPlanPrice) {
    try {
      stripePrice = await c.deps.stripe.setPlanPrice(next.monthly_price_cents);
    } catch {
      // Nothing is saved: the website must not show a price that Stripe doesn't charge.
      return json(502, { error: { code: "stripe_failed", message: "Stripe didn't accept the price, so nothing was changed. Try again in a minute." } });
    }
  } else if (next.monthly_price_cents !== before.monthly_price_cents) {
    stripeNote = "Payments aren't switched on yet, so Stripe will use the new price once they are.";
  }
  await savePricing(c.db, next, c.staff.userId);
  // The first offered plan on the Plans page is the same plan: keep the two in step.
  const plans = await loadPlans(c.db, { fresh: true });
  const first = defaultPlan(plans);
  if (first && (first.monthly_price_cents !== next.monthly_price_cents || first.trial_days !== next.trial_days)) {
    await savePlans(
      c.db,
      { ...plans, plans: plans.plans.map((p) => (p.id === first.id ? { ...p, monthly_price_cents: next.monthly_price_cents, trial_days: next.trial_days } : p)) },
      c.staff.userId,
    );
  }
  const changed = Object.fromEntries(
    (Object.keys(next) as (keyof Pricing)[]).filter((k) => next[k] !== before[k]).map((k) => [k, { from: before[k], to: next[k] }]),
  );
  await c.audit("pricing.change", null, { changed, stripe_price: stripePrice });
  return json(200, { ok: true, pricing: next, note: stripeNote });
}

export const pricingRoutes: Route[] = [
  { method: "GET", path: "/pricing", perm: ["pricing.manage", "finance.view"], handler: getPricing },
  { method: "POST", path: "/pricing", perm: "pricing.manage", handler: setPricing },
];
