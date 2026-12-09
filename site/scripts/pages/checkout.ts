/**
 * Checkout. The no-refunds notice comes first, with a box to tick; Stripe's
 * payment form is loaded and mounted only after it's ticked, so no payment
 * field can appear before the policy has been read.
 */
import { applyPlanMode, applyPricing, dollars, isFree, pricingOf, trialLength } from "../lib/pricing";
import { ApiError, getJSON, postJSON, type Me } from "../lib/api";
import { $, h, notice } from "../lib/dom";
import { date, money } from "../lib/format";

type Purpose = "card" | "plan" | "topup";

interface StripeLike {
  createEmbeddedCheckoutPage(o: { clientSecret: string }): Promise<{ mount(el: HTMLElement): void; destroy(): void }>;
}
declare global {
  interface Window {
    Stripe?: (publishableKey: string) => StripeLike;
  }
}

const STRIPE_JS = "https://js.stripe.com/endive/stripe.js";

function loadStripe(): Promise<NonNullable<Window["Stripe"]>> {
  if (window.Stripe) return Promise.resolve(window.Stripe);
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = STRIPE_JS;
    s.async = true;
    s.onload = () => (window.Stripe ? resolve(window.Stripe) : reject(new Error("Stripe.js missing")));
    s.onerror = () => reject(new Error("Stripe.js failed to load"));
    document.head.append(s);
  });
}

function kv(rows: Array<[string, string]>): Node[] {
  return rows.flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, v)]);
}

function readParams(): { purpose: Purpose; cents: number } | null {
  const q = new URLSearchParams(location.search);
  const purpose = q.get("purpose");
  if (purpose === "card" || purpose === "plan") return { purpose, cents: 0 };
  if (purpose === "topup") {
    const cents = Number(q.get("amount"));
    return Number.isInteger(cents) && cents >= 500 && cents <= 50_000 ? { purpose, cents } : null;
  }
  return null;
}

async function main(): Promise<void> {
  const err = $("#co-error");
  const params = readParams();
  let me: Me;
  try {
    me = await getJSON<Me>("/api/me");
  } catch (e) {
    err.replaceChildren(notice("bad", "Couldn't load this page", e instanceof ApiError ? e.message : "Please reload the page."));
    return;
  }
  if (!me.signed_in) {
    location.assign(`/?auth=signin_required&return_to=${encodeURIComponent(location.pathname + location.search)}`);
    return;
  }
  $("#test-mode").hidden = !me.stripe_test_mode;
  $("#test-card").hidden = !me.stripe_test_mode;

  if (!params) {
    $("#co-title").textContent = "Nothing to pay for here";
    $("#co-lede").textContent = "This link is missing what it's for. Start again from your console.";
    for (const id of ["#summary-card", "#policy", "#continue-row"]) $(id).hidden = true;
    return;
  }
  const { purpose, cents } = params;
  applyPricing(pricingOf(me));
  applyPlanMode(isFree(me));
  // The plan chosen on the Billing page (or the first one offered).
  const wanted = new URLSearchParams(location.search).get("plan");
  const offered = me.plans?.plans ?? [];
  const chosen = offered.find((p) => p.id === wanted) ?? offered[0] ?? null;
  const price = dollars(chosen?.monthly_price_cents ?? pricingOf(me).monthly_price_cents);
  const planName = chosen ? `Less Usage ${chosen.name}` : "Less Usage";
  if (purpose !== "topup" && isFree(me)) {
    $("#co-title").textContent = "Less Usage is free";
    $("#co-lede").textContent = "There's no plan to pay for. You pay only for AI work done through Less Usage, from prepaid credit; with your own AI key it costs nothing.";
    for (const id of ["#summary-card", "#policy", "#continue-row", "#test-card"]) $(id).hidden = true;
    $("#back").setAttribute("href", "/app/wallet.html");
    return;
  }
  const trialEnd = me.plan?.trial_ends_at ?? null;
  $("#back").setAttribute("href", purpose === "topup" ? "/app/wallet.html" : "/app/billing.html");

  if (purpose === "card") {
    $("#co-title").textContent = "Add a card for after your trial";
    $("#co-lede").textContent = "Nothing is charged today. Your plan carries on after the free trial, charged to this card.";
    $("#summary").replaceChildren(
      ...kv([
        ["Plan", planName],
        ["Charged today", "$0.00"],
        ["From", trialEnd ? date(trialEnd) : "the end of your trial"],
        ["Then", `${price} a month, until you cancel`],
        ["AI work", "Separate: prepaid credit, or your own AI key"],
      ]),
    );
    if (me.plan?.has_payment_method) $("#co-state").replaceChildren(notice("info", "You already have a card on file", "Adding another one here replaces it for this plan."));
  } else if (purpose === "plan") {
    // A plan's free trial is for someone who has never had a plan.
    const trial = !me.plan && chosen && chosen.trial_days > 0 ? chosen.trial_days : 0;
    $("#co-title").textContent = chosen ? `Start ${chosen.name}` : "Start your plan";
    $("#co-lede").textContent = trial
      ? `Free for the first ${trialLength(trial)}, then ${price} a month until you cancel. Cancel before the trial ends and you pay nothing.`
      : "Charged today, then every month until you cancel. You can cancel any time; the plan stays active until the end of the month you've paid for.";
    $("#summary").replaceChildren(
      ...kv([
        ["Plan", planName],
        ["Charged today", trial ? "$0.00" : price],
        ["Then", `${price} a month, until you cancel`],
        ["AI work", "Separate: prepaid credit, or your own AI key"],
      ]),
    );
  } else {
    $("#co-title").textContent = `Add ${money(cents * 10_000)} of prepaid credit`;
    $("#co-lede").textContent = `Charged once, today. Less Usage uses it to pay the AI provider for your requests, at the provider's price plus ${pricingOf(me).usage_margin_percent}%.`;
    $("#summary").replaceChildren(
      ...kv([
        ["Prepaid credit", money(cents * 10_000)],
        ["Charged today", money(cents * 10_000)],
        ["Expires", "Never"],
      ]),
    );
  }

  const ack = $("#ack") as HTMLInputElement;
  const go = $("#continue") as HTMLButtonElement;
  ack.addEventListener("change", () => {
    go.disabled = !ack.checked;
    $("#continue-hint").textContent = ack.checked ? "Thanks. The payment form opens below." : "Tick the box above first. The payment form appears here.";
  });

  go.addEventListener("click", async () => {
    if (!ack.checked) return;
    go.disabled = true;
    ack.disabled = true;
    err.replaceChildren();
    $("#continue-hint").textContent = "Opening Stripe's secure form…";
    try {
      const body =
        purpose === "topup"
          ? { purpose, amount_cents: cents, acknowledged: true }
          : purpose === "plan" && chosen
            ? { purpose, plan_id: chosen.id, acknowledged: true }
            : { purpose, acknowledged: true };
      const r = await postJSON<{ client_secret: string; publishable_key: string }>("/api/billing/checkout", body);
      if (!/^pk_test_/.test(r.publishable_key)) throw new ApiError(500, "not_test", "Payments aren't available right now. Please try again later.");
      const Stripe = await loadStripe();
      const checkout = await Stripe(r.publishable_key).createEmbeddedCheckoutPage({ clientSecret: r.client_secret });
      const mount = $("#stripe-checkout");
      mount.hidden = false;
      checkout.mount(mount);
      $("#continue-row").hidden = true;
    } catch (e) {
      ack.disabled = false;
      go.disabled = !ack.checked;
      $("#continue-hint").textContent = "";
      const m = e instanceof ApiError ? e.message : "Stripe's payment form didn't load. Check your connection, or turn off anything that blocks scripts on this page, then try again.";
      const extra =
        e instanceof ApiError && e.code === "plan_active"
          ? h("p", {}, h("a", { href: "/app/billing.html" }, "Go to Billing"))
          : e instanceof ApiError && e.code === "no_plan"
            ? h("p", {}, h("a", { href: "/checkout/?purpose=plan" }, "Start the hosted plan instead"))
            : null;
      err.replaceChildren(notice("bad", "Couldn't open the payment form", extra ? h("div", {}, m, extra) : m));
    }
  });
}

void main();
