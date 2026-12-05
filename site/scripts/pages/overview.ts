/** Overview: the four tiles, the chart and recent requests, for one date range. */
import { ApiError } from "../lib/api";
import { UsageChart, legend } from "../lib/chart";
import { $, h, notice, setText } from "../lib/dom";
import { rangeFilter, showRange } from "../lib/range";
import { date, modeName, money, shortDate, tokens } from "../lib/format";
import { startShell } from "../lib/shell";
import { loadSummary, recentTable, type Range, type Summary } from "../lib/usage";

const MODEL_NAMES: Record<string, string> = { "claude-opus-5-5": "Claude Opus 5.5", "claude-sonnet-5-5": "Claude Sonnet 5.5", "claude-haiku-5-5": "Claude Haiku 5.5" };

function bigTokens(n: number): string {
  return n >= 1_000_000 ? `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M` : tokens(n);
}

function renderTiles(s: Summary, trial: boolean): void {
  const t = s.tiles;
  setText("#t-spend", money(t.spend.micros));
  setText(
    "#t-spend-sub",
    trial && t.spend.micros === 0 ? "Trial usage is free" : `Prepaid usage ${money(t.spend.usage_micros)} · plan ${money(t.spend.subscription_micros)}`,
  );
  setText("#t-saved", bigTokens(t.tokens_saved.tokens));
  setText("#t-saved-sub", t.requests ? `Across ${tokens(t.requests)} request${t.requests === 1 ? "" : "s"}` : "No requests in this range");
  setText("#t-dollars", money(t.dollars_saved.micros));
  const b = t.dollars_saved.basis;
  setText("#t-dollars-sub", `At ${MODEL_NAMES[b.model] ?? b.model}'s list price, $${b.usd_per_mtok} per million input tokens (as of ${date(b.as_of)})`);
  if (t.biggest_save) {
    setText("#t-biggest", `${tokens(t.biggest_save.tokens)} tokens`);
    setText("#t-biggest-sub", `${shortDate(t.biggest_save.at)} · ${modeName(t.biggest_save.mode).toLowerCase()}`);
  } else {
    setText("#t-biggest", "—");
    setText("#t-biggest-sub", "No saves in this range yet");
  }
}

async function main(): Promise<void> {
  const me = await startShell();
  const trial = me.plan?.status === "trialing";
  const chart = new UsageChart($("#chart"));
  $("#legend").append(legend());

  const toggle = $("#table-toggle");
  toggle.addEventListener("click", () => {
    const show = toggle.getAttribute("aria-pressed") !== "true";
    toggle.setAttribute("aria-pressed", String(show));
    toggle.textContent = show ? "Hide table" : "Show as table";
    chart.toggleTable(show);
  });

  let range: Range = rangeFilter(
    (r) => {
      range = r;
      void load();
    },
    (n) => $("#load-error").replaceChildren(n),
  );

  const dash = $("#dashboard");
  let first = true;
  async function load(): Promise<void> {
    dash.classList.add("loading");
    $("#load-error").replaceChildren();
    try {
      const s = await loadSummary(range);
      renderTiles(s, trial);
      chart.set(s.chart);
      $("#recent").replaceChildren(recentTable(s.recent, { empty: "Requests your coding tool hands to Less Usage appear here." }));
      showRange(s.range.from, s.range.to);
      if (first && s.tiles.requests === 0 && s.tiles.stepped_aside === 0) {
        const gs = $("#getting-started");
        gs.replaceChildren(
          notice(
            "info",
            "Connect your coding tool to start saving",
            h("p", {}, "Add Less Usage to Claude or your code editor from its extension store. Your first saved read shows up here. ", h("a", { href: "/app/install.html" }, "How to connect your apps")),
          ),
        );
        gs.hidden = false;
      }
      first = false;
    } catch (err) {
      $("#load-error").replaceChildren(notice("bad", "Couldn't load your usage", err instanceof ApiError ? err.message : "Please reload the page."));
    } finally {
      dash.classList.remove("loading");
    }
  }

  await load();
}

void main();
