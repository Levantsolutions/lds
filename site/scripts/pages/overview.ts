/** Overview: the four tiles, the chart and recent requests, for one date range. */
import { ApiError, getJSON, type Me } from "../lib/api";
import { fillTemplate, pricingOf } from "../lib/pricing";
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

/** One step of the welcome checklist: done, or the next thing to do with a button. */
function step(n: number, done: boolean, title: string, body: string, action?: HTMLElement): HTMLElement {
  return h(
    "li",
    { class: `gs-step${done ? " done" : ""}` },
    h("span", { class: "gs-mark", "aria-hidden": "true" }, done ? "✓" : String(n)),
    h("div", { class: "gs-body" }, h("strong", {}, done ? `${title} (done)` : title), h("p", {}, body), done ? "" : (action ?? "")),
  );
}

/**
 * New customers see a short checklist instead of empty charts: what's done,
 * and the one next thing to do. It goes away after the first request.
 */
async function gettingStarted(me: Me): Promise<void> {
  const pricing = pricingOf(me);
  const trialOn = me.plan?.status === "trialing";
  // Paying for AI work: credit in the wallet, or an own key (which only the extension knows about, so credit is what we can see).
  const funded = (me.wallet?.balance_micros ?? 0) > 0;
  let connected = false;
  try {
    const { keys } = await getJSON<{ keys: unknown[] }>("/api/keys");
    connected = keys.length > 0;
  } catch {
    /* treat as not connected */
  }
  const btn = (href: string, label: string, kind = "btn-primary") => h("a", { class: `btn ${kind}`, href }, label);
  $("#getting-started").replaceChildren(
    h(
      "section",
      { class: "card card-pad stack-sm", "aria-labelledby": "gs-title" },
      h("h2", { id: "gs-title" }, connected && funded ? "Almost there" : "Welcome! A few steps to start saving"),
      h(
        "ol",
        { class: "gs-steps" },
        step(1, true, trialOn ? "Your free trial is on" : "Your account is ready", trialOn ? fillTemplate("Less Usage is free for {trial}. No card needed.", pricing) : "Your plan is active."),
        step(
          2,
          funded,
          "Choose how to pay for the AI work",
          fillTemplate("Add prepaid credit (from {topup_min}; you pay the AI provider’s price + {margin}), or add your own Anthropic, OpenAI or Google key in the extension and your provider bills you directly.", pricing),
          h("span", { class: "actions" }, btn("/app/wallet.html", "Add credit"), btn("/app/selfhost.html", "Use my own AI key", "btn-secondary")),
        ),
        step(
          3,
          connected,
          "Add Less Usage to your AI app",
          "Install it from Claude’s or your code editor’s extension store, then click Allow. About a minute, nothing to copy.",
          btn("/app/install.html", "Show me how"),
        ),
        step(
          4,
          false,
          "Ask your AI about your project",
          "For example: “Use Less Usage to explain how sign-in works in my project.” The answer shows the tokens saved, and this page fills up.",
          connected ? undefined : h("span", { class: "hint" }, "After steps 2 and 3."),
        ),
      ),
      h("p", { class: "hint" }, "Optional: pick which AI does the reading on the ", h("a", { href: "/app/models.html" }, "AI model"), " page. Recommended settings are already on."),
    ),
  );
  $("#getting-started").hidden = false;
  // With nothing connected yet, empty charts only get in the way.
  if (!connected) {
    $("#dashboard").hidden = true;
    $("#filters").hidden = true;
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
      if (first && s.tiles.requests === 0 && s.tiles.stepped_aside === 0) await gettingStarted(me);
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
