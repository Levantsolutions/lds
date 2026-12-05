/** Safety: flagged customers and blocked internet addresses. */
import { h } from "../lib/dom";
import { dateTime } from "../lib/format";
import { actionButton, api, badge, can, card, failed, formDialog, link, pad, pageHead, startAdmin, table, view } from "../lib/admin";

async function main(): Promise<void> {
  const me = await startAdmin("abuse.view");
  const manage = can(me, "abuse.manage");
  async function load(): Promise<void> {
    try {
      const a = await api.get("/abuse");
      view().replaceChildren(
        h(
          "div",
          { class: "stack" },
          pageHead(
            "Safety",
            "Customers flagged for review, and internet addresses that can’t create new accounts.",
            manage
              ? actionButton("Block an address", "btn-secondary", () =>
                  formDialog({
                    title: "Block an internet address",
                    intro: "New accounts can’t be created from it. Existing accounts aren’t affected; suspend them from their customer page. Only a scrambled form of the address is stored.",
                    fields: [
                      { name: "ip", label: "Internet (IP) address", max: 45, required: true },
                      { name: "reason", label: "Reason", max: 200, required: true },
                    ],
                    submit: "Block",
                    onSubmit: (v) => api.post("/abuse/block", v),
                  }).then((s) => { if (s) void load(); }),
                )
              : null,
          ),
          card(
            "Flags",
            null,
            table(
              a.flags,
              [
                { label: "Customer", cell: (f: any) => (can(me, "customers.view") ? link(f.email, `/admin/customer.html?id=${f.customer_id}`) : f.email) },
                { label: "What happened", cell: (f: any) => f.kind },
                { label: "When", cell: (f: any) => dateTime(f.created_at) },
                {
                  label: "",
                  cell: (f: any) =>
                    f.resolved_at ? badge("Resolved") : manage ? actionButton("Mark resolved", "btn-secondary btn-sm", () => api.post(`/abuse/flags/${f.id}/resolve`), { after: load }) : badge("Open", "warn"),
                },
              ],
              "No flags.",
            ),
          ),
          card(
            "Blocked addresses",
            "Shown by a short code: the addresses themselves aren’t stored.",
            table(
              a.blocked,
              [
                { label: "Address", cell: (b: any) => h("code", {}, b.label) },
                { label: "Reason", cell: (b: any) => b.reason },
                { label: "Since", cell: (b: any) => dateTime(b.created_at) },
                { label: "", cell: (b: any) => (manage ? actionButton("Unblock", "btn-ghost btn-sm", () => api.post(`/abuse/blocked/${b.id}/delete`), { after: load }) : null) },
              ],
              "No blocked addresses.",
            ),
          ),
          pad(),
        ),
      );
    } catch (err) {
      failed(err);
    }
  }
  await load();
}

void main().catch(() => {});
