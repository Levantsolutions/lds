/** Reports: sign-ups, activity, plans and models over a date range. */
import { h } from "../lib/dom";
import { compact } from "../lib/format";
import { api, barChart, can, card, failed, label, pad, pageHead, rangePicker, rankList, startAdmin, table, tiles, view } from "../lib/admin";

async function main(): Promise<void> {
  const me = await startAdmin("reports.view");
  const body = h("div", { class: "stack" });
  let range = { from: "", to: "" };
  const dl = can(me, "exports.download") ? h("a", { class: "btn btn-secondary btn-sm", href: "#" }, "Usage CSV") : null;
  dl?.addEventListener("click", (e) => {
    e.preventDefault();
    location.assign(`/api/admin/exports/usage?from=${range.from}&to=${range.to}`);
  });
  view().replaceChildren(
    h("div", { class: "stack" }, pageHead("Reports", "How many people sign up and use Less Usage, and how it’s going.", dl), rangePicker((from, to) => ((range = { from, to }), void load())), body),
  );

  async function load(): Promise<void> {
    try {
      const r = await api.get(`/reports/overview?from=${range.from}&to=${range.to}`);
      const sum = (rows: any[], k: string) => rows.reduce((a, x) => a + Number(x[k]), 0);
      const requests = sum(r.activity, "requests");
      const failedN = sum(r.activity, "failed");
      body.replaceChildren(
        tiles([
          ["New sign-ups", compact(sum(r.signups, "n")), "In these dates"],
          ["Requests", compact(requests), `${requests ? ((failedN / requests) * 100).toFixed(1) : "0"}% failed`],
          ["Active customers", compact(r.totals.active_30d), "Used it in the last 30 days"],
          ["Open support", compact(r.tickets.filter((t: any) => t.status !== "closed").reduce((a: number, t: any) => a + t.n, 0)), "Requests not closed"],
        ]),
        h(
          "div",
          { class: "grid-2" },
          card("Sign-ups per day", null, pad(barChart(r.signups.map((d: any) => ({ label: d.day.slice(5), tip: d.day, value: d.n })), { title: "Sign-ups per day" }))),
          card("Customers using it per day", null, pad(barChart(r.activity.map((d: any) => ({ label: d.day.slice(5), tip: d.day, value: d.customers })), { title: "Customers using it per day" }))),
        ),
        card("Requests per day", null, pad(barChart(r.activity.map((d: any) => ({ label: d.day.slice(5), tip: d.day, value: d.requests })), { title: "Requests per day" }))),
        h(
          "div",
          { class: "grid-2" },
          card("Plans", "Active accounts by their current plan status.", pad(rankList(r.plans.map((p: any) => ({ key: label(p.status), value: p.n }))))),
          card(
            "Models used",
            null,
            table(r.by_model, [
              { label: "Model", cell: (x: any) => `${x.provider} · ${x.model || "—"}` },
              { label: "Requests", num: true, cell: (x: any) => x.requests.toLocaleString("en-US") },
              { label: "Failed", num: true, cell: (x: any) => x.failed.toLocaleString("en-US") },
            ], "No use in these dates."),
          ),
        ),
      );
    } catch (err) {
      failed(err);
    }
  }
}

void main().catch(() => {});
