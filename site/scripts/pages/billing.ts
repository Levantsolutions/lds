/** Billing: whether there is anything to pay for, the plan's state in plain words, and one clear next step. */
import { ApiError, getJSON, postJSON, type Me } from "../lib/api";
import { $, h, notice, toast } from "../lib/dom";
import { date, daysUntil } from "../lib/format";
import { applyPricing, dollars, isFree, pricingOf, trialLength, type PlanDef } from "../lib/pricing";
import { showSidePlan, startShell } from "../lib/shell";

type Tone = "good" | "warn" | "bad" | "info";
interface View {
  badge: [Tone, string];
  headline: string;
  detail: string;
  actions: HTMLElement[];
}

const link = (href: string, label: string, kind = "btn-primary") => h("a", { class: `btn ${kind}`, href }, label);
const button = (label: string, kind: string, onClick: () => void) => {
  const b = h("button", { class: `btn ${kind}`, type: "button" }, label);
  b.addEventListener("click", onClick);
  return b;
};

function errorText(err: unknown): string {
  return err instanceof ApiError ? err.message : "Something went wrong. Please try again.";
}

async function main(): Promise<void> {
  let me = await startShell();
  applyPricing(pricingOf(me));
  const dialog = $("#cancel-dialog") as HTMLDialogElement;
  const msg = $("#page-msg");

  async function reload(): Promise<void> {
    me = await getJSON<Me>("/api/me");
    showSidePlan(me);
    render();
  }

  async function resume(): Promise<void> {
    msg.replaceChildren();
    try {
      await postJSON("/api/billing/resume");
      toast("Your plan will carry on as normal.");
      await reload();
    } catch (err) {
      msg.replaceChildren(notice("bad", "Couldn't resume your plan", errorText(err)));
    }
  }

  function askCancel(trial: boolean, until: string | null): void {
    $("#cancel-title").textContent = trial ? "Cancel your trial?" : "Cancel your plan?";
    $("#cancel-text").textContent = trial
      ? `Less Usage keeps working until your trial ends${until ? ` on ${date(until)}` : ""}, then stops. You won't be charged. Your coding tool carries on as usual, just without the savings.`
      : `Your plan stays active until ${until ? date(until) : "the end of this billing period"}, then doesn't renew. Your coding tool carries on as usual after that, just without the savings. Prepaid credit stays in your account.`;
    $("#cancel-confirm").textContent = trial ? "Cancel trial" : "Cancel plan";
    $("#cancel-error").replaceChildren();
    dialog.showModal();
  }

  /** The plans on offer, as cards with one button each. */
  function choices(firstPlan: boolean): HTMLElement[] {
    return (me.plans?.plans ?? []).map((p: PlanDef) =>
      h(
        "div",
        { class: "plan-card" },
        h("h3", {}, p.name),
        p.description ? h("p", { class: "hint" }, p.description) : null,
        h("p", { class: "plan-price" }, h("strong", {}, dollars(p.monthly_price_cents)), " a month"),
        firstPlan && p.trial_days > 0 ? h("p", { class: "hint" }, `The first ${trialLength(p.trial_days)} are free. Cancel before then and pay nothing.`) : null,
        p.features.length ? h("ul", { class: "bullets" }, ...p.features.map((f) => h("li", {}, f))) : null,
        link(`/checkout/?purpose=plan&plan=${encodeURIComponent(p.id)}`, `Choose ${p.name}`),
      ),
    );
  }

  function view(): View {
    const price = dollars(pricingOf(me).monthly_price_cents);
    const p = me.plan;
    if (isFree(me)) {
      return {
        badge: ["good", "Free"],
        headline: "Less Usage is free",
        detail: "There’s no plan to pay for. You pay only for AI work done through Less Usage, from prepaid credit. With your own AI key, it costs nothing at all.",
        actions: [link("/app/wallet.html", "Add credit"), link("/app/selfhost.html", "Use my own AI key", "btn-secondary")],
      };
    }
    const ended = !p || ["canceled", "incomplete_expired", "unpaid", "incomplete"].includes(p.status);
    if (ended) {
      const offered = me.plans?.plans.length ?? 0;
      return {
        badge: ["bad", "No plan"],
        headline: p ? "You don't have an active plan" : "Choose a plan to start saving tokens",
        detail: offered
          ? "Your coding tool works as usual, just without the savings. Pick a plan below to start."
          : `Your coding tool works as usual, just without the savings. Start the plan: ${price} a month.`,
        actions: offered ? [] : [link("/checkout/?purpose=plan", "Start the plan")],
      };
    }
    if (p.status === "trialing") {
      const end = p.trial_ends_at;
      if (end && Date.parse(end) <= Date.now()) {
        return { badge: ["bad", "Trial ended"], headline: "Your free trial has ended", detail: `Start the plan to keep saving tokens: ${price} a month.`, actions: [link("/checkout/?purpose=plan", "Start the plan")] };
      }
      const left = end ? daysUntil(end) : null;
      const when = end ? date(end) : "the end of your trial";
      if (p.cancel_at_period_end) {
        return {
          badge: ["warn", "Ends soon"],
          headline: `Free trial · ends ${when} and won't continue`,
          detail: "You cancelled, so nothing will be charged. Less Usage keeps working until then. Changed your mind? Resume, and add a card before the trial ends.",
          actions: [button("Resume trial", "btn-primary", () => void resume())],
        };
      }
      if (p.has_payment_method) {
        return {
          badge: ["info", "Free trial"],
          headline: `Free trial · ${left} day${left === 1 ? "" : "s"} left`,
          detail: `Your card is on file. From ${when} the plan is ${price} a month. Nothing is charged before then, and you can cancel any time before it.`,
          actions: [button("Cancel trial", "btn-secondary", () => askCancel(true, end))],
        };
      }
      return {
        badge: ["info", "Free trial"],
        headline: `Free trial · ${left} day${left === 1 ? "" : "s"} left`,
        detail: `Your trial ends on ${when}. To keep Less Usage going after that, add a card: nothing is charged until ${when}, then ${price} a month. Without a card, the trial simply ends.`,
        actions: [link("/checkout/?purpose=card", "Add a card"), button("Cancel trial", "btn-ghost", () => askCancel(true, end))],
      };
    }
    const end = p.current_period_end;
    if (p.status === "past_due") {
      return {
        badge: ["warn", "Payment due"],
        headline: "Your last payment didn't go through",
        detail: "Stripe will try again over the next few days. Update your card on Stripe's billing page to settle it. Less Usage keeps working meanwhile.",
        actions: [button("Update card", "btn-primary", () => void openPortal())],
      };
    }
    if (p.cancel_at_period_end) {
      return {
        badge: ["warn", "Won't renew"],
        headline: `Active until ${end ? date(end) : "the end of this period"} · won't renew`,
        detail: "You cancelled, so it won't renew and you won't be charged again. Less Usage keeps working until then.",
        actions: [button("Resume plan", "btn-primary", () => void resume())],
      };
    }
    return {
      badge: ["good", "Active"],
      headline: "Your plan is active",
      detail: end ? `Renews on ${date(end)}. Cancel any time; it stays active until the end of the period you've paid for.` : "Active.",
      actions: [button("Cancel plan", "btn-secondary", () => askCancel(false, end))],
    };
  }

  function render(): void {
    const v = view();
    const badge = $("#plan-badge");
    badge.className = `badge badge-${v.badge[0]}`;
    badge.textContent = v.badge[1];
    $("#plan-headline").textContent = v.headline;
    $("#plan-detail").textContent = v.detail;
    $("#plan-actions").replaceChildren(...v.actions);
    // While charging for plans, someone without a live plan picks one here.
    const p = me.plan;
    const needsPlan = !isFree(me) && (!p || ["canceled", "incomplete_expired", "unpaid", "incomplete"].includes(p.status));
    const cards = needsPlan ? choices(!p) : [];
    $("#choose").hidden = cards.length === 0;
    $("#plan-choices").replaceChildren(...cards);
  }

  async function openPortal(): Promise<void> {
    msg.replaceChildren();
    try {
      const { url } = await postJSON<{ url: string }>("/api/billing/portal");
      if (!/^https:\/\/billing\.stripe\.com\//.test(url)) throw new ApiError(500, "bad_url", "Stripe's billing page isn't available right now. Please try again in a few minutes.");
      location.assign(url);
    } catch (err) {
      msg.replaceChildren(notice("bad", "Couldn't open Stripe's billing page", errorText(err)));
    }
  }

  $("#portal").addEventListener("click", () => void openPortal());
  $("#cancel-keep").addEventListener("click", () => dialog.close());
  $("#cancel-confirm").addEventListener("click", async () => {
    const btn = $("#cancel-confirm") as HTMLButtonElement;
    btn.disabled = true;
    try {
      const r = await postJSON<{ active_until: string | null }>("/api/billing/cancel");
      dialog.close();
      toast(r.active_until ? `Cancelled. Less Usage keeps working until ${date(r.active_until)}.` : "Cancelled.");
      await reload();
    } catch (err) {
      $("#cancel-error").replaceChildren(notice("bad", "Couldn't cancel", errorText(err)));
    } finally {
      btn.disabled = false;
    }
  });

  render();

  // Back from Stripe Checkout: the change arrives by webhook a moment later.
  if (new URLSearchParams(location.search).has("checkout")) {
    history.replaceState(null, "", location.pathname);
    msg.replaceChildren(notice("good", "Thanks, that's done", "Stripe has confirmed it. This page updates in a few seconds."));
    for (const wait of [2_000, 5_000, 10_000]) {
      await new Promise((r) => setTimeout(r, wait));
      await reload().catch(() => undefined);
    }
  }
}

void main();
