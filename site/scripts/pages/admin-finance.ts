/** Payments & finance: money in, usage charged, provider cost and margin, by day, model and customer. */
import { h } from "../lib/dom";
import { money } from "../lib/format";
import { api, barChart, can, card, failed, link, pad, pageHead, rangePicker, startAdmin, table, tiles, view } from "../lib/admin";

async function main(): Promise<void> {
  const me = await startAdmin("finance.view");
  const body = h("div", { class: "stack" });
  let range = { from: "", to: "" };
  const downloads = can(me, "exports.download")
    ? h(
        "div",
        { class: "actions" },
        ...[
          ["payments", "Payments CSV"],
          ["finance", "Usage & cost CSV"],
        ].map(([k, t]) => {
          const a = h("a", { class: "btn btn-secondary btn-sm", href: "#" }, t!);
          a.addEventListener("click", (e) => {
            e.preventDefault();
            location.assign(`/api/admin/exports/${k}?from=${range.from}&to=${range.to}`);
          });
          return a;
        }),
      )
    : null;
  view().replaceChildren(
    h(
      "div",
      { class: "stack" },
      pageHead("Payments & finance", "What came in through Stripe, what customers were charged for use, and what the AI providers charge us.", downloads),
      rangePicker((from, to) => {
        range = { from, to };
        void load();
      }),
      body,
    ),
  );

  async function load(): Promise<void> {
    try {
      const f = await api.get(`/reports/finance?from=${range.from}&to=${range.to}`);
      const t = f.totals;
      body.replaceChildren(
        tiles([
          ["Money in", money(t.cash_in_micros), `Plans ${money(t.plan_payments_micros)} · top-ups ${money(t.topups_micros)} · refunds −${money(t.refunds_micros)}`],
          ["Usage charged", money(t.usage_revenue_micros), `Plus ${money(t.trial_usage_micros)} of free trial use`],
          ["Provider cost", money(t.provider_cost_micros), `${money(t.trial_provider_cost_micros)} of it for free trials`],
          ["Margin on paid use", money(t.usage_margin_micros), "Charged minus its provider cost"],
        ]),
        card("Provider cost per day", null, pad(barChart(f.daily.map((d: any) => ({ label: d.day.slice(5), tip: d.day, value: Number(d.provider_cost_micros) })), { title: "Provider cost per day", format: (n) => money(n, { precise: true }) }))),
        h(
          "div",
          { class: "grid-2" },
          card(
            "By model",
            null,
            table(f.by_provider, [
              { label: "Model", cell: (r: any) => `${r.provider} · ${r.model || "—"}` },
              { label: "Requests", num: true, cell: (r: any) => r.requests.toLocaleString("en-US") },
              { label: "Charged", num: true, cell: (r: any) => money(Number(r.charged_micros), { precise: true }) },
              { label: "Cost", num: true, cell: (r: any) => money(Number(r.provider_cost_micros), { precise: true }) },
            ], "No use in these dates."),
          ),
          card(
            "Top customers by spend",
            null,
            table(f.top_customers, [
              { label: "Customer", cell: (r: any) => (can(me, "customers.view") ? link(r.email, `/admin/customer.html?id=${r.id}`) : r.email) },
              { label: "Charged", num: true, cell: (r: any) => money(Number(r.charged_micros), { precise: true }) },
              { label: "Cost", num: true, cell: (r: any) => money(Number(r.provider_cost_micros), { precise: true }) },
            ], "No use in these dates."),
          ),
        ),
        card(
          "Adjustments and refunds",
          "Credit added or removed by the team, refunds and top-ups in these dates.",
          table(f.credits, [
            { label: "Type", cell: (r: any) => ({ topup: "Top-ups", admin_credit: "Added by staff", admin_debit: "Removed by staff", refund: "Credit removed with a refund" })[r.kind as string] ?? r.kind },
            { label: "Count", num: true, cell: (r: any) => r.n },
            { label: "Total", num: true, cell: (r: any) => money(Number(r.micros)) },
          ], "None in these dates."),
        ),
        card(
          "Refunds",
          "Exceptions to the no-refunds policy, made one payment at a time from a customer’s page.",
          table(f.refunds, [
            { label: "Date", cell: (x: any) => new Date(x.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) },
            { label: "Customer", cell: (x: any) => (can(me, "customers.view") ? link(x.email, `/admin/customer.html?id=${x.customer_id}`) : x.email) },
            { label: "Amount", num: true, cell: (x: any) => money(Number(x.amount_micros)) },
            { label: "By", cell: (x: any) => x.actor ?? "—" },
            { label: "Reason", cell: (x: any) => x.reason },
          ], "No refunds in these dates."),
        ),
        h("p", { class: "hint" }, "Amounts are in US dollars; dates are UTC."),
      );
    } catch (err) {
      failed(err);
    }
  }
}

void main().catch(() => {});
