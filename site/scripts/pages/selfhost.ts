/** Your own AI key: free (or included in the plan, when plans are charged for); whether it can be used now, and how to set it up. */
import { $, h, notice } from "../lib/dom";
import { date } from "../lib/format";
import { planSummary, startShell } from "../lib/shell";

type Tone = "good" | "warn" | "bad" | "info";

async function main(): Promise<void> {
  const me = await startShell();
  const plan = planSummary(me);
  let badge: [Tone, string];
  let headline: string;
  let detail: string;
  let actions: HTMLElement[] = [];
  if (!plan.live) {
    badge = ["bad", "Plan not active"];
    headline = "Start your plan to use your own key";
    detail = "Your own AI key works while your Less Usage plan is active, the free trial included.";
    actions = [h("a", { class: "btn btn-primary", href: "/app/billing.html" }, "Go to Billing")];
  } else {
    badge = ["good", "Available"];
    headline = "You can use your own AI key";
    const until = me.self_host?.license_until;
    detail = until
      ? `It’s set up on at least one of your computers. The current check is good until ${date(until)} and renews by itself.`
      : "Follow the two steps below. Nothing to pay Less Usage for the AI work; your provider bills you.";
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
