#!/usr/bin/env node
// Turns the Phase 0 proof results into docs/PHASE0-PROOF.md, comparing the
// second run (after the fixes) with the first. Every number comes from:
//   docs/proof-data/run1/  first run (results.json, results-failopen.json)
//   docs/proof-data/run2/  second run (copied from .dev/proof after phase0-proof.mjs)
// Findings that need judgment are in docs/proof-data/run2/findings.md, written
// after reading the results, and included as they are.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const RUN1 = "docs/proof-data/run1";
const RUN2 = existsSync("docs/proof-data/run2/results.json") ? "docs/proof-data/run2" : ".dev/proof";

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
const totalWith = (x) => (x.cost_usd ?? 0) + (x.lessusage_charged_cents ?? 0) / 100;
const totalWithout = (x) => x.cost_usd ?? 0;
const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
function tierStats(run, tier) {
  const runs = runsFor(run, tier);
  return {
    runs,
    with: avg(runs.map((s) => totalWith(s.with))),
    without: avg(runs.map((s) => totalWithout(s.without))),
    bulkRead: runs.filter((s) => s.with.tools.used_bulk_read).length,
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
const runsNote = (st) => (st.runs.length > 1 ? `average of ${st.runs.length} runs` : "1 run");
p(`| What was checked | First run | Second run |`);
p(`|---|---|---|`);
p(
  `| 10,790-line file: Less Usage's charge for the same question | ${usd(sx1.charged_cents / 100)} (one call, ${n(sx1.relay_input_units)} tokens, above the 100K price step) | ${usd(sx2.charged_cents / 100)} (${parts(sx2.chunks)}${sx2.chunks > 1 ? ", each under 100K" : ""}) |`,
);
p(
  `| 10,790-line file: session total with Less Usage vs without | ${usd(xl1.with)} vs ${usd(xl1.without)} (**${ratio(xl1.with, xl1.without)}**) | ${usd(xl2.with)} vs ${usd(xl2.without)} (**${ratio(xl2.with, xl2.without)}**, ${runsNote(xl2)}) |`,
);
p(`| 10,790-line file: Claude used bulk-read | ${xl1.bulkRead} of ${xl1.runs.length} | ${xl2.bulkRead} of ${xl2.runs.length} |`);
p(`| 3,130-line file: Claude used bulk-read after the block | ${m1.bulkRead} of ${m1.runs.length} | **${m2.bulkRead} of ${m2.runs.length}** |`);
p(`| 5,226-line file: Claude used bulk-read after the block | ${l1.bulkRead} of ${l1.runs.length} | **${l2.bulkRead} of ${l2.runs.length}** |`);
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

// 1. Hook blocking a real Read.
p(`## 1. The hook blocking a real Read, and what Claude did next`, "");
p(`Every session with Less Usage, in order. "Tools" is the sequence of tool calls Claude made.`, "");
p(`| Size | Lines | Run | Tools Claude used | bulk-read called |`);
p(`|---|---:|---:|---|:---:|`);
for (const s of r.sessions.filter((x) => x.with)) p(`| ${s.tier} | ${n(s.lines)} | ${s.repeat} | ${toolsLine(s.with.tools)} | ${s.with.tools.used_bulk_read ? "yes" : "**no**"} |`);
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
p(`Same prompt, same file, same model. "Without" ran in a separate home folder with nothing installed. Less Usage's charge is added to the "with" total. Each pair was run ${Math.max(...r.sessions.map((s) => s.repeat))} times, because Claude's choice of tool varies from run to run.`, "");
p(`| Size | Lines | Run | With: tools | With: Claude Code | With: Less Usage | With: total | Without: tools | Without: total |`);
p(`|---|---:|---:|---|---:|---:|---:|---|---:|`);
for (const s of r.sessions) {
  if (s.skipped) {
    p(`| ${s.tier} | | ${s.repeat} | skipped: ${s.skipped} | | | | | |`);
    continue;
  }
  p(
    `| ${s.tier} | ${n(s.lines)} | ${s.repeat} | ${toolsLine(s.with.tools)} | ${usd(s.with.cost_usd)} | ${usd((s.with.lessusage_charged_cents ?? 0) / 100)} | ${usd(totalWith(s.with))} | ${toolsLine(s.without.tools)} | ${usd(totalWithout(s.without))} |`,
  );
}
p("");
p(`| Size | Lines | Runs | Average with (total) | Average without | With ÷ without | bulk-read used |`);
p(`|---|---:|---:|---:|---:|---:|---:|`);
for (const tier of [...new Set(r.sessions.map((s) => s.tier))]) {
  const st = tierStats(r, tier);
  if (!st.runs.length) continue;
  p(`| ${tier} | ${n(st.runs[0].lines)} | ${st.runs.length} | ${usd(st.with)} | ${usd(st.without)} | ${ratio(st.with, st.without)} | ${st.bulkRead} of ${st.runs.length} |`);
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

// 5. Fail-open.
const fo = r.failopen;
p(`## 5. Fail-open with a real, working key`, "");
if (fo.session) {
  const st = fo.session.steps;
  p(`### A real Claude Code session where the model call is cut off`, "");
  p(
    `A second relay with its deadline forced to 3 s, so the real Anthropic call is aborted part-way through, which is what happens when a time limit is hit. Run ${r.failopen_date ?? r.date}${fo.session_attempts ? `; sessions needed: ${fo.session_attempts.length} (a session in which Claude chose Grep instead of bulk-read doesn't exercise the failure)` : ""}.`,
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

// 7. Findings, written after reading the results above.
p(`## 7. What this shows`, "");
p(findings ?? "_Findings not written yet: add docs/proof-data/run2/findings.md after reading the results._", "");

p(`## Spend`, "");
const sweepUsd = (run) => run.sweep.reduce((a, s) => a + (s.charged_cents ?? 0), 0) / 100;
p(
  `Second run: Claude Code sessions ${usd(r.spend?.sessions_usd ?? NaN, 2)} (with and without, all repeats) plus Less Usage calls ${usd(sweepUsd(r) + r.sessions.filter((s) => s.with).reduce((a, s) => a + (s.with.lessusage_charged_cents ?? 0), 0) / 100, 2)} at customer prices. First run: about $1.18 in total.`,
  "",
);

writeFileSync("docs/PHASE0-PROOF.md", `${out.join("\n")}\n`);
console.log(`Wrote docs/PHASE0-PROOF.md (second run from ${RUN2})`);
