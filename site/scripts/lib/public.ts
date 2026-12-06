/**
 * Shared by the public pages: the published text from the admin area (home
 * page wording, announcement banner, menu links), and one cookie-free
 * page-view beacon.
 */
import { h } from "./dom";
import { FALLBACK_PRICING, applyPricing, fillTemplate, hasFreeUsage, hasTrial, type Pricing } from "./pricing";

interface SiteData {
  header: { href: string; title: string }[];
  footer: { href: string; title: string }[];
  content: Record<string, string>;
  pricing?: Pricing;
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
  pricingWording(pricing);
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
    head.querySelector(".head-link")?.before(nav);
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

/** One page view: the path, the referring site, the time zone and screen width. No cookies or identifiers. */
/** Sentences that change shape, not just numbers, with the settings. */
function pricingWording(p: Pricing): void {
  const trial = document.getElementById("term-trial");
  if (trial && !hasTrial(p)) trial.textContent = "No card needed to sign up.";
  const usage = document.getElementById("term-usage");
  if (usage && hasFreeUsage(p)) usage.textContent = fillTemplate("{free_usage} of AI work is included each month of the trial. Beyond that, prepaid credit (the AI provider’s price + {margin}), or free with your own AI key.", p);
  const after = document.getElementById("term-after");
  if (after && !hasTrial(p)) after.textContent = fillTemplate("{price} a month. Cancel any time.", p);
  const title = document.querySelector<HTMLElement>('[data-content="home.trial_title"]');
  if (title && !hasTrial(p) && !title.dataset.tpl?.includes("{")) title.textContent = "Get started";
}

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
