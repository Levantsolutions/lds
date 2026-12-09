/**
 * AI usage pricing: the margin on AI work done through Less Usage, credit
 * top-up limits, and the free-AI-usage promotion. Plan prices and free trials
 * are on the Plans page. Saved values show on the website, in customers'
 * accounts, at checkout and in the relay within a minute.
 */
import { h, notice, toast } from "../lib/dom";
import { dateTime } from "../lib/format";
import { actionButton, api, can, card, failed, fieldEl, pad, pageHead, startAdmin, view } from "../lib/admin";
import { dollars, fillTemplate, hasFreeUsage, type Pricing } from "../lib/pricing";

type Field = { key: keyof Pricing; label: string; hint: string; unit: "usd" | "days" | "percent" };

const GROUPS: { title: string; sub: string; fields: Field[] }[] = [
  {
    title: "AI usage",
    sub: "Customers pay for AI work done through Less Usage from prepaid credit. With their own AI key, you don’t bill them for anything.",
    fields: [
      { key: "usage_margin_percent", label: "Margin on AI usage, in percent", hint: "0 means customers pay exactly the AI provider’s price (at cost). 25 would add 25%.", unit: "percent" },
      { key: "topup_min_cents", label: "Smallest credit top-up, in US dollars", hint: "", unit: "usd" },
      { key: "topup_max_cents", label: "Largest credit top-up, in US dollars", hint: "", unit: "usd" },
    ],
  },
  {
    title: "Promotion: free AI usage",
    sub: "Off when 0. When on, each customer gets this much AI work free while Less Usage is free (or during a plan’s free trial, when you charge for plans). You pay the AI provider for it yourself.",
    fields: [
      { key: "trial_free_usage_monthly_cents", label: "Free AI usage per customer per month, in US dollars", hint: "0 = none (customers pay for AI usage from day one).", unit: "usd" },
      { key: "trial_free_usage_daily_cents", label: "Most of it per day, in US dollars", hint: "Stops one customer using a whole month’s amount in a day.", unit: "usd" },
    ],
  },
];

const toInput = (f: Field, v: number) => (f.unit === "usd" ? (v / 100).toFixed(2) : String(v));
function fromInput(f: Field, raw: string): number | null {
  const t = raw.trim().replace(/^\$/, "");
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const n = Number(t);
  if (f.unit === "usd") return Math.round(n * 100);
  return Number.isInteger(n) ? n : null;
}

/** How the website will read with these values. */
function preview(p: Pricing): HTMLElement {
  const lines = [
    hasFreeUsage(p)
      ? fillTemplate("{free_usage} of AI work free each month (up to ", p) + dollars(p.trial_free_usage_daily_cents) + " a day). Beyond that, prepaid credit, or free with their own AI key."
      : fillTemplate("Customers pay only for AI work through Less Usage: prepaid credit at the AI provider’s price + {margin}. With their own AI key, it’s free.", p),
    fillTemplate("Credit top-ups from {topup_min} to {topup_max}.", p),
  ];
  return h("ul", { class: "bullets" }, ...lines.map((l) => h("li", {}, l)));
}

async function main(): Promise<void> {
  const me = await startAdmin(["pricing.manage", "finance.view"]);
  async function load(): Promise<void> {
    try {
      const r = await api.get("/pricing");
      const current: Pricing = r.pricing;
      const editable = can(me, "pricing.manage");
      const inputs = new Map<keyof Pricing, HTMLInputElement>();
      const previewBox = h("div", {}, preview(current));
      const read = (): Pricing | string => {
        const next = { ...current };
        for (const g of GROUPS) {
          for (const f of g.fields) {
            const v = fromInput(f, inputs.get(f.key)!.value);
            if (v === null) return `Check “${f.label}”: use a number${f.unit === "usd" ? " like 3 or 2.50" : " like 90"}.`;
            next[f.key] = v;
          }
        }
        return next;
      };
      const cards = GROUPS.map((g) =>
        card(
          g.title,
          g.sub,
          pad(
            ...g.fields.map((f) => {
              const el = fieldEl({ name: f.key, label: f.label, type: "text", value: toInput(f, current[f.key]), hint: f.hint || undefined });
              const input = el.querySelector<HTMLInputElement>("input")!;
              input.inputMode = "decimal";
              input.disabled = !editable;
              input.addEventListener("input", () => {
                const n = read();
                if (typeof n !== "string") previewBox.replaceChildren(preview(n));
              });
              inputs.set(f.key, input);
              return el;
            }),
          ),
        ),
      );
      const save = actionButton(
        "Save and publish",
        "btn-primary",
        async () => {
          const next = read();
          if (typeof next === "string") throw new Error(next);
          const res = await api.post("/pricing", next);
          if (res.note) toast(res.note);
        },
        {
          done: "Saved. The website, customers’ accounts and checkout show it within a minute.",
          after: load,
          confirm: {
            title: "Publish these prices?",
            body: "Visitors and customers see them within a minute. Everything is recorded in the activity log.",
            yes: "Publish",
          },
        },
      );
      view().replaceChildren(
        h(
          "div",
          { class: "stack" },
          pageHead(
            "AI usage pricing",
            `What customers pay for AI work done through Less Usage, and promotions. Plan prices and free trials are on the Plans page. ${r.updated_at ? `Last changed ${dateTime(r.updated_at)}${r.updated_by ? ` by ${r.updated_by}` : ""}.` : "These are the starting values; nothing has been changed yet."}`,
            editable ? save : null,
          ),
          card("How it will read on the website", "Updates as you type.", pad(previewBox)),
          ...cards,
        ),
      );
    } catch (err) {
      failed(err);
    }
  }
  await load();
}

void main();
