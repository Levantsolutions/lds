/**
 * Prices and promotions as set on the admin area's Plans and AI usage pricing pages.
 * Pages never write a price themselves: they take it from here, so a change
 * there shows everywhere without touching code.
 *
 * Wording on a page can carry placeholders, filled in from the settings:
 *   {trial}       "3 months" (or "45 days")      {trial_adj}  "3-month" (or "45-day")
 *   {price}       "$3"                           {topup_min}  "$5"
 *   {topup_max}   "$500"                         {margin}     "25%"
 *   {free_usage}  "$3" (free AI usage per month during the trial)
 *   {usage_price} "the AI provider’s price, nothing added" (margin 0%), or "the AI provider’s price, nothing added"
 * An element with data-tpl="…" gets its text from that template.
 */
export interface Pricing {
  trial_days: number;
  monthly_price_cents: number;
  trial_free_usage_monthly_cents: number;
  trial_free_usage_daily_cents: number;
  topup_min_cents: number;
  topup_max_cents: number;
  usage_margin_percent: number;
}

/** Used only until the settings arrive (the same as the server's defaults). */
export const FALLBACK_PRICING: Pricing = {
  trial_days: 90,
  monthly_price_cents: 300,
  trial_free_usage_monthly_cents: 0,
  trial_free_usage_daily_cents: 100,
  topup_min_cents: 500,
  topup_max_cents: 50_000,
  usage_margin_percent: 0,
};

/** "$3", "$2.50". */
export function dollars(cents: number): string {
  return cents % 100 === 0 ? `$${cents / 100}` : `$${(cents / 100).toFixed(2)}`;
}

/** "3 months", "1 month", "45 days", "1 day". */
export function trialLength(days: number): string {
  if (days >= 30 && days % 30 === 0) {
    const m = days / 30;
    return `${m} month${m === 1 ? "" : "s"}`;
  }
  return `${days} day${days === 1 ? "" : "s"}`;
}

/** "3-month", "45-day". */
export function trialAdjective(days: number): string {
  return trialLength(days).replace(/ (month|day)s?$/, "-$1");
}

export const hasTrial = (p: Pricing) => p.trial_days > 0;
export const hasFreeUsage = (p: Pricing) => p.trial_free_usage_monthly_cents > 0;

export function fillTemplate(text: string, p: Pricing): string {
  const values: Record<string, string> = {
    trial: trialLength(p.trial_days),
    trial_adj: trialAdjective(p.trial_days),
    price: dollars(p.monthly_price_cents),
    topup_min: dollars(p.topup_min_cents),
    topup_max: dollars(p.topup_max_cents),
    margin: `${p.usage_margin_percent}%`,
    free_usage: dollars(p.trial_free_usage_monthly_cents),
    usage_price: usagePrice(p),
  };
  return text.replace(/\{([a-z_]+)\}/g, (m, k: string) => values[k] ?? m);
}

/** Fills every element with data-tpl under `root`. */
export function applyPricing(p: Pricing, root: ParentNode = document): void {
  for (const el of root.querySelectorAll<HTMLElement>("[data-tpl]")) el.textContent = fillTemplate(el.dataset.tpl!, p);
  // Wording that only makes sense while there is a free trial.
  for (const el of root.querySelectorAll<HTMLElement>("[data-if-trial]")) el.hidden = !hasTrial(p);
}

/** What AI work through Less Usage costs: at cost while the margin is 0, otherwise the provider's price plus the margin. */
export function usagePrice(p: Pricing): string {
  return p.usage_margin_percent > 0 ? `the AI provider’s price + ${p.usage_margin_percent}%` : "the AI provider’s price, nothing added";
}

/** One plain sentence about how AI usage is paid for, used on several pages. */
export function usageSentence(p: Pricing): string {
  return `AI usage is paid as you go: from prepaid credit at ${usagePrice(p)}, or with your own AI key, billed by your provider directly.`;
}

/** One of the owner's plans (admin area → Plans). */
export interface PlanDef {
  id: string;
  name: string;
  description: string;
  monthly_price_cents: number;
  trial_days: number;
  features: string[];
  active: boolean;
}

/** Whether Less Usage charges for plans, and the plans on offer. */
export interface Plans {
  charging: boolean;
  plans: PlanDef[];
}

/** Less Usage is free right now: no plan to pay for, only AI work through Less Usage. */
export function isFree(x: { plans?: Plans }): boolean {
  return x.plans ? !x.plans.charging : false;
}

/**
 * Shows or hides wording that depends on whether Less Usage is free:
 * data-if-free shows only while it's free, data-if-paid only while plans are charged for.
 */
export function applyPlanMode(free: boolean, root: ParentNode = document): void {
  for (const el of root.querySelectorAll<HTMLElement>("[data-if-free]")) el.hidden = !free;
  for (const el of root.querySelectorAll<HTMLElement>("[data-if-paid]")) el.hidden = free;
}

/** The settings that came with /api/me (or the fallback while they load). */
export function pricingOf(me: { pricing?: Pricing }): Pricing {
  return me.pricing ?? FALLBACK_PRICING;
}
