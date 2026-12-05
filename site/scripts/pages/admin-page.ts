/** Edit one website page: write on the left, see it as visitors will on the right; publish when ready. */
import { h, notice, toast } from "../lib/dom";
import { showSafeHtml } from "../lib/safe-html";
import { dateTime } from "../lib/format";
import { actionButton, api, badge, can, card, errorText, failed, fieldEl, pad, pageHead, qs, startAdmin, table, view, type AdminMe } from "../lib/admin";

const HELP = "# Heading · ## Smaller heading · **bold** · *italic* · [link text](https://…) · - list item · 1. numbered item · > quote · --- line";

async function main(): Promise<void> {
  const me = await startAdmin(["site.edit", "site.publish"]);
  await render(me, qs("id") ?? "");
}

async function render(me: AdminMe, id: string): Promise<void> {
  let d: any;
  try {
    d = await api.get(`/site/pages/${encodeURIComponent(id)}`);
  } catch (err) {
    failed(err);
    return;
  }
  const p = d.page;
  const edit = can(me, "site.edit");
  const pub = can(me, "site.publish");
  const title = fieldEl({ name: "title", label: "Title", value: p.title, max: 120 });
  const slug = fieldEl({ name: "slug", label: "Web address (/p/…)", value: p.slug, max: 60 });
  const summary = fieldEl({ name: "summary", label: "Summary for search engines and link previews", value: p.summary, max: 300 });
  const nav = fieldEl({ name: "nav", label: "Show in the site menu", type: "select", value: p.nav, options: [["none", "Not in a menu"], ["header", "Top menu"], ["footer", "Bottom menu"]] });
  const order = fieldEl({ name: "nav_order", label: "Menu position (lower comes first)", type: "number", value: String(p.nav_order) });
  const body = h("textarea", { class: "input editor-text", rows: "22", maxlength: "100000", "aria-label": "Page text" });
  body.value = p.body;
  const preview = h("div", { class: "prose preview", "aria-live": "polite" });
  const form = h("form", { class: "stack-sm" }, title, slug, summary, h("div", { class: "grid-2" }, nav, order));
  for (const el of form.querySelectorAll<HTMLInputElement>("input,select")) el.disabled = !edit;
  body.disabled = !edit;

  let timer = 0;
  const refreshPreview = async () => {
    try {
      const r = await api.post("/site/preview", { body: body.value });
      if (r.html) showSafeHtml(preview, r.html);
      else preview.replaceChildren(h("p", { class: "muted" }, "Nothing written yet."));
    } catch {
      /* the preview just doesn't update */
    }
  };
  body.addEventListener("input", () => {
    clearTimeout(timer);
    timer = window.setTimeout(refreshPreview, 400);
  });
  void refreshPreview();

  const values = () => {
    const v: Record<string, unknown> = {};
    for (const el of form.querySelectorAll<HTMLInputElement>("input,select")) v[el.name] = el.name === "nav_order" ? Number(el.value) : el.value;
    v.body = body.value;
    return v;
  };
  const save = () => api.post(`/site/pages/${id}`, values());
  const status = p.published_body !== null ? (p.title !== p.published_title || p.body !== p.published_body || p.summary !== p.published_summary ? [badge("Live", "good"), badge("Unpublished changes", "warn")] : [badge("Live", "good")]) : [badge("Draft")];

  view().replaceChildren(
    h(
      "div",
      { class: "stack" },
      pageHead(
        p.title,
        h("span", {}, ...status, p.published_at ? ` Published ${dateTime(p.published_at)}` : " Not published yet"),
        edit ? actionButton("Save draft", "btn-secondary", save, { done: "Draft saved." }) : null,
        pub
          ? actionButton(
              "Publish",
              "btn-primary",
              async () => {
                if (edit) await save();
                const r = await api.post(`/site/pages/${id}/publish`);
                toast(`Published at ${r.url}`);
              },
              { after: () => void render(me, id), confirm: { title: "Publish this page?", body: "Visitors will see what’s in the editor now. The previous version is kept in the history.", yes: "Publish" } },
            )
          : null,
        p.published_body !== null ? h("a", { class: "btn btn-ghost", href: `/p/${p.slug}`, target: "_blank", rel: "noopener" }, "View live page") : null,
      ),
      !edit ? notice("info", "Your role can publish but not edit", "Ask someone who can edit to make changes.") : null,
      card(null, null, pad(form)),
      h(
        "div",
        { class: "grid-2" },
        card("Text", HELP, pad(body)),
        card("Preview", "How visitors will see it.", pad(preview)),
      ),
      card(
        "Published versions",
        "Bring back an earlier version into the editor, then publish it again.",
        table(
          d.versions,
          [
            { label: "Published", cell: (v: any) => dateTime(v.published_at) },
            { label: "Title", cell: (v: any) => v.title },
            { label: "By", cell: (v: any) => v.published_by ?? "—" },
            {
              label: "",
              cell: (v: any) =>
                edit
                  ? actionButton("Bring back", "btn-ghost btn-sm", () => api.post(`/site/pages/${id}/restore/${v.id}`), {
                      done: "Earlier version is in the editor. Publish to make it live.",
                      after: () => void render(me, id),
                      confirm: { title: "Bring back this version?", body: "It replaces what’s in the editor now (unsaved changes are lost). Visitors see no change until you publish.", yes: "Bring back" },
                    })
                  : null,
            },
          ],
          "Not published yet.",
        ),
      ),
      pub
        ? card(
            "Take down",
            null,
            pad(
              h(
                "div",
                { class: "actions wrap" },
                p.published_body !== null
                  ? actionButton("Unpublish", "btn-secondary", () => api.post(`/site/pages/${id}/unpublish`), {
                      done: "Visitors can no longer see this page.",
                      after: () => void render(me, id),
                      confirm: { title: "Unpublish this page?", body: "Visitors will get “page not found”. The text stays here as a draft.", yes: "Unpublish" },
                    })
                  : null,
                actionButton(
                  "Delete page",
                  "btn-danger",
                  async () => {
                    await api.post(`/site/pages/${id}/delete`);
                    location.assign("/admin/pages.html");
                  },
                  { confirm: { title: "Delete this page for good?", body: "The page and all its versions are removed. This can’t be undone.", yes: "Delete", danger: true } },
                ),
              ),
            ),
          )
        : null,
    ),
  );
}

void main().catch((err) => toast(errorText(err)));
