/** One customer: account, plan and payments, usage, keys, notes, requests, history, and the actions the role allows. */
import { h, notice } from "../lib/dom";
import { compact, date, dateTime, money } from "../lib/format";
import {
  actionButton,
  api,
  badge,
  can,
  card,
  failed,
  formDialog,
  kv,
  label,
  link,
  pad,
  pageHead,
  qs,
  startAdmin,
  statusBadge,
  table,
  view,
  barChart,
  type AdminMe,
} from "../lib/admin";

const ACTION_TEXT: Record<string, string> = {
  "customer.status": "Account status changed",
  "customer.sign_out": "Signed out everywhere",
  "customer.password_reset": "Password reset email sent",
  "customer.key_revoke": "Access key switched off",
  "customer.note": "Note added",
  "customer.credit": "Credit adjusted",
  "customer.plan_cancel": "Plan set to cancel",
  "customer.plan_resume": "Plan resumed",
  "customer.erase": "Account erased",
  "customer.refund": "Payment refunded",
  "ticket.reply": "Support reply",
  "ticket.note": "Support note",
  "ticket.update": "Support request changed",
  "abuse.flag": "Flagged",
  "abuse.resolve": "Flag resolved",
  "connect.allowed": "App connected",
  "key.created": "Access key created",
  "user.signup": "Signed up",
  "key.revoked": "Access key switched off by the customer",
  "model.changed": "AI model changed",
  "identity.linked": "Another sign-in method added",
};

async function main(): Promise<void> {
  const me = await startAdmin("customers.view");
  const id = qs("id") ?? "";
  await render(me, id);
}

async function render(me: AdminMe, id: string): Promise<void> {
  let d: any;
  try {
    d = await api.get(`/customers/${encodeURIComponent(id)}`);
  } catch (err) {
    failed(err);
    return;
  }
  const c = d.customer;
  const refresh = () => void render(me, id);
  const actions: HTMLElement[] = [];
  const blocked = c.owner || c.staff;

  if (!blocked && can(me, "customers.status")) {
    actions.push(
      actionButton("Change status", "btn-secondary", () =>
        formDialog({
          title: "Change account status",
          intro: "Suspended or banned customers are signed out and can’t use Less Usage. Their coding tool keeps working, without the savings.",
          fields: [
            { name: "status", label: "Status", type: "select", value: c.status, options: [["active", "Active"], ["suspended", "Suspended"], ["banned", "Banned"]] },
            { name: "reason", label: "Reason (kept in the history)", type: "textarea", rows: 2, max: 500 },
          ],
          submit: "Save",
          onSubmit: (v) => api.post(`/customers/${id}/status`, v),
        }).then((saved) => saved && refresh()),
      ),
    );
  }
  if (!blocked && can(me, "customers.sign_out")) {
    actions.push(
      actionButton("Sign out everywhere", "btn-secondary", () => api.post(`/customers/${id}/sign-out`), {
        done: "Signed out on every device.",
        after: refresh,
        confirm: { title: "Sign this customer out everywhere?", body: "They’ll need to sign in again on every browser. Their access keys keep working.", yes: "Sign out" },
      }),
    );
  }
  if (can(me, "customers.password_reset") && c.can_reset_password && me.features.password_reset) {
    actions.push(
      actionButton("Send password reset", "btn-secondary", () => api.post(`/customers/${id}/password-reset`), {
        done: "Password reset email sent.",
        after: refresh,
        confirm: { title: "Send a password reset email?", body: `An email with a reset link goes to ${c.email}. Their current password keeps working until they change it.`, yes: "Send email" },
      }),
    );
  }
  if (can(me, "credits.adjust")) {
    actions.push(
      actionButton("Adjust credit", "btn-secondary", () =>
        formDialog({
          title: "Add or remove prepaid credit",
          intro: "This changes their balance straight away and is recorded in their history with your name and reason. It doesn’t charge or refund a card.",
          fields: [
            { name: "direction", label: "Add or remove", type: "select", value: "add", options: [["add", "Add credit"], ["remove", "Remove credit"]] },
            { name: "amount_usd", label: "Amount in US dollars (up to $1,000)", type: "number", required: true },
            { name: "reason", label: "Reason", type: "textarea", rows: 2, max: 300, required: true },
          ],
          submit: "Apply",
          onSubmit: (v) => api.post(`/customers/${id}/credit`, { ...v, amount_usd: Number(v.amount_usd) }),
        }).then((saved) => saved && refresh()),
      ),
    );
  }
  if (can(me, "abuse.manage")) {
    actions.push(
      actionButton("Flag", "btn-ghost", () =>
        formDialog({
          title: "Flag this customer",
          intro: "A flag puts the customer on the Safety page for review. It doesn’t change their account.",
          fields: [{ name: "kind", label: "What happened", max: 100, required: true }],
          submit: "Flag",
          onSubmit: (v) => api.post(`/abuse/flag/${id}`, v),
        }).then((saved) => saved && refresh()),
      ),
    );
  }
  if (!blocked && can(me, "customers.delete")) {
    actions.push(
      actionButton("Erase account", "btn-danger", () =>
        formDialog({
          title: "Erase this account for good?",
          intro: "Their email, sign-in, keys, notes and support requests are removed and they can’t sign in again. Payment and usage amounts stay for the books. This can’t be undone.",
          fields: [{ name: "confirm_email", label: `Type ${c.email} to confirm`, required: true }],
          submit: "Erase account",
          danger: true,
          onSubmit: (v) => api.post(`/customers/${id}/erase`, v),
        }).then((done) => done && location.assign("/admin/customers.html")),
      ),
    );
  }

  const sub = d.subscriptions[0];
  const u = d.usage_30d;
  const parts: (Node | null)[] = [
    pageHead(c.email, h("span", {}, statusBadge(c.status), " ", c.owner ? badge("Owner", "info") : null, c.staff ? badge("Team member", "info") : null, ` Joined ${date(c.created_at)}`)),
    blocked ? notice("info", c.owner ? "This is the owner’s account" : "This person is on your team", c.owner ? "It can’t be changed from the admin area." : "Remove them from the team before changing their account.") : null,
    actions.length ? h("div", { class: "actions wrap" }, ...actions) : null,
    h(
      "div",
      { class: "grid-2" },
      card(
        "Account",
        null,
        pad(
          kv([
            ["Email", h("span", {}, c.email, " ", c.email_verified ? badge("Verified", "good") : badge("Not verified", "warn"))],
            ["Signs in with", c.sign_in_methods.join(", ") || "—"],
            ["Signed in on", `${c.signed_in_devices} device${c.signed_in_devices === 1 ? "" : "s"}`],
            ["Last seen", c.last_seen_at ? dateTime(c.last_seen_at) : "—"],
            ["Customer ID", h("code", {}, c.id)],
          ]),
        ),
      ),
      card(
        "Plan & payments",
        null,
        pad(
          kv([
            ["Plan", sub ? statusBadge(sub.status) : "No plan"],
            ["Trial ends", sub?.trial_ends_at ? date(sub.trial_ends_at) : "—"],
            ["Renews", sub?.current_period_end ? `${date(sub.current_period_end)}${sub.cancel_at_period_end ? " · won’t renew" : ""}` : "—"],
            ["Prepaid credit", d.balance_micros === null ? "—" : money(d.balance_micros)],
          ]),
          can(me, "billing.view") ? h("div", { id: "invoices" }) : null,
          can(me, "billing.view") ? h("div", { id: "payments" }) : null,
        ),
      ),
    ),
    card(
      "Usage, last 30 days",
      `${compact(u.requests)} requests · ${compact(u.failed)} failed${can(me, "finance.view") ? ` · charged ${money(Number(u.cost_micros), { precise: true })} · provider cost ${money(Number(u.provider_cost_micros), { precise: true })}` : ""}`,
      pad(barChart(d.usage_daily.map((x: any) => ({ label: x.day.slice(5), tip: x.day, value: x.requests })), { title: "Requests per day" }), h("p", { class: "hint" }, "Only counts, sizes and costs are kept. What a customer’s tools sent through Less Usage is never stored, so it can’t be shown here.")),
    ),
    card(
      "Access keys",
      null,
      table(
        d.keys,
        [
          { label: "Name", cell: (k: any) => k.name },
          { label: "Key", cell: (k: any) => h("code", {}, `${k.prefix}…`) },
          { label: "Created", cell: (k: any) => date(k.created_at) },
          { label: "Last used", cell: (k: any) => (k.last_used_at ? dateTime(k.last_used_at) : "Never") },
          {
            label: "",
            cell: (k: any) =>
              k.revoked_at
                ? badge("Switched off")
                : can(me, "customers.keys")
                  ? actionButton("Switch off", "btn-danger btn-sm", () => api.post(`/customers/${id}/keys/${k.id}/revoke`), {
                      done: "Key switched off.",
                      after: refresh,
                      confirm: { title: `Switch off “${k.name}”?`, body: "It stops working straight away. The customer can create a new key.", yes: "Switch off", danger: true },
                    })
                  : badge("Active", "good"),
          },
        ],
        "No access keys.",
      ),
    ),
  ];

  if (d.credits.length) {
    parts.push(
      card(
        "Credit history",
        "Top-ups, refunds and adjustments (use is in the usage numbers above).",
        table(d.credits, [
          { label: "When", cell: (x: any) => dateTime(x.ts) },
          { label: "Type", cell: (x: any) => ({ topup: "Top-up", admin_credit: "Added by staff", admin_debit: "Removed by staff", refund: "Refund" })[x.kind as string] ?? x.kind },
          { label: "Amount", num: true, cell: (x: any) => money(Number(x.delta_micros)) },
          { label: "By", cell: (x: any) => x.actor ?? "—" },
        ]),
      ),
    );
  }

  const noteBox = h("textarea", { class: "input", rows: "3", maxlength: "5000", "aria-label": "New note" });
  parts.push(
    card(
      "Private notes",
      "Only the team sees these.",
      pad(
        d.notes.length ? h("ul", { class: "notes" }, ...d.notes.map((n: any) => h("li", {}, h("p", {}, n.body), h("span", { class: "muted" }, `${n.author ?? "Former team member"} · ${dateTime(n.created_at)}`)))) : h("p", { class: "muted" }, "No notes yet."),
        can(me, "customers.notes")
          ? h(
              "div",
              { class: "stack-sm" },
              noteBox,
              h("div", {}, actionButton("Add note", "btn-secondary btn-sm", () => api.post(`/customers/${id}/notes`, { body: noteBox.value }), { done: "Note added.", after: refresh })),
            )
          : null,
      ),
    ),
  );
  if (can(me, "support.view")) {
    parts.push(
      card(
        "Support requests",
        null,
        table(
          d.tickets,
          [
            { label: "Request", cell: (t: any) => link(`#${t.number} ${t.subject}`, `/admin/ticket.html?id=${t.id}`) },
            { label: "Status", cell: (t: any) => statusBadge(t.status) },
            { label: "Updated", cell: (t: any) => dateTime(t.updated_at) },
          ],
          "No support requests.",
        ),
      ),
    );
  }
  if (can(me, "abuse.view") && d.flags.length) {
    parts.push(card("Flags", null, table(d.flags, [{ label: "What", cell: (f: any) => f.kind }, { label: "When", cell: (f: any) => dateTime(f.created_at) }, { label: "Status", cell: (f: any) => (f.resolved_at ? badge("Resolved") : badge("Open", "warn")) }])));
  }
  if (can(me, "audit.view")) {
    parts.push(
      card(
        "History",
        "Every change made to this account, and by whom.",
        table(
          d.history,
          [
            { label: "When", cell: (x: any) => dateTime(x.ts) },
            { label: "What", cell: (x: any) => ACTION_TEXT[x.action] ?? label(x.action) },
            { label: "By", cell: (x: any) => x.actor ?? "The customer" },
            { label: "Details", cell: (x: any) => describe(x.details) },
          ],
          "Nothing yet.",
        ),
      ),
    );
  }
  view().replaceChildren(h("div", { class: "stack" }, ...parts));

  if (can(me, "billing.view")) {
    void loadInvoices(me, id, sub);
    void loadPayments(me, id, refresh);
  }
}

function describe(details: Record<string, unknown>): string {
  const bits: string[] = [];
  if (details.to) bits.push(`${label(String(details.from))} → ${label(String(details.to))}`);
  if (typeof details.delta_micros === "number") bits.push(money(details.delta_micros));
  if (details.reason) bits.push(`“${String(details.reason)}”`);
  if (details.name) bits.push(String(details.name));
  return bits.join(" · ") || "—";
}

async function loadInvoices(me: AdminMe, id: string, sub: any): Promise<void> {
  const box = document.getElementById("invoices");
  if (!box) return;
  try {
    const r = await api.get(`/customers/${id}/invoices`);
    const rows = r.stripe ?? r.paid.map((p: any) => ({ number: p.id, status: "paid", amount_paid: Number(p.amount_micros) / 10_000, created: p.paid_at, hosted_invoice_url: null }));
    const manage =
      can(me, "billing.manage") && me.features.stripe && sub && ["trialing", "active", "past_due", "unpaid"].includes(sub.status)
        ? sub.cancel_at_period_end
          ? actionButton("Resume plan", "btn-secondary btn-sm", () => api.post(`/customers/${id}/plan`, { cancel: false }), { done: "The plan will renew.", after: () => location.reload() })
          : actionButton("Cancel at period end", "btn-danger btn-sm", () => api.post(`/customers/${id}/plan`, { cancel: true }), {
              done: "The plan won’t renew.",
              after: () => location.reload(),
              confirm: { title: "Cancel this customer’s plan?", body: "It stays active until the end of the period they’ve paid for, then stops. Nothing is refunded.", yes: "Cancel plan", danger: true },
            })
        : null;
    box.replaceChildren(
      h("h3", { class: "sub-head" }, "Invoices"),
      r.stripe_error ? notice("warn", "Stripe didn’t answer", "Showing payments recorded here instead.") : "",
      table(
        rows,
        [
          { label: "Invoice", cell: (i: any) => (i.hosted_invoice_url ? h("a", { href: i.hosted_invoice_url, target: "_blank", rel: "noopener noreferrer" }, i.number ?? "View") : (i.number ?? "—")) },
          { label: "Date", cell: (i: any) => date(i.created) },
          { label: "Status", cell: (i: any) => statusBadge(i.status) },
          { label: "Paid", num: true, cell: (i: any) => money(i.amount_paid * 10_000) },
        ],
        "No invoices yet.",
      ),
      manage ? h("div", {}, manage) : "",
    );
  } catch {
    box.replaceChildren(h("p", { class: "muted" }, "Invoices couldn’t be loaded."));
  }
}

const PURPOSE: Record<string, string> = { plan: "Plan", topup: "Prepaid credit", other: "Other" };

/** Card payments, with a Refund button for people the owner allows. Refunds are exceptions: the policy is still no refunds. */
async function loadPayments(me: AdminMe, id: string, refresh: () => void): Promise<void> {
  const box = document.getElementById("payments");
  if (!box) return;
  try {
    const r = await api.get(`/customers/${id}/payments`);
    if (!r.stripe) {
      box.replaceChildren();
      return;
    }
    const canRefund = can(me, "billing.refund");
    const refundButton = (ch: any) => {
      const left = ch.amount - ch.amount_refunded;
      if (!canRefund || !ch.paid || left <= 0) return ch.amount_refunded > 0 ? badge(left <= 0 ? "Refunded" : "Part refunded", "warn") : null;
      return actionButton("Refund", "btn-ghost btn-sm", () => {
        const requestId = crypto.randomUUID();
        return formDialog({
          title: `Refund this ${PURPOSE[ch.purpose]?.toLowerCase() ?? ""} payment?`,
          intro: `This sends real money back to the customer’s card (up to $${(left / 100).toFixed(2)} is left on this payment). It can’t be undone. Your no-refunds policy still applies to everyone else; this is recorded as an exception with your reason.`,
          fields: [
            { name: "amount_usd", label: "Amount to refund, in US dollars", type: "number", value: (left / 100).toFixed(2), required: true },
            { name: "reason", label: "Reason (kept in the customer’s history)", type: "textarea", rows: 2, max: 300, required: true },
            ...(ch.purpose === "topup" ? [{ name: "remove_credit", label: "Also remove the same amount of prepaid credit", type: "checkbox" as const, value: "1", hint: "(never below $0)" }] : []),
          ],
          submit: "Refund",
          danger: true,
          onSubmit: (v) => api.post(`/customers/${id}/refund`, { charge_id: ch.id, request_id: requestId, amount_usd: Number(v.amount_usd), reason: v.reason, remove_credit: v.remove_credit === true }),
        }).then((done) => {
          if (done) refresh();
        });
      });
    };
    box.replaceChildren(
      h("h3", { class: "sub-head" }, "Card payments"),
      r.stripe_error ? notice("warn", "Stripe didn’t answer", "Try again in a minute.") : "",
      table(
        r.charges ?? [],
        [
          { label: "Date", cell: (ch: any) => date(ch.created) },
          { label: "For", cell: (ch: any) => PURPOSE[ch.purpose] ?? "—" },
          { label: "Paid", num: true, cell: (ch: any) => money(ch.amount * 10_000) },
          { label: "Refunded", num: true, cell: (ch: any) => (ch.amount_refunded ? money(ch.amount_refunded * 10_000) : "—") },
          { label: "", cell: (ch: any) => refundButton(ch) },
        ],
        "No card payments yet.",
      ),
      r.refunds.length
        ? h(
            "ul",
            { class: "plain-list small" },
            ...r.refunds.map((x: any) =>
              h("li", {}, `${date(x.created_at)}: refunded ${money(Number(x.amount_micros))} by ${x.actor ?? "a former team member"}, “${x.reason}”${Number(x.credit_removed_micros) ? `, ${money(Number(x.credit_removed_micros))} credit removed` : ""}`),
            ),
          )
        : "",
    );
  } catch {
    box.replaceChildren(h("p", { class: "muted" }, "Payments couldn’t be loaded."));
  }
}

void main().catch(() => {});
