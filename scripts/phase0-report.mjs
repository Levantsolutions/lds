#!/usr/bin/env node
// Turns .dev/proof/results.json (from phase0-proof.mjs) into docs/PHASE0-PROOF.md.
// Every number in the report comes from that file.
import { readFileSync, writeFileSync } from "node:fs";

const r = JSON.parse(readFileSync(".dev/proof/results.json", "utf8"));

// The harness runs each command synchronously, so relay log lines often arrive
// after it has moved on. The full relay log is saved at the end; match its
// metadata lines back to requests in order (sweep, code-write, then each
// with-plugin session's bulk-read calls), checking each match by request size.
{
  const delegate = (log) => log.filter((l) => l.startsWith("{")).map((l) => JSON.parse(l)).filter((l) => l.event === "delegate");
  const main = delegate(r.relay_log ?? []);
  let i = 0;
  for (const s of r.sweep) {
    const l = main[i++];
    if (!l || l.mode !== "bulk-read" || l.bytes_in < s.bytes) throw new Error(`relay log does not line up with sweep ${s.tier}`);
    Object.assign(s, { relay_ms: l.duration_ms, model_ms: l.provider_ms, relay_input_units: l.input_units, relay_output_units: l.output_units, thinking_units: l.thinking_units, provider_cost_cents: l.provider_cost_cents, charged_cents: l.cost_cents, relay_status: l.status });
  }
  if (r.codeWrite) {
    const l = main[i++];
    if (!l || l.mode !== "code-write") throw new Error("relay log does not line up with code-write");
    Object.assign(r.codeWrite, { relay_ms: l.duration_ms, attempts: l.attempts, self_check_passed: l.self_check_passed, charged_cents: l.cost_cents });
  }
  for (const s of r.sessions.filter((x) => x.with)) {
    const calls = s.with.steps.filter((x) => x.kind === "tool_use" && x.name === "Bash" && /bulk-read/.test(x.input?.command ?? "")).length;
    const ls = main.slice(i, i + calls);
    i += calls;
    s.with.lessusage_calls = calls;
    s.with.lessusage_charged_cents = ls.reduce((a, l) => a + (l.cost_cents ?? 0), 0);
    s.with.lessusage_relay_ms = ls.map((l) => l.duration_ms);
  }
  r.extra_main_relay_lines = main.slice(i);
  if (r.failopen) r.failopen.session_relay_log = delegate(r.slow_relay_log ?? []).slice(0, 5);
}
const n = (x) => (x === null || x === undefined ? "–" : Number(x).toLocaleString("en-US"));
const usd = (x, d = 4) => (x === null || x === undefined ? "–" : `$${Number(x).toFixed(d)}`);
const sec = (ms) => (ms === null || ms === undefined ? "–" : `${(ms / 1000).toFixed(1)} s`);
// Sonnet 5.5 list prices (USD per million tokens), as of 2026-11-03.
const SONNET = { input: 2, cacheWrite: 2.5, cacheRead: 0.1, output: 10 };
const fence = (s, lang = "") => `\`\`\`${lang}\n${s}\n\`\`\``;
const out = [];
const p = (...lines) => out.push(...lines);

p(`# Phase 0 proof: real end-to-end run`, "");
p(`Run: ${r.date} · relay prompt version \`${r.prompt_version}\` · agent model for the Claude Code sessions: \`${r.session_model}\`.`);
p(`Everything below came from real requests to Anthropic through the Less Usage relay (the same function code Netlify runs), on real public open-source files. Raw data: \`.dev/proof/results.json\` and \`.dev/proof/sessions/*.jsonl\` (not committed).`, "");

// 1. Hook blocking a real Read.
p(`## 1. The hook blocking a real Read, and bulk-read answering through it`, "");
for (const s of r.sessions.filter((x) => x.with)) {
  const steps = s.with.steps;
  const blocked = steps.find((x) => x.kind === "tool_result" && x.is_error && /Less Usage:/.test(x.text));
  const readUse = blocked && steps.find((x) => x.kind === "tool_use" && x.id === blocked.id);
  const bulkUse = steps.find((x) => x.kind === "tool_use" && x.name === "Bash" && /bulk-read/.test(x.input?.command ?? ""));
  const bulkRes = bulkUse && steps.find((x) => x.kind === "tool_result" && x.id === bulkUse.id);
  p(`### ${s.tier}: ${n(s.lines)} lines`, "");
  p(`- Claude's tool call: \`${readUse ? `${readUse.name} ${JSON.stringify(readUse.input)}` : "no Read was attempted"}\``);
  p(`- Hook result: ${blocked ? "**blocked**" : "not blocked"}`);
  if (s.tier === r.sessions.find((x) => x.with)?.tier && blocked) p("", "What Claude was told:", "", fence(blocked.text), "");
  p(`- Then Claude ran: ${bulkUse ? `\`${bulkUse.input.command}\`` : "no bulk-read"}`);
  if (s.tier === r.sessions.find((x) => x.with)?.tier && bulkRes) p("", "What came back (this is all that entered Claude's context):", "", fence(bulkRes.text), "");
  p(`- Claude's final answer:`, "", fence(s.with.final_text ?? "(none)"), "");
}

// 2. By hand.
p(`## 2. The same command typed by hand in a plain terminal (no agent)`, "");
p(`\`bash --noprofile --norc\`, after installing with \`client/install.sh\` and \`lessusage setup\`:`, "");
p(fence(r.doctor.trim()), "");
for (const s of r.sweep) {
  p(`### ${s.tier}: ${n(s.lines)} lines · \`${s.path}\``, "");
  p(fence(`$ bulk-read --question "${s.question}" --paths ${s.path}\n${s.answer}\n${s.footer}`), "");
}

// 3. Tokens and cost.
p(`## 3. Tokens and cost, with and without Less Usage`, "");
p(`### Across the size sweep (measured token counts)`, "");
p(`"Whole file" is the file as a Read returns it (line-numbered), counted with Anthropic's token counter. "Answer" is the bulk-read answer, counted the same way. Agent cost is what putting those tokens into a Sonnet 5.5 agent's context costs once (cache write, $2.50 per million); every later turn re-reads them at $0.10 per million.`, "");
p(`| Size | Lines | Whole file (tokens) | Answer (tokens) | Kept out of context | Agent cost without | Agent cost with | Less Usage charge | Total with |`);
p(`|---|---:|---:|---:|---:|---:|---:|---:|---:|`);
for (const s of r.sweep) {
  const without = (s.whole_file_tokens * SONNET.cacheWrite) / 1e6;
  const withAgent = ((s.answer_tokens ?? 0) * SONNET.cacheWrite) / 1e6;
  const lu = (s.charged_cents ?? 0) / 100;
  const kept = s.answer_tokens === null ? null : s.whole_file_tokens - s.answer_tokens;
  const pct = kept === null ? "" : ` (${((100 * kept) / s.whole_file_tokens).toFixed(1)}%)`;
  p(`| ${s.tier} | ${n(s.lines)} | ${n(s.whole_file_tokens)} | ${n(s.answer_tokens)} | ${n(kept)}${pct} | ${usd(without)} | ${usd(withAgent)} | ${usd(lu)} | ${usd(withAgent + lu)} |`);
}
p("");
p(`### Real Claude Code sessions: same task, with and without (measured)`, "");
p(`Same prompt, same file, same model. "Without" ran in a separate home folder with nothing installed. Less Usage's charge is added to the "with" total.`, "");
p(`| Size | Lines | Run | Turns | Context written (tokens) | Context re-read (tokens) | Output | Claude Code cost | Less Usage | Total |`);
p(`|---|---:|---|---:|---:|---:|---:|---:|---:|---:|`);
for (const s of r.sessions) {
  if (s.skipped) {
    p(`| ${s.tier} | | skipped: ${s.skipped} | | | | | | | |`);
    continue;
  }
  for (const [label, x] of [["with", s.with], ["without", s.without]]) {
    const luUsd = label === "with" ? (x.lessusage_charged_cents ?? 0) / 100 : 0;
    p(`| ${s.tier} | ${n(s.lines)} | ${label} | ${n(x.turns)} | ${n(x.usage.cache_write + x.usage.input)} | ${n(x.usage.cache_read)} | ${n(x.usage.output)} | ${usd(x.cost_usd)} | ${label === "with" ? usd(luUsd) : "–"} | ${usd((x.cost_usd ?? 0) + luUsd)} |`);
  }
}
p("");

// 4. Timings.
p(`## 4. Timings against Netlify's limits`, "");
p(`Relay time is measured inside the relay (what a Netlify Function would run for); the model time is the part spent waiting for Anthropic. Netlify's documentation gives synchronous functions 60 s; the \`@netlify/functions\` package's own default constant is 30 s. For this sweep the relay's deadline was raised so every size shows its true time.`, "");
p(`| Size | Lines | Relay time | Model time | Client wall time | Under 30 s | Under 60 s |`);
p(`|---|---:|---:|---:|---:|:---:|:---:|`);
for (const s of r.sweep) {
  const t = s.relay_ms ?? s.client_seconds * 1000;
  p(`| ${s.tier} | ${n(s.lines)} | ${sec(s.relay_ms)} | ${sec(s.model_ms)} | ${s.client_seconds.toFixed(1)} s | ${t < 30000 ? "yes" : "**no**"} | ${t < 60000 ? "yes" : "**no**"} |`);
}
if (r.codeWrite) p(`| code-write | | ${sec(r.codeWrite.relay_ms)} | | ${r.codeWrite.client_seconds.toFixed(1)} s | ${r.codeWrite.relay_ms < 30000 ? "yes" : "**no**"} | ${r.codeWrite.relay_ms < 60000 ? "yes" : "**no**"} |`);
p("");

// 5. Fail-open.
const fo = r.failopen;
p(`## 5. Fail-open with a real, working key`, "");
if (fo.session) {
  const st = fo.session.steps;
  p(`### A real Claude Code session where the model call is cut off`, "");
  p(`A second relay with its deadline forced to 3 s, so the real Anthropic call is aborted mid-way, the same thing that happens when Netlify's limit is hit.`, "");
  const lines = [];
  for (const x of st) {
    if (x.kind === "tool_use") lines.push(`→ ${x.name} ${x.name === "Bash" ? x.input.command : JSON.stringify(x.input)}`);
    if (x.kind === "tool_result") lines.push(`  ← ${x.is_error ? "[blocked/error] " : ""}${x.text.split("\n").slice(0, 3).join(" ⏎ ").slice(0, 400)}`);
  }
  p(fence(lines.join("\n")), "");
  p(`Relay log for that request (metadata only):`, "", fence(fo.session_relay_log.map((l) => JSON.stringify(l)).join("\n")), "");
  p(`Final answer: `, "", fence(fo.session.final_text ?? "(none)"), "");
  p(`\`lessusage status\` afterwards:`, "", fence(fo.status_after_session), "");
}
p(`### By hand`, "");
p(fence([
  `# relay deadline cut the real call off`,
  `$ bulk-read ...  → exit ${fo.manual_timeout.code}`,
  fo.manual_timeout.stderr.trim(),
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
  fo.hook_after_recovery ? JSON.parse(fo.hook_after_recovery).hookSpecificOutput?.permissionDecision ?? fo.hook_after_recovery : "(no output: read allowed)",
].join("\n")), "");

// 6. code-write.
if (r.codeWrite) {
  p(`## 6. code-write`, "");
  p(fence(`${r.codeWrite.stdout}\n${r.codeWrite.stderr}`), "");
  p(`Self-check passed: ${r.codeWrite.self_check_passed} · model calls: ${r.codeWrite.attempts}`, "");
  if (r.codeWrite.written) p(`<details><summary>The generated file</summary>`, "", fence(r.codeWrite.written, "ts"), "", `</details>`, "");
}

writeFileSync("docs/PHASE0-PROOF.md", `${out.join("\n")}\n`);
console.log("Wrote docs/PHASE0-PROOF.md");
