/** Customers: search and filter, then open one. */
import { h } from "../lib/dom";
import { date, money } from "../lib/format";
import { api, card, failed, link, pageHead, pager, startAdmin, statusBadge, table, view } from "../lib/admin";

async function main(): Promise<void> {
  const me = await startAdmin("customers.view");
  const q = h("input", { class: "input", type: "search", placeholder: "Email, customer ID or Stripe ID", "aria-label": "Search customers" });
  const status = h(
    "select",
    { class: "input", "aria-label": "Account status" },
    h("option", { value: "" }, "Any account status"),
    h("option", { value: "active" }, "Active"),
    h("option", { value: "suspended" }, "Suspended"),
    h("option", { value: "banned" }, "Banned"),
  );
  const plan = h(
    "select",
    { class: "input", "aria-label": "Plan" },
    h("option", { value: "" }, "Any plan"),
    ...["trialing", "active", "past_due", "unpaid", "canceled"].map((p) => h("option", { value: p }, p.replace("_", " ").replace(/^./, (c) => c.toUpperCase()))),
  );
  const form = h("form", { class: "filters" }, q, status, plan, h("button", { class: "btn btn-secondary btn-sm", type: "submit" }, "Search"));
  const results = h("div", {});
  const exportLink = me.permissions.includes("exports.download") ? h("a", { class: "btn btn-secondary", href: "/api/admin/exports/customers" }, "Download CSV") : null;
  view().replaceChildren(h("div", { class: "stack" }, pageHead("Customers", "Find a customer by email to see their account, plan, usage and history.", exportLink), card(null, null, h("div", { class: "card-pad" }, form), results)));

  async function load(offset = 0): Promise<void> {
    const p = new URLSearchParams({ q: q.value, status: status.value, plan: plan.value, offset: String(offset), limit: "50" });
    try {
      const r = await api.get(`/customers?${p}`);
      results.replaceChildren(
        table(
          r.customers,
          [
            { label: "Email", cell: (c: any) => link(c.email, `/admin/customer.html?id=${c.id}`) },
            { label: "Account", cell: (c: any) => statusBadge(c.status) },
            { label: "Plan", cell: (c: any) => statusBadge(c.plan_status) },
            { label: "Credit", num: true, cell: (c: any) => money(Number(c.balance_micros)) },
            { label: "Last used", cell: (c: any) => (c.last_used_at ? date(c.last_used_at) : "Never") },
            { label: "Open requests", num: true, cell: (c: any) => c.open_tickets || "—" },
            { label: "Joined", cell: (c: any) => date(c.created_at) },
          ],
          "No customers match.",
        ),
        pager(r.total, r.offset, r.limit, load) ?? "",
      );
    } catch (err) {
      failed(err);
    }
  }
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    void load();
  });
  await load();
}

void main().catch(() => {});
