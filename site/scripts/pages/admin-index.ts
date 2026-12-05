/** Admin dashboard: what needs attention, and the main numbers for the last 30 days. */
import { h } from "../lib/dom";
import { compact, money } from "../lib/format";
import { api, can, card, failed, link, pad, pageHead, startAdmin, tiles, view } from "../lib/admin";

async function main(): Promise<void> {
  const me = await startAdmin();
  const parts: Node[] = [pageHead(`Welcome${me.owner ? "" : `, ${me.role}`}`, "Everything you can manage is in the menu on the left.")];
  try {
    const jobs: Promise<void>[] = [];
    const slots: Record<string, Node> = {};
    if (can(me, "reports.view")) {
      jobs.push(
        api.get("/reports/overview").then((r) => {
          const req = r.activity.reduce((a: number, d: any) => a + d.requests, 0);
          const signups = r.signups.reduce((a: number, d: any) => a + d.n, 0);
          slots.overview = tiles([
            ["Customers", compact(r.totals.customers), `${r.totals.not_active} suspended or banned`],
            ["Active today", compact(r.totals.active_1d), `${compact(r.totals.active_30d)} in the last 30 days`],
            ["New sign-ups", compact(signups), "Last 30 days"],
            ["Requests", compact(req), "Last 30 days"],
          ]);
        }),
      );
    }
    if (can(me, "finance.view")) {
      jobs.push(
        api.get("/reports/finance").then((f) => {
          slots.finance = tiles([
            ["Money in", money(f.totals.cash_in_micros), "Plans and top-ups, 30 days"],
            ["Usage charged", money(f.totals.usage_revenue_micros), "From prepaid credit"],
            ["Provider cost", money(f.totals.provider_cost_micros), `${money(f.totals.trial_provider_cost_micros)} of it for free trials`],
            ["Margin on paid use", money(f.totals.usage_margin_micros), "Charged minus its provider cost"],
          ]);
        }),
      );
    }
    if (can(me, "support.view")) {
      jobs.push(
        api.get("/tickets?limit=5").then((t) => {
          const open = t.counts.find((c: any) => c.status === "open")?.n ?? 0;
          slots.support = card(
            "Support",
            `${open} waiting for an answer`,
            pad(
              t.tickets.length
                ? h("ul", { class: "plain-list" }, ...t.tickets.map((x: any) => h("li", {}, link(`#${x.number} ${x.subject}`, `/admin/ticket.html?id=${x.id}`), h("span", { class: "muted" }, ` · ${x.customer_email}`))))
                : h("p", { class: "muted" }, "No open requests."),
              link("All support requests", "/admin/support.html"),
            ),
          );
        }),
      );
    }
    if (can(me, "abuse.view")) {
      jobs.push(
        api.get("/abuse").then((a) => {
          const open = a.flags.filter((f: any) => !f.resolved_at).length;
          if (open) slots.safety = card("Safety", null, pad(h("p", {}, `${open} open flag${open === 1 ? "" : "s"} to review. `, link("Review", "/admin/safety.html"))));
        }),
      );
    }
    await Promise.all(jobs);
    for (const k of ["overview", "finance", "support", "safety"]) if (slots[k]) parts.push(slots[k]!);
    if (parts.length === 1) parts.push(card(null, null, pad(h("p", {}, "Pick a section from the menu."))));
    view().replaceChildren(h("div", { class: "stack" }, ...parts));
  } catch (err) {
    failed(err);
  }
}

void main().catch(() => {});
