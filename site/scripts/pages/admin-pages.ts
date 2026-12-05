/** Website pages: every page the team has written, live or draft. */
import { h } from "../lib/dom";
import { dateTime } from "../lib/format";
import { actionButton, api, badge, can, card, failed, formDialog, link, pageHead, startAdmin, table, view } from "../lib/admin";

async function main(): Promise<void> {
  const me = await startAdmin(["site.edit", "site.publish"]);
  try {
    const r = await api.get("/site/pages");
    const create = can(me, "site.edit")
      ? actionButton("New page", "btn-primary", () =>
          formDialog({
            title: "New website page",
            intro: "It starts as a draft: visitors can’t see it until it’s published.",
            fields: [
              { name: "title", label: "Title", max: 120, required: true },
              { name: "slug", label: "Web address", hint: "Lowercase letters, numbers and dashes. The page will be at /p/your-address.", max: 60, required: true },
            ],
            submit: "Create",
            onSubmit: async (v) => {
              const res = await api.post("/site/pages", { ...v, body: "" });
              location.assign(`/admin/page.html?id=${res.id}`);
            },
          }),
        )
      : null;
    view().replaceChildren(
      h(
        "div",
        { class: "stack" },
        pageHead("Website pages", "Pages such as About, FAQ or Terms. Write them here; they appear at /p/<address> and, if you choose, in the site’s top or bottom menu.", create),
        card(
          null,
          null,
          table(
            r.pages,
            [
              { label: "Title", cell: (p: any) => link(p.title, `/admin/page.html?id=${p.id}`) },
              { label: "Address", cell: (p: any) => (p.published ? h("a", { href: `/p/${p.slug}`, target: "_blank", rel: "noopener" }, `/p/${p.slug}`) : h("code", {}, `/p/${p.slug}`)) },
              { label: "Status", cell: (p: any) => (p.published ? h("span", {}, badge("Live", "good"), p.has_changes ? badge("Unpublished changes", "warn") : null) : badge("Draft")) },
              { label: "Menu", cell: (p: any) => ({ none: "—", header: "Top", footer: "Bottom" })[p.nav as string] ?? "—" },
              { label: "Last edited", cell: (p: any) => `${dateTime(p.updated_at)}${p.updated_by ? ` by ${p.updated_by}` : ""}` },
            ],
            "No pages yet. Create your first one.",
          ),
        ),
      ),
    );
  } catch (err) {
    failed(err);
  }
}

void main().catch(() => {});
