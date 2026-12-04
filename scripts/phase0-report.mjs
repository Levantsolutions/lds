#!/usr/bin/env node
// Turns the Phase 0 proof results into docs/PHASE0-PROOF.md, comparing the
// second run (after the fixes) with the first. Every number comes from:
//   docs/proof-data/run1/  first run (results.json, results-failopen.json)
//   docs/proof-data/run2/  second run (copied from .dev/proof after phase0-proof.mjs)
//   docs/proof-data/verify/ split-read accuracy check after the second run
//                           (PROOF_PARTS=sweep PROOF_SWEEP_TIERS=XL,XL,XL,XL,L,XXL)
//   docs/proof-data/check256/ Claude sessions on the 10,790-line file after the 256 KB change
//                           (PROOF_PARTS=sessions PROOF_SESSION_TIERS=XL PROOF_REPEATS=3)
// Findings that need judgment are in docs/proof-data/run2/findings.md, written
// after reading the results, and included as they are.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const RUN1 = "docs/proof-data/run1";
const RUN2 = existsSync("docs/proof-data/run2/results.json") ? "docs/proof-data/run2" : ".dev/proof";

/** A session that really ran: Claude Code exited normally and didn't stop on an API error. */
function didRun(x) {
  return Boolean(x) && x.exit === 0 && !/^API Error/.test(x.final_text ?? "");
}

/** What the relay's own model calls cost at provider prices, from its metadata log lines. */
function relayProviderUsd(...logs) {
  return logs.flatMap((l) => delegateLines(l)).reduce((a, l) => a + (l.provider_cost_cents ?? 0), 0) / 100;
}

/** Which tools Claude used, in order. */
function toolSummary(steps) {
  const sequence = steps.filter((x) => x.kind === "tool_use").map((x) => (x.name === "Bash" && /\bbulk-read\b/.test(x.input?.command ?? "") ? "bulk-read" : x.name));
  const count = (n) => sequence.filter((x) => x === n).length;
  return { sequence, used_bulk_read: count("bulk-read") > 0, bulk_read: count("bulk-read"), grep: count("Grep"), read: count("Read") };
}

const delegateLines = (log) =>
  (log ?? [])
    .filter((l) => typeof l === "string" && l.startsWith("{"))
    .map((l) => JSON.parse(l))
    .filter((l) => l.event === "delegate");

function load(dir) {
  const r = JSON.parse(readFileSync(join(dir, "results.json"), "utf8"));
  // A separate fail-open rerun (PROOF_PARTS=failopen) replaces the run's fail-open section.
  if (existsSync(join(dir, "results-failopen.json"))) {
    const f = JSON.parse(readFileSync(join(dir, "results-failopen.json"), "utf8"));
    r.failopen = f.failopen;
    r.slow_relay_log = f.slow_relay_log;
    r.failopen_date = f.date;
  }
  for (const s of r.sessions) {
    s.repeat ??= 1;
    if (s.with) s.with.tools ??= toolSummary(s.with.steps);
    if (s.without) s.without.tools ??= toolSummary(s.without.steps);
  }
  // The first run's harness sometimes moved on before a relay log line arrived. Where
  // lines are missing, match the full relay log back to requests in order (sweep,
  // code-write, then each with-plugin session's bulk-read calls), checking sizes.
  if (r.sweep.some((s) => s.relay_ms === null || s.relay_ms === undefined)) {
    const main = delegateLines(r.relay_log);
    let i = 0;
    for (const s of r.sweep) {
      const l = main[i++];
      if (!l || l.mode !== "bulk-read" || l.bytes_in < s.bytes) throw new Error(`relay log does not line up with sweep ${s.tier}`);
      Object.assign(s, { relay_ms: l.duration_ms, model_ms: l.provider_ms, relay_input_units: l.input_units, relay_output_units: l.output_units, thinking_units: l.thinking_units, provider_cost_cents: l.provider_cost_cents, charged_cents: l.cost_cents, relay_status: l.status, chunks: l.chunks ?? 1 });
    }
    if (r.codeWrite) {
      const l = main[i++];
      if (!l || l.mode !== "code-write") throw new Error("relay log does not line up with code-write");
      Object.assign(r.codeWrite, { relay_ms: l.duration_ms, attempts: l.attempts, self_check_passed: l.self_check_passed, charged_cents: l.cost_cents });
    }
    for (const s of r.sessions.filter((x) => x.with)) {
      const ls = main.slice(i, i + s.with.tools.bulk_read);
      i += s.with.tools.bulk_read;
      s.with.lessusage_calls = ls.length;
      s.with.lessusage_charged_cents = ls.reduce((a, l) => a + (l.cost_cents ?? 0), 0);
    }
    r.prompt_version ??= main[0]?.prompt_version ?? null;
  }
  for (const s of r.sweep) s.chunks ??= 1;
  return r;
}

const r1 = load(RUN1);
const r = load(RUN2);

// What the second run cost, before anything is merged in.
const failopenSessionsUsd = (run) => (run.failopen?.session_attempts ?? []).reduce((a, x) => a + (x.cost_usd ?? 0), 0);
const spend = [{ label: "Second run", sessions: (r.spend?.sessions_usd ?? 0) + failopenSessionsUsd(r), relay: relayProviderUsd(r.relay_log, r.slow_relay_log) }];

// A partial re-run after the spending limit was raised (PROOF_PARTS=sessions,failopen):
// its sessions replace the second run's sessions that never ran, and its fail-open
// section replaces one the limit stopped. Kept separately: what the limit stopped.
const rerunFile = join(RUN2, "results-rerun.json");
const rerun = existsSync(rerunFile) ? JSON.parse(readFileSync(rerunFile, "utf8")) : null;
const limitStopped = { failopen: null, relay_log: r.relay_log, slow_relay_log: r.slow_relay_log };
if (rerun) {
  spend.push({ label: "Re-run after the limit was raised", sessions: (rerun.spend?.sessions_usd ?? 0) + failopenSessionsUsd(rerun), relay: relayProviderUsd(rerun.relay_log, rerun.slow_relay_log) });
  const tiers = new Set(rerun.sessions.map((s) => s.tier));
  const kept = r.sessions.filter((s) => !tiers.has(s.tier) || didRun(s.with) || didRun(s.without));
  for (const tier of tiers) {
    let k = Math.max(0, ...kept.filter((s) => s.tier === tier).map((s) => s.repeat));
    for (const s of rerun.sessions.filter((x) => x.tier === tier)) {
      Object.assign(s, { repeat: ++k, rerun: true, lines: s.lines ?? r.sweep.find((x) => x.tier === tier)?.lines });
      s.with.tools ??= toolSummary(s.with.steps);
      s.without.tools ??= toolSummary(s.without.steps);
      kept.push(s);
    }
  }
  r.sessions = kept;
  if (rerun.failopen?.session && didRun(rerun.failopen.session) && r.failopen?.session && !didRun(r.failopen.session)) {
    limitStopped.failopen = r.failopen;
    r.failopen = rerun.failopen;
    r.failopen_date = rerun.date;
  }
}
// Split-read accuracy check: the same reads with parts at low effort, then at medium.
const VERIFY = "docs/proof-data/verify";
const verifyRuns = [
  { file: "results-low-effort.json", label: "Parts at low effort (new part instructions only)", short: "parts at low effort" },
  { file: "results-medium-effort.json", label: "Parts at medium effort (same instructions)", short: "parts at medium effort" },
]
  .filter((v) => existsSync(join(VERIFY, v.file)))
  .map((v) => ({ ...v, r: JSON.parse(readFileSync(join(VERIFY, v.file), "utf8")) }));
for (const v of verifyRuns) spend.push({ label: `Split-read check, ${v.short}`, sessions: 0, relay: relayProviderUsd(v.r.relay_log) });
// Six direct calls to the part reader of the 10,790-line file's second part, to find the cause
// (about 58,000 input tokens each; cost from the usage the API reported).
const DIAGNOSIS_USD = 0.0368;
if (verifyRuns.length) spend.push({ label: "Split-read check, six direct calls to find the cause", sessions: 0, relay: DIAGNOSIS_USD });

// Claude sessions on the 10,790-line file after the hook stopped blocking whole-file reads over 256 KB.
const CHECK256 = "docs/proof-data/check256/results.json";
const c256 = existsSync(CHECK256) ? JSON.parse(readFileSync(CHECK256, "utf8")) : null;
if (c256) {
  for (const x of c256.sessions) {
    if (x.with) x.with.tools ??= toolSummary(x.with.steps);
    if (x.without) x.without.tools ??= toolSummary(x.without.steps);
  }
  spend.push({ label: "256 KB change: Claude sessions on the 10,790-line file", sessions: c256.spend?.sessions_usd ?? 0, relay: relayProviderUsd(c256.relay_log) });
}

// (a) The bulk-reader skill's description narrowed for files over 256 KB: the same narrow question, sessions
// with Less Usage only (the without side has no Less Usage installed, so section 8's baseline stands).
// (b) A broad question on the same file, with and without.
const loadSessions = (file) => {
  if (!existsSync(file)) return null;
  const x = JSON.parse(readFileSync(file, "utf8"));
  for (const s of x.sessions) {
    if (s.with) s.with.tools ??= toolSummary(s.with.steps);
    if (s.without) s.without.tools ??= toolSummary(s.without.steps);
  }
  return x;
};
const skillNarrow = loadSessions("docs/proof-data/skill-narrow/results.json");
const broad = loadSessions("docs/proof-data/broad/results.json");
if (skillNarrow) spend.push({ label: "Skill description change: narrow question, with Less Usage", sessions: skillNarrow.spend?.sessions_usd ?? 0, relay: relayProviderUsd(skillNarrow.relay_log) });
if (broad) spend.push({ label: "Broad question on the 10,790-line file, with and without", sessions: broad.spend?.sessions_usd ?? 0, relay: relayProviderUsd(broad.relay_log) });

// The broad question's right answer: the 18 members of BetaContentBlock in the 10,790-line file, each with the
// line of its interface and its type value (read from the file; see docs/proof-data/broad/truth.json).
const BROAD_TRUTH = existsSync("docs/proof-data/broad/truth.json") ? JSON.parse(readFileSync("docs/proof-data/broad/truth.json", "utf8")) : [];
/** How many of the 18 an answer names with the right line, and with the right type value. */
function broadScore(text) {
  const lines = (text ?? "").split("\n");
  let line = 0;
  let type = 0;
  for (const t of BROAD_TRUTH) {
    const rows = lines.filter((l) => new RegExp(`\\b${t.name}\\b`).test(l));
    if (rows.some((l) => new RegExp(`\\b${t.line}\\b`).test(l))) line++;
    if (rows.some((l) => l.includes(t.type))) type++;
  }
  return { line, type, of: BROAD_TRUTH.length };
}

const findingsFile = join(RUN2, "findings.md");
const findings = existsSync(findingsFile) ? readFileSync(findingsFile, "utf8").trim() : null;

const n = (x) => (x === null || x === undefined ? "–" : Number(x).toLocaleString("en-US"));
const usd = (x, d = 4) => (x === null || x === undefined || Number.isNaN(x) ? "–" : `$${Number(x).toFixed(d)}`);
const sec = (ms) => (ms === null || ms === undefined ? "–" : `${(ms / 1000).toFixed(1)} s`);
const ratio = (a, b) => (b > 0 ? `${(a / b).toFixed(2)}×` : "–");
// Sonnet 5.5 list prices (USD per million tokens), as of 2026-11-03.
const SONNET = { input: 2, cacheWrite: 2.5, cacheRead: 0.1, output: 10 };
const fence = (s, lang = "") => `\`\`\`${lang}\n${s}\n\`\`\``;
const out = [];
const p = (...lines) => out.push(...lines);

const sweep = (run, tier) => run.sweep.find((x) => x.tier === tier);
const runsFor = (run, tier) => run.sessions.filter((x) => x.tier === tier && x.with && x.without);
/** A session that really ran: Claude Code exited normally and didn't stop on an API error. */
const ran = didRun;
const apiError = (x) => (/^API Error: (.*)$/m.exec(x?.final_text ?? "")?.[1] ?? "").replace(/ You will regain.*$/, "");
const totalWith = (x) => (x.cost_usd ?? 0) + (x.lessusage_charged_cents ?? 0) / 100;
const totalWithout = (x) => x.cost_usd ?? 0;
const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
function tierStats(run, tier) {
  const runs = runsFor(run, tier);
  const withRuns = runs.filter((s) => ran(s.with)).map((s) => s.with);
  const withoutRuns = runs.filter((s) => ran(s.without)).map((s) => s.without);
  return {
    runs,
    withRuns,
    withoutRuns,
    with: avg(withRuns.map(totalWith)),
    without: avg(withoutRuns.map(totalWithout)),
    bulkRead: withRuns.filter((x) => x.tools.used_bulk_read).length,
  };
}
const parts = (k) => `${k} part${k === 1 ? "" : "s"}`;
const toolsLine = (t) => (t.sequence.length ? t.sequence.join(" → ") : "(no tools)");

p(`# Phase 0 proof: real end-to-end run`, "");
p(
  `Second run: ${r.date} · relay prompt version \`${r.prompt_version}\` · agent model for the Claude Code sessions: \`${r.session_model}\`. First run, for comparison: ${r1.date} (prompt version \`${r1.prompt_version}\`).`,
  "",
);
p(
  `Everything below came from real requests to Anthropic through the Less Usage relay (the same function code Netlify runs), on real public open-source files. The relay ran with its production settings: it gives up at 25 s, and reads over about 90,000 tokens are split into parts read at the same time. Raw data: \`docs/proof-data/\` (session transcripts are not committed).`,
  "",
);

// 0. Before and after.
p(`## Before and after the fixes`, "");
p(`What changed between the runs: large reads are split into parts under Haiku 5.5's 100,000-token price step and read at the same time; the block message names bulk-read as the tool for questions about a file, and tells Claude when Grep is cheaper (files over 256 KB, which Claude Code won't open whole); the token estimate in that message divides bytes by 1.9 instead of 4; the relay gives up at 25 s instead of 50 s; and calls cut off part-way are now metered.`, "");
const xl1 = tierStats(r1, "XL");
const xl2 = tierStats(r, "XL");
const m1 = tierStats(r1, "M");
const m2 = tierStats(r, "M");
const l1 = tierStats(r1, "L");
const l2 = tierStats(r, "L");
const sx1 = sweep(r1, "XL");
const sx2 = sweep(r, "XL");
const sxx1 = sweep(r1, "XXL");
const sxx2 = sweep(r, "XXL");
const runsNote = (st) => `${st.withRuns.length === 1 ? "1 run" : `average of ${st.withRuns.length} runs`} with, ${st.withoutRuns.length === 1 ? "1 run" : `${st.withoutRuns.length} runs`} without`;
/** The second run's "without" figure, or the first run's when the second run has none, labelled. */
function baseline(st2, st1) {
  if (st2.withoutRuns.length) return { value: st2.without, note: "" };
  return { value: st1.without, note: "; the without figure is the first run's, because the second run's was stopped by the spend limit" };
}
const xlBase = baseline(xl2, xl1);
p(`| What was checked | First run | Second run |`);
p(`|---|---|---|`);
p(
  `| 10,790-line file: Less Usage's charge for the same question | ${usd(sx1.charged_cents / 100)} (one call, ${n(sx1.relay_input_units)} tokens, above the 100K price step) | ${usd(sx2.charged_cents / 100)} (${parts(sx2.chunks)}${sx2.chunks > 1 ? ", each under 100K" : ""}) |`,
);
p(
  `| 10,790-line file: session total with Less Usage vs without | ${usd(xl1.with)} vs ${usd(xl1.without)} (**${ratio(xl1.with, xl1.without)}**) | ${usd(xl2.with)} vs ${usd(xlBase.value)} (**${ratio(xl2.with, xlBase.value)}**; ${runsNote(xl2)}${xlBase.note}) |`,
);
p(`| 10,790-line file: Claude used bulk-read | ${xl1.bulkRead} of ${xl1.withRuns.length} | ${xl2.bulkRead} of ${xl2.withRuns.length} |`);
// Accuracy on the 10,790-line question: BetaRawMessageStreamEvent is defined at line 6516.
const right = (text) => /\b6516\b/.test(text ?? "");
function bulkReadTexts(run) {
  const texts = [sweep(run, "XL")?.answer ?? ""];
  for (const st of tierStats(run, "XL").withRuns) {
    for (const u of st.steps.filter((x) => x.kind === "tool_use" && x.name === "Bash" && /bulk-read/.test(x.input?.command ?? ""))) {
      texts.push(st.steps.find((x) => x.kind === "tool_result" && x.id === u.id)?.text ?? "");
    }
  }
  return texts;
}
const score = (texts) => `${texts.filter(right).length} of ${texts.length}`;
const finals = (runs) => runs.map((x) => x.final_text);
p(`| 10,790-line file: Less Usage's answer gives line 6516, where the stream event types are defined | ${score(bulkReadTexts(r1))} (one read) | **${score(bulkReadTexts(r))}** (split into parts) |`);
p(`| 10,790-line file: Claude's final answer gives line 6516, with Less Usage / without | ${score(finals(xl1.withRuns))} / ${score(finals(xl1.withoutRuns))} | **${score(finals(xl2.withRuns))}** / ${score(finals(xl2.withoutRuns))} |`);
const verifyMedium = verifyRuns.find((v) => /medium/.test(v.file));
if (verifyMedium) {
  const xlReads = verifyMedium.r.sweep.filter((x) => x.tier === "XL");
  p(`| 10,790-line file: Less Usage's answer gives line 6516, after the accuracy fix (section 7) | – | **${score(xlReads.map((x) => x.answer))}** (split into parts) |`);
}
if (c256) {
  const c = tierStats(c256, "XL");
  p(`| 10,790-line file: session total with vs without, after the 256 KB change (section 8) | – | **${usd(c.with)} vs ${usd(c.without)} (${ratio(c.with, c.without)})**; ${runsNote(c)} |`);
  p(`| 10,790-line file: Claude's final answer gives line 6516, after both changes (section 8), with / without | – | **${score(finals(c.withRuns))}** / ${score(finals(c.withoutRuns))} |`);
}
p(`| 3,130-line file: Claude used bulk-read after the block | ${m1.bulkRead} of ${m1.withRuns.length} | **${m2.bulkRead} of ${m2.withRuns.length}** |`);
p(`| 5,226-line file: Claude used bulk-read | ${l1.bulkRead} of ${l1.withRuns.length} | **${l2.bulkRead} of ${l2.withRuns.length}** (Claude never tried to Read the file, so nothing was blocked) |`);
p(`| 3,130-line file: session total with vs without | ${usd(m1.with)} vs ${usd(m1.without)} | ${usd(m2.with)} vs ${usd(m2.without)} (${runsNote(m2)}) |`);
p(`| 5,226-line file: session total with vs without | ${usd(l1.with)} vs ${usd(l1.without)} | ${usd(l2.with)} vs ${usd(l2.without)} (${runsNote(l2)}) |`);
p(
  `| 38,907-line file: relay time | ${sec(sxx1.relay_ms)} (deadline raised to 110 s for measuring) | ${sec(sxx2.relay_ms)} with the 25 s deadline, ${parts(sxx2.chunks)}${sxx2.relay_status && sxx2.relay_status !== 200 ? ` (**status ${sxx2.relay_status}**)` : ""} |`,
);
p(`| 38,907-line file: Less Usage's charge | ${usd(sxx1.charged_cents / 100)} | ${usd(sxx2.charged_cents / 100)} |`);
p(
  `| Token estimate in the block message, 10,790-line file (real count ${n(sx2.whole_file_tokens)}) | ${n(Math.floor(sx1.bytes / 4))} (bytes ÷ 4) | ${n(Math.floor((sx2.bytes * 10) / 19))} (bytes ÷ 1.9) |`,
);
p("");
const checksFile = join(RUN2, "checks.txt");
if (existsSync(checksFile)) {
  p(`Automated checks in the second run's session, with the real key set (\`npm run check\`):`, "", fence(readFileSync(checksFile, "utf8").trim()), "");
}

// 1. Hook blocking a real Read.
p(`## 1. The hook blocking a real Read, and what Claude did next`, "");
p(`Every session with Less Usage, in order. "Tools" is the sequence of tool calls Claude made.`, "");
p(`| Size | Lines | Run | Tools Claude used | bulk-read called |`);
p(`|---|---:|---:|---|:---:|`);
for (const s of r.sessions.filter((x) => x.with)) {
  const run = `${s.repeat}${s.rerun ? " (re-run)" : ""}`;
  if (!ran(s.with)) p(`| ${s.tier} | ${n(s.lines)} | ${run} | did not run: ${apiError(s.with) || "Claude Code error"} | – |`);
  else p(`| ${s.tier} | ${n(s.lines)} | ${run} | ${toolsLine(s.with.tools)} | ${s.with.tools.used_bulk_read ? "yes" : "**no**"} |`);
}
p("");
const shown = new Set();
for (const s of r.sessions.filter((x) => x.with)) {
  const steps = s.with.steps;
  const blocked = steps.find((x) => x.kind === "tool_result" && x.is_error && /Less Usage:/.test(x.text));
  const bulkUse = steps.find((x) => x.kind === "tool_use" && x.name === "Bash" && /bulk-read/.test(x.input?.command ?? ""));
  const bulkRes = bulkUse && steps.find((x) => x.kind === "tool_result" && x.id === bulkUse.id);
  if (!blocked || shown.has(s.tier) || !["M", "XL"].includes(s.tier)) continue;
  shown.add(s.tier);
  p(`### ${s.tier}: ${n(s.lines)} lines (run ${s.repeat})`, "");
  p(`What Claude was told when its Read was blocked:`, "", fence(blocked.text), "");
  if (bulkUse) p(`Then Claude ran: \`${bulkUse.input.command}\``, "");
  if (bulkRes) p(`What came back (this is all that entered Claude's context):`, "", fence(bulkRes.text), "");
  p(`Claude's final answer:`, "", fence(s.with.final_text ?? "(none)"), "");
}

// 2. By hand.
p(`## 2. The same command typed by hand in a plain terminal (no agent)`, "");
p(`\`bash --noprofile --norc\`, after installing with \`client/install.sh\` and \`lessusage setup\`:`, "");
p(fence(r.doctor.trim()), "");
for (const s of r.sweep) {
  p(`### ${s.tier}: ${n(s.lines)} lines · \`${s.path}\`${s.chunks > 1 ? ` · read in ${s.chunks} parts` : ""}`, "");
  p(fence(`$ bulk-read --question "${s.question}" --paths ${s.path}\n${s.answer || "(no answer: see the message below)"}\n${s.footer}`), "");
}

// 3. Tokens and cost.
p(`## 3. Tokens and cost, with and without Less Usage`, "");
p(`### Across the size sweep (measured token counts)`, "");
p(
  `"Whole file" is the file as a Read returns it (line-numbered), counted with Anthropic's token counter. "Answer" is the bulk-read answer, counted the same way. Agent cost is what putting those tokens into a Sonnet 5.5 agent's context costs once (cache write, $2.50 per million); every later turn re-reads them at $0.10 per million.`,
  "",
);
p(`| Size | Lines | Parts | Whole file (tokens) | Answer (tokens) | Kept out of context | Agent cost without | Agent cost with | Less Usage charge | Total with |`);
p(`|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|`);
for (const s of r.sweep) {
  const without = (s.whole_file_tokens * SONNET.cacheWrite) / 1e6;
  const withAgent = ((s.answer_tokens ?? 0) * SONNET.cacheWrite) / 1e6;
  const lu = (s.charged_cents ?? 0) / 100;
  const kept = s.answer_tokens === null ? null : s.whole_file_tokens - s.answer_tokens;
  const pct = kept === null ? "" : ` (${((100 * kept) / s.whole_file_tokens).toFixed(1)}%)`;
  p(`| ${s.tier} | ${n(s.lines)} | ${s.chunks} | ${n(s.whole_file_tokens)} | ${n(s.answer_tokens)} | ${n(kept)}${pct} | ${usd(without)} | ${usd(withAgent)} | ${usd(lu)} | ${usd(withAgent + lu)} |`);
}
p("");
p(`Less Usage's charge per size, first run → second run: ${r.sweep.map((s) => `${s.tier} ${usd(sweep(r1, s.tier).charged_cents / 100)} → ${usd(s.charged_cents / 100)}`).join(" · ")}.`, "");
p(
  `Caveat for XL and XXL: Claude Code won't Read a file over 256 KB in one call. An agent without Less Usage reads such a file in parts or searches it, so for those two sizes "agent cost without" is the cost of reading the whole file in parts. The real XL sessions below show what the agent actually does.`,
  "",
);
p(`### Real Claude Code sessions: same task, with and without (measured)`, "");
p(`Same prompt, same file, same model. "Without" ran in a separate home folder with nothing installed. Less Usage's charge is added to the "with" total. Each pair was run 3 times, because Claude's choice of tool varies from run to run.${rerun ? ` The spending limit stopped some 10,790-line runs; they were run again after the limit was raised (marked "re-run").` : ""}`, "");
p(`| Size | Lines | Run | With: tools | With: Claude Code | With: Less Usage | With: total | Without: tools | Without: total |`);
p(`|---|---:|---:|---|---:|---:|---:|---|---:|`);
for (const s of r.sessions) {
  if (s.skipped) {
    p(`| ${s.tier} | | ${s.repeat} | skipped: ${s.skipped} | | | | | |`);
    continue;
  }
  const stopped = (x) => `did not run: ${apiError(x) || `Claude Code exited with ${x.exit}`}`;
  const w = ran(s.with)
    ? `${toolsLine(s.with.tools)} | ${usd(s.with.cost_usd)} | ${usd((s.with.lessusage_charged_cents ?? 0) / 100)} | ${usd(totalWith(s.with))}`
    : `${stopped(s.with)} | | |`;
  const wo = ran(s.without) ? `${toolsLine(s.without.tools)} | ${usd(totalWithout(s.without))}` : `${stopped(s.without)} |`;
  p(`| ${s.tier} | ${n(s.lines)} | ${s.repeat}${s.rerun ? " (re-run)" : ""} | ${w} | ${wo} |`);
}
p("");
p(`| Size | Lines | Runs that ran (with / without) | Average with (total) | Average without | With ÷ without | bulk-read used |`);
p(`|---|---:|---:|---:|---:|---:|---:|`);
for (const tier of [...new Set(r.sessions.map((s) => s.tier))]) {
  const st = tierStats(r, tier);
  if (!st.runs.length) continue;
  const base = st.withoutRuns.length ? { value: st.without, note: "" } : { value: tierStats(r1, tier).without, note: " (first run)" };
  p(`| ${tier} | ${n(st.runs[0].lines)} | ${st.withRuns.length} / ${st.withoutRuns.length} | ${usd(st.with)} | ${usd(base.value)}${base.note} | ${ratio(st.with, base.value)} | ${st.bulkRead} of ${st.withRuns.length} |`);
}
p("");

// 4. Timings.
p(`## 4. Timings against the time limit`, "");
p(
  `Designed against 30 s: the \`@netlify/functions\` package's default for synchronous functions (Netlify's documentation says 60 s; the real figure will be confirmed on the first deploy, before Phase 3). The relay gives up at 25 s, leaving 5 s to log and answer. Relay time is measured inside the relay; model time is the time with at least one call to Anthropic in flight.`,
  "",
);
p(`| Size | Lines | Parts | Relay time | Model time | Client wall time | Status | Within 25 s | Under 30 s |`);
p(`|---|---:|---:|---:|---:|---:|:---:|:---:|:---:|`);
for (const s of r.sweep) {
  const t = s.relay_ms ?? s.client_seconds * 1000;
  p(`| ${s.tier} | ${n(s.lines)} | ${s.chunks} | ${sec(s.relay_ms)} | ${sec(s.model_ms)} | ${s.client_seconds.toFixed(1)} s | ${s.relay_status ?? "–"} | ${t <= 25000 ? "yes" : "**no**"} | ${t < 30000 ? "yes" : "**no**"} |`);
}
if (r.codeWrite) {
  const t = r.codeWrite.relay_ms;
  p(`| code-write | | | ${sec(t)} | | ${r.codeWrite.client_seconds.toFixed(1)} s | ${r.codeWrite.exit === 0 ? 200 : "–"} | ${t <= 25000 ? "yes" : "**no**"} | ${t < 30000 ? "yes" : "**no**"} |`);
}
p("");

// 5. Fail-open. If the second run's fail-open section was stopped by the provider
// account's spending limit, show the first run's (same client code) and say so.
const fo2Stopped = r.failopen?.session && !ran(r.failopen.session);
const foRun = fo2Stopped ? r1 : r;
const fo = foRun.failopen;
const stoppedFo = limitStopped.failopen ?? (fo2Stopped ? r.failopen : null);
p(`## 5. Fail-open with a real, working key`, "");
if (stoppedFo) {
  const slow2 = delegateLines(limitStopped.slow_relay_log);
  const main2 = delegateLines(limitStopped.relay_log).filter((l) => l.status !== 200 && l.error_code !== "unauthorized");
  p(
    `**When the spending limit was reached:** the Anthropic key hit its account spending limit before this section first ran (Anthropic: "${apiError(stoppedFo.session)}"). That was a real provider failure end to end: every request was refused, and the client stepped aside each time with one line and a short pause (exit ${stoppedFo.manual_timeout.code}). It also exposed a wrong message: the relay said the files "may be too large", because Anthropic reports a spending limit as an ordinary bad request. That is now fixed: a spending limit is reported as a problem on our side and logged as \`provider_quota\` so it can alert us. Relay log lines (metadata only):`,
    "",
    fence([...main2, ...slow2].map((l) => JSON.stringify(l)).join("\n")),
    "",
    fo2Stopped ? `The first run's fail-open results follow; the client code they exercise is unchanged.` : `After the limit was raised, this section was run again (${r.failopen_date}). Those results follow.`,
    "",
  );
}
if (fo.session) {
  const st = fo.session.steps;
  p(`### A real Claude Code session where the model call is cut off`, "");
  p(
    `A second relay with its deadline forced to 3 s, so the real Anthropic call is aborted part-way through, which is what happens when a time limit is hit. Run ${foRun.failopen_date ?? foRun.date}${fo.session_attempts ? `; sessions needed: ${fo.session_attempts.length} (a session in which Claude chose Grep instead of bulk-read doesn't exercise the failure)` : ""}.`,
    "",
  );
  const lines = [];
  for (const x of st) {
    if (x.kind === "tool_use") lines.push(`→ ${x.name} ${x.name === "Bash" ? x.input.command : JSON.stringify(x.input)}`);
    if (x.kind === "tool_result") lines.push(`  ← ${x.is_error ? "[blocked/error] " : ""}${x.text.split("\n").slice(0, 3).join(" ⏎ ").slice(0, 400)}`);
  }
  p(fence(lines.join("\n")), "");
  p(
    `Relay log for that request (metadata only). The call was cut off, so the customer is charged nothing (\`cost_cents\` 0), and what Anthropic may still bill us is recorded in \`provider_cost_cents\`${(fo.session_relay_log ?? []).some((l) => l.estimated_cost) ? " (`estimated_cost`: our estimate, because the call stopped before Anthropic reported its final usage)" : ""}:`,
    "",
    fence((fo.session_relay_log ?? []).map((l) => JSON.stringify(l)).join("\n")),
    "",
  );
  p(`Final answer: `, "", fence(fo.session.final_text ?? "(none)"), "");
  p(`\`lessusage status\` afterwards:`, "", fence(fo.status_after_session), "");
}
p(`### By hand`, "");
p(
  fence(
    [
      `# relay deadline cut the real call off`,
      `$ bulk-read ...  → exit ${fo.manual_timeout.code}`,
      fo.manual_timeout.stderr.trim(),
      ...(fo.manual_timeout_relay_log ?? []).filter((l) => l.event === "delegate").map((l) => `# relay log: ${JSON.stringify(l)}`),
      `$ lessusage status`,
      fo.status_after_manual,
      `# the Read hook while paused (first time, then second time)`,
      fo.hook_while_paused || "(no output: read allowed)",
      fo.hook_while_paused_again || "(no output: read allowed)",
      ``,
      `# wrong Less Usage key (Anthropic key fine)  → exit ${fo.wrong_key.code}`,
      fo.wrong_key.stderr.trim(),
      ``,
      `# service unreachable  → exit ${fo.unreachable.code}`,
      fo.unreachable.stderr.trim(),
      `$ lessusage status`,
      fo.status_after_unreachable,
      ``,
      `# recovery: next request works, pause ends by itself  → exit ${fo.recovery.code}`,
      fo.recovery.stderr.trim(),
      `$ lessusage status`,
      fo.status_after_recovery,
      `# the Read hook after recovery`,
      fo.hook_after_recovery ? (JSON.parse(fo.hook_after_recovery).hookSpecificOutput?.permissionDecision ?? fo.hook_after_recovery) : "(no output: read allowed)",
    ].join("\n"),
  ),
  "",
);

// 6. code-write.
if (r.codeWrite) {
  p(`## 6. code-write`, "");
  p(fence(`${r.codeWrite.stdout}\n${r.codeWrite.stderr}`), "");
  p(`Self-check passed: ${r.codeWrite.self_check_passed} · model calls: ${r.codeWrite.attempts}`, "");
  if (r.codeWrite.written) p(`<details><summary>The generated file</summary>`, "", fence(r.codeWrite.written, "ts"), "", `</details>`, "");
}

// 7. Split-read accuracy check, after the second run.
if (verifyRuns.length) {
  p(`## 7. Split-read accuracy, checked after the fix`, "");
  p(
    `After the second run, the same bulk-read questions were asked again through the relay, by hand (no Claude session): the 10,790-line file four times, the 5,226- and 38,907-line files once each. First with the new part instructions alone, then with the part readers at medium effort. Same files, questions and production settings as section 2. Line 6516 is where the stream event types are defined.`,
    "",
  );
  p(`| Setting | Relay version | 10,790-line answer gives line 6516 | Bullets claiming something is "not in the files" | Charge per 10,790-line read (average) | Relay time, slowest of all ${verifyRuns[0].r.sweep.length} reads |`);
  p(`|---|---|---|---|---:|---:|`);
  for (const v of verifyRuns) {
    const xl = v.r.sweep.filter((x) => x.tier === "XL");
    const absence = xl.reduce((a, x) => a + (x.answer.match(/^\s*-\s*(\*\*)?not (in|found in|shown in) the (provided|shown)/gim) ?? []).length, 0);
    const avgCharge = xl.reduce((a, x) => a + x.charged_cents, 0) / xl.length / 100;
    const slowest = Math.max(...v.r.sweep.map((x) => x.relay_ms ?? 0));
    p(`| ${v.label} | \`${v.r.prompt_version}\` | **${score(xl.map((x) => x.answer))}** | ${absence} | ${usd(avgCharge)} | ${sec(slowest)} |`);
  }
  p("");
  const last = verifyRuns[verifyRuns.length - 1];
  p(`Every read with ${last.short} (\`${last.r.prompt_version}\`, ${last.r.date}):`, "");
  p(`| File | Read | Parts | Model calls | Relay time | Less Usage's charge | Status |`);
  p(`|---|---:|---:|---:|---:|---:|---:|`);
  for (const x of last.r.sweep) p(`| ${x.tier}: ${n(x.lines)} lines | ${x.repeat} | ${x.chunks} | ${x.calls} | ${sec(x.relay_ms)} | ${usd(x.charged_cents / 100)} | ${x.relay_status} |`);
  p("");
  for (const v of verifyRuns) {
    p(`<details><summary>Answers with ${v.short}</summary>`, "");
    for (const x of v.r.sweep) p(`**${x.tier}, read ${x.repeat}** (${x.chunks} parts, ${sec(x.relay_ms)})`, "", fence(x.answer), "");
    p(`</details>`, "");
  }
}

// 8. Claude sessions after the 256 KB change.
if (c256) {
  const c = tierStats(c256, "XL");
  p(`## 8. Files over 256 KB: Claude Code's own refusal instead of a block`, "");
  p(
    `The change: for a file over 256 KB, the hook no longer blocks a whole-file Read. Claude Code refuses to open such a file whole and tells Claude to search or read portions; a read of more than 350 lines is still blocked with the bulk-read advice. Then the same task as section 1, on the 10,790-line file (${n(Math.round(sweep(r, "XL").bytes / 1024))} KB), with Less Usage and without, ${c.runs.length} times each (${c256.date}).`,
    "",
  );
  p(`| Run | With Less Usage: tools Claude used | bulk-read | Session total | Answer gives line 6516 | Without: tools Claude used | Session total | Answer gives line 6516 |`);
  p(`|---:|---|:---:|---:|:---:|---|---:|:---:|`);
  for (const x of c.runs) {
    const w = x.with;
    const wo = x.without;
    p(`| ${x.repeat} | ${toolsLine(w.tools)} | ${w.tools.used_bulk_read ? "yes" : "no"} | ${usd(totalWith(w))} | ${right(w.final_text) ? "yes" : "**no**"} | ${toolsLine(wo.tools)} | ${usd(totalWithout(wo))} | ${right(wo.final_text) ? "yes" : "**no**"} |`);
  }
  p(`| **Average** | | ${c.bulkRead} of ${c.withRuns.length} | **${usd(c.with)}** | ${score(finals(c.withRuns))} | | **${usd(c.without)}** | ${score(finals(c.withoutRuns))} |`, "");
  p(`With Less Usage the session cost **${ratio(c.with, c.without)}** the cost without (second run, with the block: ${ratio(xl2.with, xlBase.value)}; first run: ${ratio(xl1.with, xl1.without)}). "Session total" with Less Usage includes Less Usage's own charge.`, "");
  // A block is a refused tool call carrying the hook's message (bulk-read's own footer also says "Less Usage:").
  const blocks = c.withRuns.flatMap((w) => w.steps.filter((x) => x.kind === "tool_result" && x.is_error && /Less Usage:/.test(x.text ?? "")));
  const refusal = c.withRuns.flatMap((w) => w.steps.filter((x) => x.kind === "tool_result" && x.is_error && !/Less Usage:/.test(x.text ?? "") && /256|exceeds|too large/i.test(x.text ?? "")))[0];
  p(`Less Usage blocks seen in these sessions: ${blocks.length}.`, "");
  if (refusal) p(`What Claude Code itself said when Claude asked for the whole file:`, "", fence(refusal.text.trim()), "");
  for (const x of c.runs) {
    p(`<details><summary>Final answers, run ${x.repeat}</summary>`, "");
    p(`With Less Usage:`, "", fence(x.with.final_text ?? "(none)"), "", `Without:`, "", fence(x.without.final_text ?? "(none)"), "");
    p(`</details>`, "");
  }
}

// 9. (a) The skill's description narrowed for files over 256 KB.
if (skillNarrow && c256) {
  const base = tierStats(c256, "XL");
  const runs = skillNarrow.sessions.filter((x) => x.tier === "XL" && ran(x.with));
  const withAvg = avg(runs.map((x) => totalWith(x.with)));
  p(`## 9. The bulk-reader skill's description, narrowed for files over 256 KB`, "");
  p(
    `The change: the skill's description, which Claude reads when choosing a skill, now says that when a file is too large to read whole (over 256 KB) and the question is about one or two named things, Grep for them first, and to use bulk-read for that file when the question needs much of it. Then the narrow question from section 8 again, with Less Usage, ${runs.length} times (${skillNarrow.date}). Without Less Usage nothing is installed, so section 8's runs without are the comparison.`,
    "",
  );
  p(`| Run | Tools Claude used | bulk-read | Session total | Answer gives line 6516 |`);
  p(`|---:|---|:---:|---:|:---:|`);
  for (const x of runs) p(`| ${x.repeat} | ${toolsLine(x.with.tools)} | ${x.with.tools.used_bulk_read ? "yes" : "no"} | ${usd(totalWith(x.with))} | ${right(x.with.final_text) ? "yes" : "**no**"} |`);
  p(`| **Average** | | ${runs.filter((x) => x.with.tools.used_bulk_read).length} of ${runs.length} | **${usd(withAvg)}** | ${score(runs.map((x) => x.with.final_text))} |`, "");
  p(`Against ${usd(base.without)} without (section 8, ${base.withoutRuns.length} runs): **${ratio(withAvg, base.without)}**. Before this change: ${ratio(base.with, base.without)} (section 8).`, "");
}

// 10. (b) A broad question on the same file.
if (broad) {
  const b = tierStats(broad, "XL");
  const q = broad.sessions[0]?.prompt ?? "";
  p(`## 10. A broad question on the 10,790-line file`, "");
  p(`The question asks for a complete list: the right answer has ${BROAD_TRUTH.length} items whose definitions are spread from line ${Math.min(...BROAD_TRUTH.map((t) => t.line))} to line ${Math.max(...BROAD_TRUTH.map((t) => t.line))}. With Less Usage and without, ${b.runs.length} times each (${broad.date}), after the changes in sections 8 and 9. The task:`, "");
  p(fence(q), "");
  p(`"Right line" and "right type" count the ${BROAD_TRUTH.length} items an answer names with the correct line of its interface, and with its correct type value.`, "");
  p(`| Run | With Less Usage: tools Claude used | bulk-read | Session total | Right line / right type | Without: tools Claude used | Session total | Right line / right type |`);
  p(`|---:|---|:---:|---:|:---:|---|---:|:---:|`);
  const fmt = (s) => `${s.line} / ${s.type} of ${s.of}`;
  for (const x of b.runs) {
    p(`| ${x.repeat} | ${toolsLine(x.with.tools)} | ${x.with.tools.used_bulk_read ? "yes" : "no"} | ${usd(totalWith(x.with))} | ${fmt(broadScore(x.with.final_text))} | ${toolsLine(x.without.tools)} | ${usd(totalWithout(x.without))} | ${fmt(broadScore(x.without.final_text))} |`);
  }
  p(`| **Average** | | ${b.bulkRead} of ${b.withRuns.length} | **${usd(b.with)}** | | | **${usd(b.without)}** | |`, "");
  p(`With Less Usage the session cost **${ratio(b.with, b.without)}** the cost without.`, "");
  for (const x of b.runs) {
    p(`<details><summary>Final answers, run ${x.repeat}</summary>`, "");
    p(`With Less Usage:`, "", fence(x.with.final_text ?? "(none)"), "", `Without:`, "", fence(x.without.final_text ?? "(none)"), "");
    p(`</details>`, "");
  }
}

// 11. Findings, written after reading the results above.
p(`## 11. What this shows`, "");
p(findings ?? "_Findings not written yet: add docs/proof-data/run2/findings.md after reading the results._", "");

p(`## Spend`, "");
// What the Anthropic key was charged: the Claude Code sessions, plus the relay's own model calls at provider cost.
p(`Charged to the Anthropic key: the Claude Code sessions, plus the relay's own model calls at provider cost (from its metadata log).`, "");
p(`| | Claude Code sessions | Relay model calls | Total |`);
p(`|---|---:|---:|---:|`);
for (const x of spend) p(`| ${x.label} | ${usd(x.sessions, 2)} | ${usd(x.relay, 2)} | ${usd(x.sessions + x.relay, 2)} |`);
const total2 = spend.reduce((a, x) => a + x.sessions + x.relay, 0);
p(`| First run | | | about $1.18 |`);
p(`| **All proof runs** | | | **about ${usd(1.18 + total2, 2)}** (within the ~$5 benchmark budget) |`, "");

writeFileSync("docs/PHASE0-PROOF.md", `${out.join("\n")}\n`);
console.log(`Wrote docs/PHASE0-PROOF.md (second run from ${RUN2})`);
