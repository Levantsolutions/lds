/**
 * Shared by the public pages: the published text from the admin area (home
 * page wording, announcement banner, menu links), and one cookie-free
 * page-view beacon.
 */
import { h, svg } from "./dom";
import { FALLBACK_PRICING, applyPlanMode, applyPricing, dollars, fillTemplate, hasFreeUsage, hasTrial, isFree, trialLength, type Plans, type Pricing } from "./pricing";

interface SiteData {
  header: { href: string; title: string }[];
  footer: { href: string; title: string }[];
  content: Record<string, string>;
  pricing?: Pricing;
  plans?: Plans;
  features?: Record<string, boolean>;
}

const safeLink = (href: string) => /^\/(?![/\\])/.test(href) || /^https:\/\//i.test(href);

export async function applySite(): Promise<void> {
  let s: SiteData;
  try {
    const res = await fetch("/api/site", { credentials: "omit" });
    if (!res.ok) return;
    s = (await res.json()) as SiteData;
  } catch {
    return; // the built-in wording stays
  }
  const pricing = s.pricing ?? FALLBACK_PRICING;
  // Text edited on the admin area may use the same {price}-style placeholders.
  for (const el of document.querySelectorAll<HTMLElement>("[data-content]")) {
    const v = s.content[el.dataset.content!];
    if (v) el.dataset.tpl = v;
  }
  applyPricing(pricing);
  for (const el of document.querySelectorAll<HTMLElement>("[data-content]")) {
    const v = s.content[el.dataset.content!];
    if (v) el.textContent = fillTemplate(v, pricing);
  }
  // The pages are written for "free"; plans switched on swaps the wording.
  // Owner switches: [data-feature-on] shows only while a feature is on, [data-feature-off] only while it's off.
  applyFeatures(s.features ?? {});
  const free = s.plans ? isFree(s) : true;
  applyPlanMode(free);
  pricingWording(pricing, free);
  if (!free && s.plans) planCards(s.plans, pricing);
  const banner = s.content["banner.text"];
  if (banner) {
    const tone = ["info", "good", "warn"].includes(s.content["banner.tone"] ?? "") ? s.content["banner.tone"] : "info";
    const link = s.content["banner.link"];
    const bar = h("div", { class: `announce announce-${tone}`, role: "note" }, h("div", { class: "wrap" }, link && safeLink(link) ? h("a", { href: link }, banner) : banner));
    document.body.prepend(bar);
  }
  const head = document.querySelector(".site-head");
  if (head && s.header.length) {
    const nav = h("nav", { class: "site-nav", "aria-label": "Pages" }, ...s.header.map((l) => h("a", { href: l.href }, l.title)));
    (head.querySelector(".head-links") ?? head.querySelector(".head-link"))?.before(nav);
  }
  const foot = document.querySelector(".site-foot");
  if (foot) {
    if (s.content["footer.text"]) {
      const t = foot.querySelector("[data-foot-text]") ?? foot;
      t.textContent = s.content["footer.text"];
    }
    if (s.footer.length) foot.append(h("nav", { class: "foot-nav", "aria-label": "More pages" }, ...s.footer.map((l) => h("a", { href: l.href }, l.title))));
  }
}

/** Shows or hides what an owner switch covers. A feature not listed counts as off. */
function applyFeatures(features: Record<string, boolean>): void {
  for (const el of document.querySelectorAll<HTMLElement>("[data-feature-on]")) el.hidden = features[el.dataset.featureOn!] !== true;
  for (const el of document.querySelectorAll<HTMLElement>("[data-feature-off]")) el.hidden = features[el.dataset.featureOff!] === true;
}

/** Sentences that change shape, not just numbers, with the settings. */
function pricingWording(p: Pricing, free: boolean): void {
  if (free) {
    // A monthly promotion: the first few dollars of AI work are on us.
    const promo = document.getElementById("price-free-usage");
    if (promo) promo.hidden = !hasFreeUsage(p);
    // "At cost" only while nothing is added to the AI provider's price.
    const atCost = p.usage_margin_percent === 0;
    const label = document.getElementById("price-ours");
    if (label && !atCost) label.textContent = "Pay as you go";
    const ours = document.getElementById("term-ours");
    if (ours) {
      ours.textContent = atCost ? "Use your own AI key, or ours at cost." : "Use your own AI key for free, or ours, pay as you go.";
      if (hasFreeUsage(p)) ours.textContent += fillTemplate(" The first {free_usage} of AI work each month is on us.", p);
    }
    return;
  }
  const trial = document.getElementById("term-trial");
  if (trial && !hasTrial(p)) trial.textContent = "No card needed to sign up.";
  const usage = document.getElementById("term-usage");
  if (usage && hasFreeUsage(p)) usage.textContent = fillTemplate("{free_usage} of AI work is included each month of the trial. Beyond that, prepaid credit ({usage_price}), or free with your own AI key.", p);
  const after = document.getElementById("term-after");
  if (after && !hasTrial(p)) after.textContent = fillTemplate("{price} a month. Cancel any time.", p);
  const title = document.querySelector<HTMLElement>('[data-content="home.trial_title"]');
  if (title && !hasTrial(p) && !title.dataset.tpl?.includes("{")) title.textContent = "Get started";
}

const check = () =>
  svg("svg", { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 2.2, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" }, svg("path", { d: "m5 12.5 4.5 4.5L19 7.5" }));

/** While plans are charged for: one card per plan on offer, as set on the admin area's Plans page. */
function planCards(plans: Plans, p: Pricing): void {
  const box = document.getElementById("plan-cards");
  if (!box || !plans.plans.length) return;
  const line = (text: string) => h("li", {}, check(), h("span", {}, text));
  box.replaceChildren(
    ...plans.plans.map((plan) =>
      h(
        "div",
        { class: "card card-pad price-card" },
        h("div", { class: "price-tag" }, plan.name),
        h("div", { class: "price-main" }, h("span", { class: "price" }, dollars(plan.monthly_price_cents)), " ", h("span", { class: "per" }, "a month")),
        plan.description ? h("p", { class: "price-desc" }, plan.description) : null,
        h(
          "ul",
          { class: "terms" },
          plan.trial_days > 0 ? line(`Free for the first ${trialLength(plan.trial_days)}. No card needed to start.`) : null,
          ...plan.features.map(line),
          line(fillTemplate("AI work: prepaid credit at {usage_price}, or free with your own AI key.", p)),
          line("Cancel any time from your account."),
        ),
        h("a", { class: "btn btn-primary", href: "#start" }, plan.trial_days > 0 ? "Start free" : "Start now"),
      ),
    ),
  );
  const fallback = document.getElementById("plan-fallback");
  if (fallback) fallback.hidden = true;
}

/** One page view: the path, the referring site, the time zone and screen width. No cookies or identifiers. */
export function countView(): void {
  try {
    if (navigator.doNotTrack === "1" || (navigator as { globalPrivacyControl?: boolean }).globalPrivacyControl) return;
    let first = false;
    try {
      first = !sessionStorage.getItem("lu.visit");
      sessionStorage.setItem("lu.visit", "1");
    } catch {
      first = true;
    }
    const body = JSON.stringify({
      p: location.pathname,
      r: first ? document.referrer : "",
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
      w: window.innerWidth,
      n: first,
    });
    void fetch("/api/collect", { method: "POST", keepalive: true, credentials: "omit", headers: { "content-type": "application/json" }, body }).catch(() => {});
  } catch {
    /* never get in the way of the page */
  }
}

/** Set at build time (scripts/build-site.mjs): the owner's sign-in page. */
declare const __OWNER_PATH__: string;

/**
 * Shift+A opens the owner's sign-in page. It does nothing while typing in a
 * box (so a capital A still types), or with Ctrl, Cmd or Alt held.
 */
export function ownerShortcut(): void {
  if (typeof __OWNER_PATH__ !== "string" || !__OWNER_PATH__) return;
  document.addEventListener("keydown", (e) => {
    if (!e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.key.toUpperCase() !== "A") return;
    const t = e.target as HTMLElement | null;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    e.preventDefault();
    location.assign(`/${__OWNER_PATH__}/`);
  });
}

export function startPublic(): void {
  void applySite();
  countView();
  ownerShortcut();
}
