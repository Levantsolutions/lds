/** Audit log: every admin action, by whom and when. It can't be changed or deleted. */
import { h } from "../lib/dom";
import { dateTime } from "../lib/format";
import { api, card, failed, label, link, pageHead, startAdmin, table, view } from "../lib/admin";

async function main(): Promise<void> {
  await startAdmin("audit.view");
  const actor = h("input", { class: "input", type: "search", placeholder: "Who (email)", "aria-label": "Who" });
  const action = h(
    "select",
    { class: "input", "aria-label": "Kind of action" },
    ...[
      ["", "Every action"],
      ["customer", "Customer accounts"],
      ["ticket", "Support"],
      ["site", "Website"],
      ["staff", "Team, roles and invitations"],
      ["abuse", "Safety"],
      ["export", "Downloads"],
      ["key", "Access keys"],
      ["connect", "App connections"],
    ].map(([v, t]) => h("option", { value: v! }, t!)),
  );
  const form = h("form", { class: "filters" }, actor, action, h("button", { class: "btn btn-secondary btn-sm", type: "submit" }, "Filter"));
  const list = h("div", {});
  const more = h("button", { class: "btn btn-ghost btn-sm", type: "button" }, "Older entries");
  let offset = 0;
  let rows: any[] = [];
  view().replaceChildren(h("div", { class: "stack" }, pageHead("Audit log", "A permanent record: entries can’t be edited or removed, by anyone."), card(null, null, h("div", { class: "card-pad" }, form), list, h("div", { class: "card-pad" }, more))));

  async function load(reset: boolean): Promise<void> {
    if (reset) {
      offset = 0;
      rows = [];
    }
    try {
      const r = await api.get(`/audit?${new URLSearchParams({ actor: actor.value, action: action.value, offset: String(offset), limit: "100" })}`);
      rows = rows.concat(r.entries);
      offset += r.entries.length;
      more.hidden = r.entries.length < 100;
      list.replaceChildren(
        table(
          rows,
          [
            { label: "When", cell: (e: any) => dateTime(e.ts) },
            { label: "Who", cell: (e: any) => e.actor ?? "The customer" },
            { label: "What", cell: (e: any) => label(e.action.replace(".", ": ")) },
            { label: "Customer", cell: (e: any) => (e.target_user_id ? link(e.target ?? "Customer", `/admin/customer.html?id=${e.target_user_id}`) : "—") },
            { label: "Details", cell: (e: any) => h("code", { class: "details" }, JSON.stringify(e.details)) },
          ],
          "No entries match.",
        ),
      );
    } catch (err) {
      failed(err);
    }
  }
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    void load(true);
  });
  more.addEventListener("click", () => void load(false));
  await load(true);
}

void main().catch(() => {});
