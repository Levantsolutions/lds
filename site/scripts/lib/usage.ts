/** The usage summary from /api/usage/summary, and the shared recent-requests table. */
import { getJSON } from "./api";
import { h } from "./dom";
import { dateTime, modeName, money, tokens } from "./format";
import type { Point } from "./chart";

export interface Summary {
  range: { from: string; to: string; tz: string; days: number };
  tiles: {
    spend: { micros: number; usage_micros: number; subscription_micros: number };
    tokens_saved: { estimated: true; tokens: number };
    dollars_saved: { estimated: true; micros: number; basis: { model: string; usd_per_mtok: number; as_of: string } };
    biggest_save: { estimated: true; tokens: number; at: string; mode: string } | null;
    requests: number;
    stepped_aside: number;
  };
  chart: Point[];
  recent: Array<{ at: string; mode: string; model: string | null; ok: boolean; error_code: string | null; input_units: number; output_units: number; cost_micros: number; funding: string | null }>;
}

export type Range = { kind: "period" } | { kind: "days"; days: number } | { kind: "custom"; from: string; to: string };

export function todayLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function daysAgo(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function loadSummary(r: Range, limit = 25): Promise<Summary> {
  const q = new URLSearchParams({ tz: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", limit: String(limit) });
  if (r.kind === "days") {
    q.set("from", daysAgo(r.days - 1));
    q.set("to", todayLocal());
  } else if (r.kind === "custom") {
    q.set("from", r.from);
    q.set("to", r.to);
  }
  return getJSON<Summary>(`/api/usage/summary?${q}`);
}

const MODELS: Record<string, string> = {
  "claude-haiku-5-5": "Claude Haiku 5.5",
  "claude-sonnet-5-5": "Claude Sonnet 5.5",
  "claude-opus-5-5": "Claude Opus 5.5",
};
export const modelName = (m: string | null) => (m ? (MODELS[m] ?? m) : "—");

export const REASONS: Record<string, string> = {
  provider_busy: "AI model busy",
  provider_unavailable: "AI model unreachable",
  provider_declined: "Declined by the AI model",
  provider_rejected: "Too large for the AI model",
  timeout: "Took too long",
  output_too_long: "New file too long",
  internal: "Problem on our side",
  provider_quota: "Problem on our side",
  provider_misconfigured: "Problem on our side",
  unexpected: "Problem on our side",
};

export function recentTable(rows: Summary["recent"], opts: { empty: string }): HTMLElement {
  if (rows.length === 0) return h("div", { class: "empty" }, h("strong", {}, "Nothing here yet"), opts.empty);
  return h(
    "table",
    { class: "table" },
    h(
      "thead",
      {},
      h(
        "tr",
        {},
        h("th", { scope: "col" }, "When"),
        h("th", { scope: "col" }, "Type"),
        h("th", { scope: "col" }, "Model"),
        h("th", { scope: "col", class: "num", title: "Tokens Less Usage read so your coding tool didn't have to" }, "Read for you"),
        h("th", { scope: "col", class: "num", title: "Tokens your coding tool received instead" }, "Sent back"),
        h("th", { scope: "col", class: "num" }, "Saved (est.)"),
        h("th", { scope: "col", class: "num" }, "Cost"),
        h("th", { scope: "col" }, "Result"),
      ),
    ),
    h(
      "tbody",
      {},
      ...rows.map((r) =>
        h(
          "tr",
          {},
          h("td", { class: "muted" }, dateTime(r.at)),
          h("td", {}, modeName(r.mode)),
          h("td", { class: "muted" }, modelName(r.model)),
          h("td", { class: "num" }, r.ok ? tokens(r.input_units) : "—"),
          h("td", { class: "num" }, r.ok ? tokens(r.output_units) : "—"),
          h("td", { class: "num" }, r.ok ? tokens(Math.max(0, r.input_units - r.output_units)) : "—"),
          h("td", { class: "num" }, r.funding === "trial" ? "Free (trial)" : money(r.cost_micros, { precise: true })),
          h("td", {}, r.ok ? h("span", { class: "badge badge-good" }, "Done") : h("span", { class: "badge badge-warn", title: "Your coding tool did this step itself. You weren't charged." }, `Stepped aside · ${REASONS[r.error_code ?? ""] ?? "not completed"}`)),
        ),
      ),
    ),
  );
}
