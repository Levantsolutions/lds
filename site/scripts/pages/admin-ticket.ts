/** One support request: the conversation, a reply box, and status, priority and assignment. */
import { h, notice } from "../lib/dom";
import { dateTime } from "../lib/format";
import { actionButton, api, badge, can, card, failed, kv, link, pad, pageHead, qs, startAdmin, statusBadge, view, type AdminMe } from "../lib/admin";

async function main(): Promise<void> {
  const me = await startAdmin("support.view");
  await render(me, qs("id") ?? "");
}

async function render(me: AdminMe, id: string): Promise<void> {
  let d: any;
  let canned: any[] = [];
  try {
    [d, canned] = await Promise.all([api.get(`/tickets/${encodeURIComponent(id)}`), api.get("/canned").then((r) => r.replies)]);
  } catch (err) {
    failed(err);
    return;
  }
  const t = d.ticket;
  const refresh = () => void render(me, id);
  const thread = h(
    "ol",
    { class: "thread" },
    ...d.messages.map((m: any) =>
      h(
        "li",
        { class: `msg ${m.from_staff ? "msg-staff" : "msg-customer"}${m.internal ? " msg-internal" : ""}` },
        h("div", { class: "msg-head" }, h("strong", {}, m.from_staff ? (m.author ?? "Team") : t.customer_email), m.internal ? badge("Internal note", "warn") : null, h("span", { class: "muted" }, dateTime(m.created_at))),
        h("p", { class: "msg-body" }, m.body),
      ),
    ),
  );

  let replyBox: Node | null = null;
  if (can(me, "support.reply")) {
    const text = h("textarea", { class: "input", rows: "6", maxlength: "10000", "aria-label": "Reply" });
    const internal = h("input", { type: "checkbox" });
    const pick = h("select", { class: "input", "aria-label": "Insert a saved reply" }, h("option", { value: "" }, "Insert a saved reply…"), ...canned.map((c, i) => h("option", { value: String(i) }, c.title)));
    pick.addEventListener("change", () => {
      const c = canned[Number(pick.value)];
      if (c) text.value = text.value ? `${text.value}\n\n${c.body}` : c.body;
      pick.value = "";
      text.focus();
    });
    const send = (status?: string) => api.post(`/tickets/${id}/reply`, { body: text.value, internal: internal.checked, ...(status ? { status } : {}) });
    replyBox = card(
      "Reply",
      "The customer sees your reply on their Help page.",
      pad(
        canned.length ? pick : null,
        text,
        h("label", { class: "check" }, internal, h("span", {}, "Internal note (only the team sees it)")),
        h(
          "div",
          { class: "actions wrap" },
          actionButton("Send", "btn-primary", () => send(), { done: "Sent.", after: refresh }),
          actionButton("Send and close", "btn-secondary", () => send("closed"), { done: "Sent and closed.", after: refresh }),
        ),
      ),
    );
  }

  const controls: Node[] = [];
  if (can(me, "support.reply")) {
    const status = h("select", { class: "input", "aria-label": "Status" }, ...[["open", "Waiting for us"], ["waiting", "Waiting for the customer"], ["closed", "Closed"]].map(([v, l]) => h("option", { value: v!, selected: v === t.status }, l!)));
    status.addEventListener("change", () => void api.post(`/tickets/${id}/update`, { status: status.value }).then(refresh));
    controls.push(h("div", { class: "field" }, h("label", {}, "Status"), status));
  }
  if (can(me, "support.manage")) {
    const pr = h("select", { class: "input", "aria-label": "Priority" }, ...["low", "normal", "high"].map((v) => h("option", { value: v, selected: v === t.priority }, v[0]!.toUpperCase() + v.slice(1))));
    pr.addEventListener("change", () => void api.post(`/tickets/${id}/update`, { priority: pr.value }).then(refresh));
    const people = [{ id: "", email: "Nobody" }, { id: d.me, email: "Me" }, ...d.assignable.filter((p: any) => p.id !== d.me)];
    const as = h("select", { class: "input", "aria-label": "Assigned to" }, ...people.map((p: any) => h("option", { value: p.id, selected: (t.assigned_to ?? "") === p.id }, p.email)));
    as.addEventListener("change", () => void api.post(`/tickets/${id}/update`, { assigned_to: as.value || null }).then(refresh));
    controls.push(h("div", { class: "field" }, h("label", {}, "Priority"), pr), h("div", { class: "field" }, h("label", {}, "Assigned to"), as));
  }

  view().replaceChildren(
    h(
      "div",
      { class: "stack" },
      pageHead(`#${t.number} ${t.subject}`, h("span", {}, statusBadge(t.status), ` Opened ${dateTime(t.created_at)}`)),
      t.customer_status !== "active" ? notice("warn", "This customer’s account isn’t active", "They can’t sign in to read replies until it’s reactivated.") : null,
      h(
        "div",
        { class: "grid-2 wide-left" },
        h("div", { class: "stack" }, card("Conversation", null, pad(thread)), replyBox),
        card(
          "Details",
          null,
          pad(
            kv([
              ["Customer", can(me, "customers.view") ? link(t.customer_email, `/admin/customer.html?id=${t.user_id}`) : t.customer_email],
              ["Topic", t.category[0].toUpperCase() + t.category.slice(1)],
              ["Assigned", t.assigned_email ?? "Nobody"],
            ]),
            ...controls,
          ),
        ),
      ),
    ),
  );
}

void main().catch(() => {});
