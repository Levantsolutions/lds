/**
 * Plans: the switch for charging for plans, and the plans themselves (name,
 * monthly price, free trial, what's included, offered or not). While the
 * switch is off, Less Usage is free and customers pay only for AI work
 * through Less Usage. Changes reach the website, accounts and checkout within
 * two minutes, and are recorded in the activity log.
 */
import { h, notice, toast } from "../lib/dom";
import { dateTime } from "../lib/format";
import { actionButton, api, can, card, confirmDialog, failed, fieldEl, pad, pageHead, startAdmin, view } from "../lib/admin";
import { dollars, trialLength } from "../lib/pricing";

interface PlanDef {
  id: string;
  name: string;
  description: string;
  monthly_price_cents: number;
  trial_days: number;
  features: string[];
  active: boolean;
}
interface Settings {
  charging: boolean;
  plans: PlanDef[];
}
interface Resp {
  settings: Settings;
  updated_at: string | null;
  updated_by: string | null;
  stripe: boolean;
  subscribers: Record<string, number>;
}

function button(text: string, cls: string, run: () => unknown, disabled = false): HTMLButtonElement {
  const b = h("button", { class: `btn ${cls}`, type: "button", disabled });
  b.textContent = text;
  b.addEventListener("click", () => void run());
  return b;
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32) || "plan";

/** How the plans read on the website and the Billing page. */
function previewOf(s: Settings): HTMLElement {
  if (!s.charging) {
    return h(
      "div",
      { class: "stack-sm" },
      h("p", {}, h("strong", {}, "Free. "), "Less Usage costs nothing. Customers pay only for AI work done through Less Usage, from prepaid credit; with their own AI key it’s completely free."),
      h("p", { class: "hint" }, "Your plans are kept, ready for when you switch charging on."),
    );
  }
  const offered = s.plans.filter((p) => p.active);
  return h(
    "div",
    { class: "plan-grid" },
    ...offered.map((p) =>
      h(
        "div",
        { class: "plan-card" },
        h("h3", {}, p.name || "Untitled plan"),
        p.description ? h("p", { class: "hint" }, p.description) : null,
        h("p", { class: "plan-price" }, h("strong", {}, dollars(p.monthly_price_cents)), " a month"),
        p.trial_days > 0 ? h("p", { class: "hint" }, `Free for the first ${trialLength(p.trial_days)}. No card needed to start.`) : null,
        p.features.length ? h("ul", { class: "bullets" }, ...p.features.map((f) => h("li", {}, f))) : null,
      ),
    ),
  );
}

async function main(): Promise<void> {
  const me = await startAdmin(["pricing.manage", "finance.view"]);
  const editable = can(me, "pricing.manage");

  async function load(): Promise<void> {
    let r: Resp;
    try {
      r = await api.get<Resp>("/plans");
    } catch (err) {
      failed(err);
      return;
    }
    const saved = r.settings;
    const draft: Settings = structuredClone(saved);
    const fresh = new Set<string>(); // plans added on this page, whose code can still change
    let dirty = false;
    const previewBox = h("div", {});
    const list = h("div", { class: "stack" });
    const refresh = () => previewBox.replaceChildren(previewOf(draft));
    const touch = () => {
      dirty = true;
      refresh();
    };

    function money(v: string): number | null {
      const t = v.trim().replace(/^\$/, "");
      return /^\d+(\.\d{1,2})?$/.test(t) ? Math.round(Number(t) * 100) : null;
    }

    function planCard(p: PlanDef, i: number): HTMLElement {
      const subs = r.subscribers[p.id] ?? 0;
      const input = (el: HTMLElement) => el.querySelector<HTMLInputElement | HTMLTextAreaElement>("input, textarea")!;
      const name = fieldEl({ name: "name", label: "Name", value: p.name, max: 40, hint: "Shown to customers, for example “Standard” or “Team”." });
      const code = fieldEl({ name: "id", label: "Code", value: p.id, max: 32, hint: fresh.has(p.id) ? "Fills in from the name. Can’t change once saved." : "Fixed: it names the plan’s Stripe price." });
      const desc = fieldEl({ name: "description", label: "One line about it", value: p.description, max: 160 });
      const price = fieldEl({ name: "price", label: "Monthly price, in US dollars", value: (p.monthly_price_cents / 100).toFixed(2), hint: "For example 3 or 9.50." });
      const trial = fieldEl({ name: "trial", label: "Free trial, in days", value: String(p.trial_days), hint: "For someone starting their first plan. 0 = none. 90 shows as “3 months”." });
      const feats = fieldEl({ name: "features", label: "What’s included, one per line", type: "textarea", rows: 4, value: p.features.join("\n"), hint: "Up to 8 lines." });
      const offered = fieldEl({ name: "active", label: "Offered to customers", type: "checkbox", value: p.active ? "1" : "", hint: subs ? "Customers already on it keep it." : undefined });
      const nameIn = input(name);
      const codeIn = input(code);
      if (!fresh.has(p.id)) codeIn.disabled = true;
      input(price).inputMode = "decimal";
      input(trial).inputMode = "numeric";
      for (const el of [name, code, desc, price, trial, feats, offered]) input(el).disabled ||= !editable;

      nameIn.addEventListener("input", () => {
        p.name = nameIn.value;
        if (fresh.has(p.id)) {
          fresh.delete(p.id);
          p.id = slug(nameIn.value);
          fresh.add(p.id);
          codeIn.value = p.id;
        }
        touch();
      });
      codeIn.addEventListener("input", () => {
        fresh.delete(p.id);
        p.id = codeIn.value.trim();
        fresh.add(p.id);
        touch();
      });
      input(desc).addEventListener("input", () => ((p.description = input(desc).value), touch()));
      input(price).addEventListener("input", () => {
        const c = money(input(price).value);
        if (c !== null) p.monthly_price_cents = c;
        touch();
      });
      input(trial).addEventListener("input", () => {
        const d = Number(input(trial).value);
        if (Number.isInteger(d) && d >= 0) p.trial_days = d;
        touch();
      });
      input(feats).addEventListener("input", () => {
        p.features = input(feats).value.split("\n").map((l) => l.trim()).filter(Boolean);
        touch();
      });
      const box = offered.querySelector<HTMLInputElement>("input")!;
      box.addEventListener("change", () => ((p.active = box.checked), touch()));

      const move = (d: -1 | 1) => {
        const j = i + d;
        if (j < 0 || j >= draft.plans.length) return;
        [draft.plans[i], draft.plans[j]] = [draft.plans[j]!, draft.plans[i]!];
        touch();
        draw();
      };
      const remove = async () => {
        if (subs) return toast(`“${p.name}” has customers on it. Untick “Offered to customers” instead.`);
        if (!(await confirmDialog({ title: `Delete “${p.name || "this plan"}”?`, body: "It disappears when you save.", yes: "Delete", danger: true }))) return;
        draft.plans.splice(i, 1);
        touch();
        draw();
      };
      const tools = editable
        ? h(
            "div",
            { class: "actions" },
            button("Move up", "btn-ghost btn-sm", () => move(-1), i === 0),
            button("Move down", "btn-ghost btn-sm", () => move(1), i === draft.plans.length - 1),
            button("Delete", "btn-ghost btn-sm", remove),
          )
        : null;
      const tag = i === draft.plans.findIndex((x) => x.active) ? " · new customers start on this one" : "";
      return card(
        `${p.name || "Untitled plan"}${tag}`,
        subs ? `${subs} customer${subs === 1 ? "" : "s"} on this plan.` : "No customers on this plan yet.",
        pad(h("div", { class: "grid-2" }, name, code), desc, h("div", { class: "grid-2" }, price, trial), feats, offered, tools),
      );
    }

    function draw(): void {
      list.replaceChildren(...draft.plans.map(planCard));
      refresh();
    }

    // The switch saves at once (like the Features page): it changes what every customer pays.
    const sw = h("button", { class: "toggle", type: "button", role: "switch", "aria-checked": String(saved.charging), "aria-label": "Charge for plans", disabled: !editable });
    sw.addEventListener("click", async () => {
      const next = !saved.charging;
      const ok = await confirmDialog({
        title: next ? "Start charging for plans?" : "Make Less Usage free?",
        body: next
          ? `Within two minutes, customers need a plan to use Less Usage’s AI. New customers start the first offered plan${saved.plans.find((p) => p.active)?.trial_days ? "’s free trial" : ""}; everyone else chooses a plan on their Billing page.${dirty ? " Unsaved changes to the plans below are discarded." : ""}`
          : `Within two minutes, Less Usage is free for everyone: no plan, no trial, no card. Customers pay only for AI work through Less Usage. Existing subscriptions in Stripe aren’t cancelled by this.${dirty ? " Unsaved changes to the plans below are discarded." : ""}`,
        yes: next ? "Start charging" : "Make it free",
        danger: next,
      });
      if (!ok) return;
      sw.disabled = true;
      try {
        await api.post("/plans", { ...saved, charging: next });
        toast(next ? "Charging for plans is on." : "Less Usage is free.");
        await load();
      } catch (err) {
        sw.disabled = false;
        toast(err instanceof Error ? err.message : "Couldn’t save. Please try again.");
      }
    });

    const add = editable
      ? button("Add a plan", "btn-secondary", () => {
          if (draft.plans.length >= 6) return toast("Keep it to 6 plans at most.");
          let id = "new-plan";
          for (let n = 2; draft.plans.some((p) => p.id === id); n++) id = `new-plan-${n}`;
          fresh.add(id);
          draft.plans.push({ id, name: "", description: "", monthly_price_cents: 900, trial_days: 0, features: [], active: true });
          touch();
          draw();
        })
      : null;

    const save = editable
      ? actionButton(
          "Save plans",
          "btn-primary",
          async () => {
            const res = await api.post<{ note: string | null }>("/plans", { ...draft, charging: saved.charging });
            if (res.note) toast(res.note);
          },
          {
            done: "Saved. The website, customers’ accounts and checkout show it within two minutes.",
            after: load,
            confirm: {
              title: "Save these plans?",
              body: saved.charging
                ? "Customers see them within two minutes. A new price applies to new subscriptions only; existing subscribers keep theirs."
                : "Less Usage stays free. The plans are kept ready for when you switch charging on.",
              yes: "Save",
            },
          },
        )
      : null;

    const state = saved.charging
      ? notice("info", "Customers need a plan", "New customers start the first offered plan’s free trial (no card). Anyone without a live plan chooses one on their Billing page.")
      : notice("good", "Less Usage is free for everyone", "No plan, no trial, no card. Customers pay only for AI work done through Less Usage (prepaid credit). With their own AI key, it costs them nothing.");

    view().replaceChildren(
      h(
        "div",
        { class: "stack" },
        pageHead(
          "Plans",
          `Choose whether Less Usage charges for plans, and set the plans and their prices. ${r.updated_at ? `Last changed ${dateTime(r.updated_at)}${r.updated_by ? ` by ${r.updated_by}` : ""}.` : "These are the starting plans; nothing has been changed yet."}`,
          save,
        ),
        card(
          null,
          null,
          pad(
            h(
              "div",
              { class: "feature-row" },
              h(
                "div",
                { class: "stack-sm" },
                h("h3", { class: "sub-head" }, "Charge for plans · ", h("strong", {}, saved.charging ? "On" : "Off")),
                h("p", {}, "Off: Less Usage is free. On: customers pay the monthly price of a plan below, as well as for AI work."),
              ),
              sw,
            ),
            state,
          ),
        ),
        r.stripe ? null : h("p", { class: "hint" }, "Payments aren’t switched on yet. Prices are sent to Stripe when they are."),
        card("How customers see it", "Updates as you type.", pad(previewBox)),
        h("h2", { class: "sub-head" }, "Your plans"),
        list,
        add,
        h("p", { class: "hint" }, "AI usage prices (the margin and credit top-ups) are on ", h("a", { href: "/admin/pricing.html" }, "AI usage pricing"), "."),
      ),
    );
    draw();
  }
  await load();
}

void main();
