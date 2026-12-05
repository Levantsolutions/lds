/** Support: requests from customers, newest and most urgent first, plus saved replies. */
import { h } from "../lib/dom";
import { dateTime } from "../lib/format";
import { actionButton, api, badge, can, card, failed, formDialog, link, pad, pageHead, pager, startAdmin, statusBadge, table, view } from "../lib/admin";

async function main(): Promise<void> {
  const me = await startAdmin("support.view");
  const status = h(
    "select",
    { class: "input", "aria-label": "Status" },
    h("option", { value: "" }, "Not closed"),
    h("option", { value: "open" }, "Waiting for us"),
    h("option", { value: "waiting" }, "Waiting for the customer"),
    h("option", { value: "closed" }, "Closed"),
    h("option", { value: "all" }, "All"),
  );
  const assigned = h("select", { class: "input", "aria-label": "Assigned" }, h("option", { value: "" }, "Anyone"), h("option", { value: "me" }, "Assigned to me"), h("option", { value: "none" }, "Not assigned"));
  const q = h("input", { class: "input", type: "search", placeholder: "Subject, email or #number", "aria-label": "Search requests" });
  const form = h("form", { class: "filters" }, q, status, assigned, h("button", { class: "btn btn-secondary btn-sm", type: "submit" }, "Filter"));
  const list = h("div", {});
  const canned = h("div", {});
  view().replaceChildren(
    h(
      "div",
      { class: "stack" },
      pageHead("Support", "Customers write from the Help page in their account. They see your replies there; notes marked internal stay with the team."),
      card(null, null, h("div", { class: "card-pad" }, form), list),
      canned,
    ),
  );

  async function load(offset = 0): Promise<void> {
    const p = new URLSearchParams({ status: status.value, assigned: assigned.value, q: q.value, offset: String(offset) });
    try {
      const r = await api.get(`/tickets?${p}`);
      list.replaceChildren(
        table(
          r.tickets,
          [
            { label: "Request", cell: (t: any) => link(`#${t.number} ${t.subject}`, `/admin/ticket.html?id=${t.id}`) },
            { label: "Customer", cell: (t: any) => link(t.customer_email, `/admin/customer.html?id=${t.customer_id}`) },
            { label: "Topic", cell: (t: any) => t.category[0].toUpperCase() + t.category.slice(1) },
            { label: "Status", cell: (t: any) => h("span", {}, statusBadge(t.status), " ", t.priority === "high" ? badge("High", "bad") : null) },
            { label: "Assigned", cell: (t: any) => t.assigned_email ?? "—" },
            { label: "Updated", cell: (t: any) => dateTime(t.updated_at) },
          ],
          "No requests match.",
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

  async function loadCanned(): Promise<void> {
    const r = await api.get("/canned");
    const edit = (c?: any) =>
      formDialog({
        title: c ? "Edit saved reply" : "New saved reply",
        fields: [
          { name: "title", label: "Title", value: c?.title, max: 80, required: true },
          { name: "body", label: "Reply text", type: "textarea", rows: 8, value: c?.body, max: 5000, required: true },
        ],
        submit: "Save",
        onSubmit: (v) => api.post(c ? `/canned/${c.id}` : "/canned", v),
      }).then((s) => { if (s) void loadCanned(); });
    const manage = can(me, "support.manage");
    canned.replaceChildren(
      card(
        "Saved replies",
        "Answers you send often. Pick one while replying to a request.",
        table(
          r.replies,
          [
            { label: "Title", cell: (c: any) => c.title },
            { label: "Starts with", cell: (c: any) => `${c.body.slice(0, 90)}${c.body.length > 90 ? "…" : ""}` },
            {
              label: "",
              cell: (c: any) =>
                manage
                  ? h(
                      "span",
                      { class: "actions" },
                      actionButton("Edit", "btn-ghost btn-sm", () => edit(c)),
                      actionButton("Delete", "btn-danger btn-sm", () => api.post(`/canned/${c.id}/delete`), { after: loadCanned, confirm: { title: "Delete this saved reply?", body: c.title, yes: "Delete", danger: true } }),
                    )
                  : null,
            },
          ],
          "No saved replies yet.",
        ),
        manage ? pad(h("div", {}, actionButton("New saved reply", "btn-secondary btn-sm", () => edit()))) : null,
      ),
    );
  }
  await Promise.all([load(), loadCanned()]);
}

void main().catch(() => {});
