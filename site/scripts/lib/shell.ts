/**
 * The console shell: who is signed in, the plan in the sidebar, the TEST MODE
 * badge, the account menu, the mobile drawer and the collapsible groups.
 */
import { getJSON, type Me } from "./api";
import { $, keyboardScrollAreas } from "./dom";
import { date, daysUntil } from "./format";
import { applyPlanMode, dollars, isFree, pricingOf } from "./pricing";

export interface PlanSummary {
  title: string;
  detail: string;
  tone: "good" | "warn" | "bad" | "info";
  live: boolean;
}

export function planSummary(me: Me): PlanSummary {
  if (isFree(me)) {
    const credit = (me.wallet?.balance_micros ?? 0) / 1_000_000;
    return { title: "Less Usage is free", detail: `You pay only for AI work. Prepaid credit: $${credit.toFixed(2)}.`, tone: "good", live: true };
  }
  const p = me.plan;
  if (!p || p.status === "canceled" || p.status === "incomplete_expired" || p.status === "unpaid") {
    return { title: "No active plan", detail: "Your coding tool works as usual, without the savings. Choose a plan on the Billing page.", tone: "bad", live: false };
  }
  if (p.status === "trialing" && p.trial_ends_at) {
    if (Date.parse(p.trial_ends_at) <= Date.now()) return { title: "Trial ended", detail: "Add a card on the Billing page to keep saving tokens.", tone: "bad", live: false };
    const left = daysUntil(p.trial_ends_at);
    return p.cancel_at_period_end
      ? { title: "Free trial", detail: `Ends ${date(p.trial_ends_at)} and won't continue`, tone: "warn", live: true }
      : { title: "Free trial", detail: `${left} day${left === 1 ? "" : "s"} left · ends ${date(p.trial_ends_at)}`, tone: "info", live: true };
  }
  if (p.status === "past_due") return { title: "Payment due", detail: "Your card was declined. Update it on the Billing page; Less Usage keeps working meanwhile.", tone: "warn", live: true };
  if (p.status === "active") {
    const end = p.current_period_end ? date(p.current_period_end) : null;
    return p.cancel_at_period_end
      ? { title: "Your plan", detail: end ? `Active until ${end} · won't renew` : "Won't renew", tone: "warn", live: true }
      : { title: "Your plan", detail: end ? `Renews ${end}` : "Active", tone: "good", live: true };
  }
  return { title: "Plan", detail: p.status.replaceAll("_", " "), tone: "info", live: false };
}

export function readPref(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
export function writePref(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private mode: preferences just aren't remembered */
  }
}

export function wireMenus(): void {
  const btn = $("#account-btn");
  const menu = $("#account-menu");
  const close = () => {
    menu.hidden = true;
    btn.setAttribute("aria-expanded", "false");
  };
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    const open = menu.hidden;
    menu.hidden = !open;
    btn.setAttribute("aria-expanded", String(open));
    if (open) menu.querySelector<HTMLElement>("[role=menuitem]")?.focus();
  });
  document.addEventListener("click", (e) => {
    if (!menu.hidden && !menu.contains(e.target as Node)) close();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !menu.hidden) {
      close();
      btn.focus();
    }
  });

  const shell = $("#shell");
  const toggle = $("#menu-toggle");
  toggle.addEventListener("click", () => {
    const open = !shell.classList.contains("nav-open");
    shell.classList.toggle("nav-open", open);
    toggle.setAttribute("aria-expanded", String(open));
  });
  shell.addEventListener("click", (e) => {
    if (shell.classList.contains("nav-open") && e.target === shell) shell.classList.remove("nav-open");
  });

  for (const g of document.querySelectorAll<HTMLButtonElement>(".nav-group-title")) {
    const list = document.getElementById(g.getAttribute("aria-controls") ?? "");
    const key = `lu.nav.${g.dataset.group}`;
    const hasCurrent = !!list?.querySelector("[aria-current=page]");
    if (readPref(key) === "closed" && !hasCurrent && list) {
      list.hidden = true;
      g.setAttribute("aria-expanded", "false");
    }
    g.addEventListener("click", () => {
      if (!list) return;
      const open = list.hidden;
      list.hidden = !open;
      g.setAttribute("aria-expanded", String(open));
      writePref(key, open ? "open" : "closed");
    });
  }
}

/** Starts the shell and returns who is signed in. Redirects to sign in when nobody is. */
export async function startShell(): Promise<Me> {
  wireMenus();
  keyboardScrollAreas();
  const me = await getJSON<Me>("/api/me");
  if (!me.signed_in) {
    location.assign(`/?auth=signin_required&return_to=${encodeURIComponent(location.pathname + location.search)}`);
    throw new Error("signed out");
  }
  const email = me.email ?? "";
  $("#account-email").textContent = email;
  $("#avatar").textContent = (email[0] ?? "?").toUpperCase();
  $("#account-btn").setAttribute("aria-label", `Account menu for ${email}`);
  $("#test-mode").hidden = !me.stripe_test_mode;
  // Links to features the owner has switched on.
  for (const el of document.querySelectorAll<HTMLElement>("[data-feature]")) {
    el.hidden = !me.features?.[el.dataset.feature as keyof NonNullable<Me["features"]>];
  }
  showSidePlan(me);
  applyPlanMode(isFree(me));
  // A dot on "Help & support" when the team has replied and it's the customer's turn.
  void getJSON<{ tickets: { status: string }[] }>("/api/support")
    .then((r) => {
      const dot = document.getElementById("help-dot");
      if (dot) dot.hidden = !r.tickets.some((t) => t.status === "waiting");
    })
    .catch(() => {});
  return me;
}

/** The plan at the foot of the sidebar; called again after a plan change. */
export function showSidePlan(me: Me): void {
  const s = planSummary(me);
  $("#side-plan").textContent = s.title;
  $("#side-plan-meta").textContent = s.detail;
}
