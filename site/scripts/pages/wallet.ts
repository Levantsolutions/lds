/** Prepaid credit: balance, add credit, and the history of the ledger. */
import { applyPricing, fillTemplate, hasFreeUsage, isFree, pricingOf } from "../lib/pricing";
import { ApiError, getJSON } from "../lib/api";
import { $, h, notice, setText } from "../lib/dom";
import { date, money } from "../lib/format";
import { startShell } from "../lib/shell";

interface Wallet {
  balance_micros: number;
  held_micros: number;
  ledger: Array<{ at: string; kind: string; delta_micros: number }>;
}

const KINDS: Record<string, string> = {
  topup: "Credit added",
  usage: "Usage",
  admin_credit: "Credit from Less Usage",
  admin_debit: "Correction",
  refund: "Returned to you",
};

interface Row {
  label: string;
  when: string;
  delta: number;
  count: number;
}

/** One row per top-up; usage rows on the same local day are combined. */
function group(ledger: Wallet["ledger"]): Row[] {
  const out: Row[] = [];
  for (const e of ledger) {
    const dayKey = new Date(e.at).toLocaleDateString("en-CA");
    const last = out[out.length - 1];
    if (
      e.kind === "usage" &&
      last &&
      last.label === "Usage" &&
      last.when === dayKey
    ) {
      last.delta += e.delta_micros;
      last.count += 1;
      continue;
    }
    out.push({
      label: KINDS[e.kind] ?? e.kind,
      when: dayKey,
      delta: e.delta_micros,
      count: 1,
    });
  }
  return out;
}

function parseDollars(v: string): number | null {
  const m = /^\$?\s*(\d{1,3}(?:,?\d{3})*|\d+)(?:\.(\d{1,2}))?$/.exec(v.trim());
  if (!m) return null;
  return (
    Number(m[1]!.replaceAll(",", "")) * 100 +
    Number((m[2] ?? "0").padEnd(2, "0"))
  );
}

async function main(): Promise<void> {
  const me = await startShell();
  // Less Usage itself costs nothing: while it's free for everyone, or during a plan's trial.
  const free = isFree(me);
  const trial = free || me.plan?.status === "trialing";
  const pricing = pricingOf(me);
  applyPricing(pricing);
  // Preset amounts below the smallest top-up aren't offered.
  for (const r of document.querySelectorAll<HTMLInputElement>("input[name=amount]")) {
    if (r.value !== "custom" && (Number(r.value) < pricing.topup_min_cents || Number(r.value) > pricing.topup_max_cents)) r.closest<HTMLElement>(".amount")!.hidden = true;
  }

  async function load(): Promise<void> {
    try {
      const w = await getJSON<Wallet>("/api/wallet");
      setText("#balance", money(w.balance_micros));
      if (w.held_micros > 0) {
        const held = $("#held");
        held.textContent = `${money(w.held_micros, { precise: true })} is set aside for requests running right now. Whatever they don’t use comes straight back.`;
        held.hidden = false;
      }
      setText(
        "#balance-note",
        trial
          ? hasFreeUsage(pricing)
            ? fillTemplate("The first {free_usage} of AI work each month is free. Prepaid credit covers anything beyond that.", pricing)
            : w.balance_micros <= 0
              ? `${free ? "Less Usage itself is free" : "Your trial makes Less Usage itself free"}. The AI work it does for you is paid from this credit, so add some to start saving tokens. Or use your own AI key, which is free.`
              : fillTemplate(`${free ? "Less Usage itself is free" : "Your trial makes Less Usage itself free"}. The AI work is paid from this credit, at the AI provider’s price + {margin}.`, pricing)
          : w.balance_micros <= 0
            ? "Your balance is empty, so your coding tool is working as usual, without the savings. Add credit to start saving again."
            : "When the balance runs out, your coding tool simply works as usual, without the savings, until you add more.",
      );
      const rows = group(w.ledger);
      $("#history").replaceChildren(
        rows.length === 0
          ? h(
              "div",
              { class: "empty" },
              h("strong", {}, "Nothing yet"),
              "Credit you add and usage it pays for will be listed here.",
            )
          : h(
              "table",
              { class: "table" },
              h(
                "thead",
                {},
                h(
                  "tr",
                  {},
                  h("th", { scope: "col" }, "Date"),
                  h("th", { scope: "col" }, "What"),
                  h("th", { scope: "col", class: "num" }, "Amount"),
                ),
              ),
              h(
                "tbody",
                {},
                ...rows.map((r) =>
                  h(
                    "tr",
                    {},
                    h("td", { class: "muted" }, date(`${r.when}T12:00:00`)),
                    h(
                      "td",
                      {},
                      r.label === "Usage" && r.count > 1
                        ? `Usage (${r.count} requests)`
                        : r.label,
                    ),
                    h(
                      "td",
                      { class: `num ${r.delta >= 0 ? "pos" : ""}` },
                      `${r.delta >= 0 ? "+" : "−"}${money(Math.abs(r.delta), { precise: true })}`,
                    ),
                  ),
                ),
              ),
            ),
      );
    } catch (err) {
      $("#page-msg").replaceChildren(
        notice(
          "bad",
          "Couldn't load your credit",
          err instanceof ApiError ? err.message : "Please reload the page.",
        ),
      );
    }
  }

  const form = $("#topup-form") as HTMLFormElement;
  const customField = $("#custom-field");
  const customInput = $("#custom-amount") as HTMLInputElement;
  form.addEventListener("change", (e) => {
    const t = e.target as HTMLInputElement;
    if (t.name !== "amount") return;
    customField.hidden = t.value !== "custom";
    if (t.value === "custom") customInput.focus();
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    $("#topup-error").replaceChildren();
    const choice =
      (
        form.querySelector(
          "input[name=amount]:checked",
        ) as HTMLInputElement | null
      )?.value ?? "1000";
    const cents =
      choice === "custom" ? parseDollars(customInput.value) : Number(choice);
    if (
      cents === null ||
      !Number.isInteger(cents) ||
      cents < pricing.topup_min_cents ||
      cents > pricing.topup_max_cents
    ) {
      $("#topup-error").replaceChildren(
        notice(
          "warn",
          "Check the amount",
          fillTemplate("Enter an amount between {topup_min} and {topup_max}, like 25 or 25.50.", pricing),
        ),
      );
      customInput.focus();
      return;
    }
    location.assign(`/checkout/?purpose=topup&amount=${cents}`);
  });

  await load();
  // Back from Stripe Checkout: the credit arrives by webhook a moment later.
  if (new URLSearchParams(location.search).has("checkout")) {
    history.replaceState(null, "", location.pathname);
    $("#page-msg").replaceChildren(
      notice(
        "good",
        "Thanks, your payment went through",
        "The credit shows here within a few seconds.",
      ),
    );
    for (const wait of [2_000, 5_000, 10_000]) {
      await new Promise((r) => setTimeout(r, wait));
      await load();
    }
  }
}

void main();
