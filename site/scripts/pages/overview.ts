/** Overview: the four tiles, the chart and recent requests, for one date range. */
import { ApiError, getJSON, type Me } from "../lib/api";
import { fillTemplate, isFree, pricingOf } from "../lib/pricing";
import { UsageChart, legend } from "../lib/chart";
import { $, h, notice, setText } from "../lib/dom";
import { rangeFilter, showRange } from "../lib/range";
import { date, modeName, money, shortDate, tokens } from "../lib/format";
import { readPref, startShell, writePref } from "../lib/shell";
import { REASONS, loadSummary, recentTable, type Range, type Summary } from "../lib/usage";

const MODEL_NAMES: Record<string, string> = { "claude-opus-5-5": "Claude Opus 5.5", "claude-sonnet-5-5": "Claude Sonnet 5.5", "claude-haiku-5-5": "Claude Haiku 5.5" };

function bigTokens(n: number): string {
  return n >= 1_000_000 ? `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M` : tokens(n);
}

function renderTiles(s: Summary, trial: boolean): void {
  const t = s.tiles;
  setText("#t-spend", money(t.spend.micros));
  setText(
    "#t-spend-sub",
    trial && t.spend.micros === 0 && t.requests > 0
      ? "Free AI work"
      : t.spend.subscription_micros > 0
        ? `AI work ${money(t.spend.usage_micros)} · plan ${money(t.spend.subscription_micros)}`
        : "AI work, from prepaid credit",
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
    h("span", { class: "gs-mark", "aria-hidden": "true" }, done ? "✓" : n === 0 ? "★" : String(n)),
    h("div", { class: "gs-body" }, h("strong", {}, done ? `${title} (done)` : title), h("p", {}, body), done ? "" : (action ?? "")),
  );
}

/** The three ways in, as big buttons: two downloads and the terminal command. */
function appPicks(): HTMLElement {
  const pick = (href: string, name: string, how: string, download: boolean) =>
    h("a", { class: "app-pick", href, download }, h("strong", {}, name), h("span", {}, how));
  return h(
    "div",
    { class: "app-picks" },
    pick("/downloads/less-usage.mcpb", "Claude desktop", "Download, double-click it, click Allow", true),
    pick("/downloads/less-usage.vsix", "VS Code, Cursor or Windsurf", "Download, then Install from VSIX", true),
    pick("/app/install.html#cli-title", "Claude Code in a terminal", "Copy one command", false),
  );
}

/**
 * New customers see a short checklist instead of empty charts: what's done,
 * and the one next thing to do. It goes away after the first request.
 */
async function gettingStarted(me: Me): Promise<void> {
  const pricing = pricingOf(me);
  const free = isFree(me);
  const trialOn = me.plan?.status === "trialing";
  const planLive = !!me.plan && ["trialing", "active", "past_due"].includes(me.plan.status);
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
      h("h2", { id: "gs-title" }, connected && funded ? "Almost there" : "Welcome! Three steps and you’re saving tokens"),
      free ? h("p", { class: "hint" }, "Less Usage is free. You pay only for the AI work it does for you, or nothing at all with your own AI key.") : null,
      h(
        "ol",
        { class: "gs-steps" },
        ...(free
          ? []
          : [
              planLive
                ? step(0, true, trialOn ? "Your free trial is on" : "Your plan is active", trialOn ? fillTemplate("Less Usage is free for {trial}. No card needed.", pricing) : "Thanks for subscribing.")
                : step(0, false, "Choose a plan", "Less Usage needs a plan before it can save you tokens.", btn("/app/billing.html", "See plans")),
            ]),
        step(
          1,
          connected,
          "Add Less Usage to your AI app",
          "Pick the app you use. It takes about a minute, and there’s nothing to copy or type.",
          h("div", { class: "stack-sm step-wide" }, appPicks(), h("p", { class: "hint" }, "Then click Allow in the page that opens. ", h("a", { href: "/getting-started/#step-2" }, "Step-by-step guide with pictures"), ".")),
        ),
        step(
          2,
          funded,
          "Choose how to pay for the AI work",
          fillTemplate("Prepaid credit from {topup_min} (the AI provider’s price + {margin}), or your own Anthropic, OpenAI or Google key, which is free: your provider bills you directly.", pricing),
          h("span", { class: "actions" }, btn("/app/wallet.html", "Add credit"), btn("/app/selfhost.html", "Use my own AI key (free)", "btn-secondary")),
        ),
        step(
          3,
          false,
          "Ask your AI about your project",
          "For example: “Use Less Usage to explain how sign-in works in my project.” The answer says how many tokens it saved, and this page fills up.",
          connected ? undefined : h("span", { class: "hint" }, "After steps 1 and 2."),
        ),
      ),
      h("p", { class: "hint" }, "This page updates by itself when your AI app first uses Less Usage. Using your own AI key? Those requests go straight to your AI provider, so their savings show in your AI app’s answers instead of here."),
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

const FIRST_SAVING_SEEN = "lu.first-saving.dismissed";

/**
 * The moment it works: the first request a customer's AI app hands to Less
 * Usage, in plain numbers. Shown until dismissed, and only to new customers.
 */
function firstSaving(s: Summary): HTMLElement | null {
  const r = s.recent.find((x) => x.ok);
  if (!r) return null;
  const saved = Math.max(0, r.input_units - r.output_units);
  // Rounded down, one decimal near the top, so it never claims 100%.
  const raw = r.input_units > 0 ? (saved / r.input_units) * 100 : 0;
  const pct = raw >= 90 ? (Math.floor(raw * 10) / 10).toFixed(1) : String(Math.floor(raw));
  const what = r.mode === "code-write" ? "wrote a file for your AI app" : "read your files for your AI app";
  const cost =
    r.cost_micros === 0 && r.funding === "trial"
      ? "It was free, part of your free AI allowance."
      : r.cost_micros < 10_000
        ? "It cost less than 1 cent."
        : `It cost ${money(r.cost_micros)}.`;
  const close = h("button", { class: "btn btn-ghost btn-sm", type: "button" }, "Got it");
  const card = h(
    "section",
    { class: "card card-pad first-saving", "aria-labelledby": "fs-title", role: "status" },
    h("div", { class: "fs-head" }, h("h2", { id: "fs-title" }, "It works: your first saving"), close),
    h(
      "div",
      { class: "fs-numbers" },
      h("div", {}, h("div", { class: "fs-num" }, tokens(r.input_units)), h("div", { class: "fs-label" }, "tokens Less Usage read")),
      h("div", { "aria-hidden": "true", class: "fs-arrow" }, "→"),
      h("div", {}, h("div", { class: "fs-num" }, tokens(r.output_units)), h("div", { class: "fs-label" }, "tokens your AI app got back")),
      h("div", {}, h("div", { class: "fs-num good" }, `${pct}%`), h("div", { class: "fs-label" }, "fewer tokens in your chat")),
    ),
    h("p", {}, `Less Usage ${what} and kept about ${tokens(saved)} tokens out of its chat. ${cost} Every request from now on adds to the totals below.`),
  );
  close.addEventListener("click", () => {
    writePref(FIRST_SAVING_SEEN, "1");
    card.remove();
  });
  return card;
}

async function main(): Promise<void> {
  const me = await startShell();
  // The free AI allowance (a promotion) applies while Less Usage is free, or during a plan's trial.
  const trial = isFree(me) || me.plan?.status === "trialing";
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
        await gettingStarted(me);
        watchForFirst();
      } else if (first && s.tiles.requests <= 3 && !readPref(FIRST_SAVING_SEEN)) {
        const card = firstSaving(s);
        if (card) $("#first-saving").replaceChildren(card);
      }
      first = false;
    } catch (err) {
      $("#load-error").replaceChildren(notice("bad", "Couldn't load your usage", err instanceof ApiError ? err.message : "Please reload the page."));
    } finally {
      dash.classList.remove("loading");
    }
  }

  /**
   * While the welcome checklist is up, look for the first request every few
   * seconds (only while the page is in view, for up to half an hour), so the
   * customer sees it arrive while they try their AI app.
   */
  function watchForFirst(): void {
    const until = Date.now() + 30 * 60_000;
    const timer = window.setInterval(async () => {
      if (Date.now() > until) return window.clearInterval(timer);
      if (document.visibilityState !== "visible") return;
      let s: Summary;
      try {
        s = await loadSummary(range);
      } catch {
        return;
      }
      if (s.tiles.requests > 0) {
        window.clearInterval(timer);
        $("#getting-started").hidden = true;
        $("#dashboard").hidden = false;
        $("#filters").hidden = false;
        const card = firstSaving(s);
        if (card) $("#first-saving").replaceChildren(card);
        renderTiles(s, trial);
        chart.set(s.chart);
        $("#recent").replaceChildren(recentTable(s.recent, { empty: "" }));
        showRange(s.range.from, s.range.to);
      } else if (s.tiles.stepped_aside > 0) {
        const r = s.recent.find((x) => !x.ok);
        $("#first-saving").replaceChildren(
          notice(
            "warn",
            "Your AI app reached Less Usage, but it stepped aside this time",
            `Reason: ${REASONS[r?.error_code ?? ""] ?? "not completed"}. Your AI app read the file itself, and you weren't charged. Try again in a minute.`,
          ),
        );
      }
    }, 8000);
  }

  await load();
}

void main();
