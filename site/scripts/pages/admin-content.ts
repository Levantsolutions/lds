/** Home text and the announcement banner: edit drafts, then publish them all at once. */
import { h } from "../lib/dom";
import { dateTime } from "../lib/format";
import { actionButton, api, badge, can, card, failed, fieldEl, pad, pageHead, startAdmin, view } from "../lib/admin";

async function main(): Promise<void> {
  const me = await startAdmin(["site.edit", "site.publish"]);
  async function load(): Promise<void> {
    try {
      const r = await api.get("/site/content");
      const groups = new Map<string, any[]>();
      for (const it of r.items) groups.set(it.group, [...(groups.get(it.group) ?? []), it]);
      const inputs: HTMLElement[] = [];
      const cards = [...groups.entries()].map(([g, items]) =>
        card(
          g,
          null,
          pad(
            ...items.map((it) => {
              const long = it.max > 160;
              const f = fieldEl({ name: it.key, label: it.label, type: long ? "textarea" : "text", rows: 3, value: it.draft ?? "", max: it.max, hint: it.help || undefined });
              const input = f.querySelector<HTMLElement>("input,textarea")!;
              (input as HTMLInputElement).disabled = !can(me, "site.edit");
              inputs.push(input);
              const live = it.published ? `Live: “${it.published.length > 80 ? `${it.published.slice(0, 80)}…` : it.published}”` : "Live: the built-in wording";
              const changed = (it.draft ?? "") !== (it.published ?? "") && it.draft !== null;
              f.append(h("span", { class: "hint" }, live, changed ? " " : "", changed ? badge("Not published", "warn") : ""));
              return f;
            }),
          ),
        ),
      );
      const save = () => {
        const items: Record<string, string> = {};
        for (const i of inputs) items[(i as HTMLInputElement).name] = (i as HTMLInputElement).value;
        return api.post("/site/content", { items });
      };
      const last = r.items.map((i: any) => i.published_at).filter(Boolean).sort().pop();
      view().replaceChildren(
        h(
          "div",
          { class: "stack" },
          pageHead(
            "Home text & banner",
            `Change the words on the home page and show an announcement across the top of the public pages. Leave a box empty to keep the built-in wording.${last ? ` Last published ${dateTime(last)}.` : ""}`,
            can(me, "site.edit") ? actionButton("Save drafts", "btn-secondary", save, { done: "Drafts saved.", after: load }) : null,
            can(me, "site.publish")
              ? actionButton(
                  "Publish",
                  "btn-primary",
                  async () => {
                    if (can(me, "site.edit")) await save();
                    await api.post("/site/content/publish");
                  },
                  { done: "Published. Visitors see it within a minute.", after: load, confirm: { title: "Publish these changes?", body: "Visitors see the new wording within a minute.", yes: "Publish" } },
                )
              : null,
          ),
          ...cards,
        ),
      );
    } catch (err) {
      failed(err);
    }
  }
  await load();
}

void main().catch(() => {});
