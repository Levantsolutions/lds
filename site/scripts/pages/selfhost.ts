/** Self-host: the plan's state in plain words, with one clear next step. */
import { ApiError, postJSON } from "../lib/api";
import { $, h, notice } from "../lib/dom";
import { date } from "../lib/format";
import { startShell } from "../lib/shell";

type Tone = "good" | "warn" | "bad" | "info";

const link = (href: string, label: string, kind = "btn-primary") => h("a", { class: `btn ${kind}`, href }, label);

async function openPortal(): Promise<void> {
  const msg = $("#page-msg");
  msg.replaceChildren();
  try {
    const { url } = await postJSON<{ url: string }>("/api/billing/portal");
    if (!/^https:\/\/billing\.stripe\.com\//.test(url)) throw new ApiError(500, "bad_url", "Stripe's billing page isn't available right now. Please try again in a few minutes.");
    location.assign(url);
  } catch (err) {
    msg.replaceChildren(notice("bad", "Couldn't open Stripe's billing page", err instanceof ApiError ? err.message : "Please try again."));
  }
}

async function main(): Promise<void> {
  const me = await startShell();
  const s = me.self_host;
  const manage = h("button", { class: "btn btn-secondary", type: "button" }, "Manage or cancel on Stripe");
  manage.addEventListener("click", () => void openPortal());

  let badge: [Tone, string];
  let headline: string;
  let detail: string;
  let actions: HTMLElement[];
  const live = s && ["trialing", "active", "past_due"].includes(s.status);
  if (!s || !live) {
    badge = ["info", "Not started"];
    headline = s ? "Your Self-host plan has ended" : "You don't have the Self-host plan";
    detail = "Self-host is $3 a month, charged today and then monthly. You pay your AI provider directly for the AI usage, so no prepaid credit is needed.";
    actions = [link("/checkout/?purpose=selfhost", "Start the Self-host plan")];
  } else if (s.status === "past_due") {
    badge = ["warn", "Payment due"];
    headline = "Your last payment didn't go through";
    detail = `Stripe will try again over the next few days. Update your card on Stripe's billing page. Self-host keeps working meanwhile${s.license_until ? `, until ${date(s.license_until)} at the latest` : ""}.`;
    actions = [manage];
  } else if (s.cancel_at_period_end) {
    badge = ["warn", "Won't renew"];
    headline = `Active until ${s.current_period_end ? date(s.current_period_end) : "the end of this period"} · won't renew`;
    detail = "You cancelled, so you won't be charged again. Self-host keeps working until then, plus a few days' grace.";
    actions = [manage];
  } else {
    badge = ["good", "Active"];
    headline = "Self-host plan · $3 a month";
    detail = `${s.current_period_end ? `Renews on ${date(s.current_period_end)}. ` : ""}${s.license_until ? `The licence on your computers is good until ${date(s.license_until)} and renews by itself.` : "Add your AI provider key on your computer (step 3 below) to start."}`;
    actions = [manage];
  }
  const b = $("#sh-badge");
  b.className = `badge badge-${badge[0]}`;
  b.textContent = badge[1];
  $("#sh-headline").textContent = headline;
  $("#sh-detail").textContent = detail;
  $("#sh-actions").replaceChildren(...actions);
}

void main().catch(() => {
  $("#page-msg").replaceChildren(notice("bad", "Couldn't load this page", "Please reload the page."));
});
