/**
 * Pricing & promotions: the trial length, the monthly price, free AI usage
 * during the trial, top-up limits and the usage margin. Saved values show on
 * the website, in customers' accounts, at checkout and in the relay within a
 * minute; nothing else needs changing.
 */
import { h, notice, toast } from "../lib/dom";
import { dateTime } from "../lib/format";
import { actionButton, api, can, card, failed, fieldEl, pad, pageHead, startAdmin, view } from "../lib/admin";
import { dollars, fillTemplate, hasFreeUsage, hasTrial, type Pricing } from "../lib/pricing";

type Field = { key: keyof Pricing; label: string; hint: string; unit: "usd" | "days" | "percent" };

const GROUPS: { title: string; sub: string; fields: Field[] }[] = [
  {
    title: "Free trial",
    sub: "How long new customers use Less Usage for free. It applies to people who sign up from now on.",
    fields: [{ key: "trial_days", label: "Free trial length, in days", hint: "90 days shows as “3 months”. 0 means no free trial.", unit: "days" }],
  },
  {
    title: "Plan price",
    sub: "What customers pay each month after the trial. New subscriptions use the new price; people already subscribed keep the price they signed up at.",
    fields: [{ key: "monthly_price_cents", label: "Monthly price, in US dollars", hint: "For example 3 or 2.50.", unit: "usd" }],
  },
  {
    title: "AI usage",
    sub: "Customers pay for the AI work from prepaid credit (or use their own AI key, which you don't bill for).",
    fields: [
      { key: "usage_margin_percent", label: "Margin on AI usage, in percent", hint: "25 means customers pay the AI provider’s price plus 25%.", unit: "percent" },
      { key: "topup_min_cents", label: "Smallest credit top-up, in US dollars", hint: "", unit: "usd" },
      { key: "topup_max_cents", label: "Largest credit top-up, in US dollars", hint: "", unit: "usd" },
    ],
  },
  {
    title: "Promotion: free AI usage during the trial",
    sub: "Off when 0. When on, you pay the AI provider for this usage yourself, up to these amounts per customer.",
    fields: [
      { key: "trial_free_usage_monthly_cents", label: "Free AI usage per month during the trial, in US dollars", hint: "0 = none (customers pay for AI usage from day one).", unit: "usd" },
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
    hasTrial(p) ? fillTemplate("Start your free {trial_adj} trial · Less Usage is free for {trial}. No card needed.", p) : "No free trial: customers start paying for the plan straight away.",
    hasFreeUsage(p)
      ? fillTemplate("{free_usage} of AI work included each month of the trial (up to ", p) + dollars(p.trial_free_usage_daily_cents) + " a day). Beyond that, prepaid credit or their own AI key."
      : fillTemplate("They pay only for the AI work: prepaid credit (the AI provider’s price + {margin}), or free with their own AI key.", p),
    fillTemplate(hasTrial(p) ? "Then {price} a month." : "{price} a month.", p),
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
            body: "Visitors and customers see them within a minute. A new monthly price applies to new subscriptions only; existing subscribers keep theirs. Everything is recorded in the activity log.",
            yes: "Publish",
          },
        },
      );
      view().replaceChildren(
        h(
          "div",
          { class: "stack" },
          pageHead(
            "Pricing & promotions",
            `Change prices and promotions here, at any time, without any code. ${r.updated_at ? `Last changed ${dateTime(r.updated_at)}${r.updated_by ? ` by ${r.updated_by}` : ""}.` : "These are the starting values; nothing has been changed yet."}`,
            editable ? save : null,
          ),
          r.stripe ? null : h("p", { class: "hint" }, "Payments aren’t switched on yet. A new price is sent to Stripe when they are."),
          r.stripe_price_cents != null && r.stripe_price_cents !== current.monthly_price_cents
            ? notice(
                "warn",
                `Stripe charges new subscribers ${dollars(r.stripe_price_cents)} a month`,
                `This page says ${dollars(current.monthly_price_cents)}. Press “Save and publish” to make Stripe charge ${dollars(current.monthly_price_cents)}. People already subscribed keep their price.`,
              )
            : null,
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
