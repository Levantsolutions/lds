/** Usage: totals and the list of requests for a date range. */
import { ApiError } from "../lib/api";
import { $, notice, setText } from "../lib/dom";
import { money, tokens } from "../lib/format";
import { rangeFilter, showRange } from "../lib/range";
import { startShell } from "../lib/shell";
import { loadSummary, recentTable, type Range } from "../lib/usage";

const LIMIT = 200;

async function main(): Promise<void> {
  await startShell();
  let range: Range = rangeFilter(
    (r) => {
      range = r;
      void load();
    },
    (n) => $("#load-error").replaceChildren(n),
  );
  const dash = $("#dashboard");

  async function load(): Promise<void> {
    dash.classList.add("loading");
    $("#load-error").replaceChildren();
    try {
      const s = await loadSummary(range, LIMIT);
      const t = s.tiles;
      setText("#u-requests", tokens(t.requests));
      setText("#u-aside", tokens(t.stepped_aside));
      setText("#u-saved", tokens(t.tokens_saved.tokens));
      setText("#u-spend", money(t.spend.usage_micros));
      showRange(s.range.from, s.range.to);
      const total = t.requests + t.stepped_aside;
      setText("#list-note", total > s.recent.length ? `Newest first. Showing the latest ${tokens(s.recent.length)} of ${tokens(total)}; pick a shorter range to see older ones.` : "Newest first.");
      $("#recent").replaceChildren(recentTable(s.recent, { empty: "No requests in this range. Try a longer range, or check the install if you expected some." }));
    } catch (err) {
      $("#load-error").replaceChildren(notice("bad", "Couldn't load your usage", err instanceof ApiError ? err.message : "Please reload the page."));
    } finally {
      dash.classList.remove("loading");
    }
  }
  await load();
}

void main();
