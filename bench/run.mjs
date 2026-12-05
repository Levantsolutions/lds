#!/usr/bin/env node
// Less Usage savings benchmark, with real requests to Anthropic.
//
// For each fixed task (bench/tasks.mjs) over real open-source code from the
// npm registry, it compares two ways a coding agent can work:
//
//   Without Less Usage: the agent reads the whole file into its own chat
//   (exactly as its file-reading tool shows it, with line numbers), and for a
//   new file, writes every line of it itself.
//
//   With Less Usage: the agent asks a question (or describes the file), and
//   its chat receives only Less Usage's short answer, as the add-on shows it.
//
// Token counts for both come from Anthropic's token counter for the agent's
// model (free). The smaller model's work runs through the relay's own code
// (packages/core, the same code the hosted service runs), so its cost is real.
// Each answer is checked against facts in the file, so accuracy is reported
// next to the savings.
//
// Usage: LESSUSAGE_ANTHROPIC_API_KEY=... node bench/run.mjs
//   BENCH_BUDGET_USD   stop before spending more than this on the smaller model (default 5)
//   BENCH_AGENT_MODEL  the agent model whose tokens are counted (default claude-opus-5-5)
//   BENCH_ONLY         comma-separated task ids to run (default: all)
// Output: bench/results/latest.json and bench/RESULTS.md

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { build } from "esbuild";
import { PACKAGES, READS, WRITES } from "./tasks.mjs";

const ROOT = resolve(dirname(new URL(import.meta.url).pathname), "..");
const CACHE = join(ROOT, "bench/.cache");
const AGENT_MODEL = process.env.BENCH_AGENT_MODEL || "claude-opus-5-5";
const BUDGET_CENTS = Number(process.env.BENCH_BUDGET_USD || "5") * 100;
const ONLY = (process.env.BENCH_ONLY || "").split(",").filter(Boolean);
const apiKey = process.env.ANTHROPIC_API_KEY || process.env.LESSUSAGE_ANTHROPIC_API_KEY;
if (!apiKey) {
  console.error("Set LESSUSAGE_ANTHROPIC_API_KEY (or ANTHROPIC_API_KEY) to run the benchmark.");
  process.exit(2);
}

// 1. The code: each package from the npm registry, at its pinned version.
mkdirSync(CACHE, { recursive: true });
for (const p of PACKAGES) {
  const dir = join(CACHE, p.name);
  if (existsSync(join(dir, "package.json"))) continue;
  const packed = spawnSync("npm", ["pack", `${p.name}@${p.version}`, "--pack-destination", CACHE, "--silent"], { encoding: "utf8" });
  if (packed.status !== 0) throw new Error(`npm pack ${p.name}@${p.version} failed: ${packed.stderr}`);
  mkdirSync(dir, { recursive: true });
  const tgz = join(CACHE, packed.stdout.trim().split("\n").pop());
  const untar = spawnSync("tar", ["xzf", tgz, "-C", dir, "--strip-components=1"], { encoding: "utf8" });
  if (untar.status !== 0) throw new Error(`unpacking ${tgz} failed: ${untar.stderr}`);
}
const source = (rel) => readFileSync(join(CACHE, rel), "utf8");

// 2. The relay's own code, bundled as the dev server bundles it.
await build({
  entryPoints: { core: "packages/core/src/index.ts", providers: "packages/providers/src/index.ts" },
  outdir: join(CACHE, "build"),
  bundle: true,
  platform: "node",
  format: "esm",
  packages: "external",
  outExtension: { ".js": ".mjs" },
  logLevel: "warning",
  absWorkingDir: ROOT,
});
const core = await import(pathToFileURL(join(CACHE, "build/core.mjs")).href);
const providers = await import(pathToFileURL(join(CACHE, "build/providers.mjs")).href);
const handle = core.createDelegateHandler({
  provider: new providers.AnthropicAdapter({ apiKey }),
  authenticate: async () => ({ keyId: "bench", userId: null }),
  logger: core.createLogger({ write: () => {} }),
  config: core.loadRelayConfig({}),
});
const margin = core.DEFAULT_PRICING.usage_margin_percent / 100;
const agentIn = providers.listInputPrice(AGENT_MODEL); // $ per million tokens
const agentOut = providers.listOutputPrice(AGENT_MODEL);

const anthropic = new Anthropic({ apiKey, logLevel: "off", maxRetries: 3 });
const EMPTY = await countRaw("");
async function countRaw(text) {
  const r = await anthropic.messages.countTokens({ model: AGENT_MODEL, messages: [{ role: "user", content: text || "." }] });
  return r.input_tokens;
}
/** Tokens a piece of text takes in the agent's chat (without the message's own framing). */
const tokens = async (text) => Math.max(0, (await countRaw(text)) - EMPTY);

/** A file as an agent's file-reading tool shows it: every line, numbered. */
function asRead(rel) {
  const lines = source(rel).replace(/\n$/, "").split("\n");
  return lines.map((l, i) => `${String(i + 1).padStart(6)}\t${l}`).join("\n");
}

function passes(text, check) {
  const t = text.toLowerCase();
  const all = (check.all ?? []).every((w) => t.includes(w.toLowerCase()));
  const some = check.some ? check.some.filter((w) => t.includes(w.toLowerCase())).length >= (check.min ?? 1) : true;
  return all && some;
}

async function delegate(body) {
  const res = await handle(
    new Request("http://bench.local/v1/delegate", { method: "POST", headers: { authorization: "Bearer bench", "content-type": "application/json" }, body: JSON.stringify(body) }),
    { requestId: `bench-${Date.now()}` },
  );
  const json = await res.json();
  if (res.status !== 200) throw new Error(`relay ${res.status}: ${json.error?.code} ${json.error?.message}`);
  return json;
}

const footer = (reply, what) =>
  `Less Usage ${what}. About ${Math.max(0, reply.usage.input_units - reply.usage.output_units).toLocaleString("en-US")} tokens stayed out of this chat (estimated). Cost: $${((reply.usage.provider_cost_cents * (1 + margin)) / 100).toFixed(4)}.`;

let spentCents = 0;
const rows = [];
const want = (id) => !ONLY.length || ONLY.includes(id);

for (const task of READS.filter((t) => want(t.id))) {
  if (spentCents >= BUDGET_CENTS) break;
  const started = Date.now();
  const reply = await delegate({ mode: "bulk-read", question: task.question, files: task.files.map((f) => ({ path: f, content: source(f) })) });
  const seconds = (Date.now() - started) / 1000;
  spentCents += reply.usage.provider_cost_cents;
  const shown = `${reply.answer.trim()}\n\n${footer(reply, "read the file")}`;
  const call = JSON.stringify({ question: task.question, paths: task.files });
  const without = (await Promise.all(task.files.map((f) => tokens(asRead(f))))).reduce((a, b) => a + b, 0);
  const withLu = (await tokens(call)) + (await tokens(shown));
  const row = {
    id: task.id,
    kind: "read",
    files: task.files,
    lines: task.files.reduce((n, f) => n + source(f).split("\n").length, 0),
    question: task.question,
    tokens_without: without,
    tokens_with: withLu,
    saved_pct: Math.round((1 - withLu / without) * 1000) / 10,
    correct: passes(reply.answer, task.check),
    seconds: Math.round(seconds * 10) / 10,
    model: reply.model,
    less_usage_cost_usd: (reply.usage.provider_cost_cents * (1 + margin)) / 100,
    agent_cost_saved_usd: ((without - withLu) * agentIn) / 1e6,
    answer: reply.answer,
  };
  rows.push(row);
  console.log(`${row.correct ? "ok " : "MISS"} ${task.id.padEnd(22)} ${String(without).padStart(6)} → ${String(withLu).padStart(5)} tokens (${row.saved_pct}% saved), ${row.seconds}s`);
}

for (const task of WRITES.filter((t) => want(t.id))) {
  if (spentCents >= BUDGET_CENTS) break;
  const started = Date.now();
  const reply = await delegate({ mode: "code-write", spec: task.spec, reference: task.reference, target: task.target, files: [{ path: task.reference, content: source(task.reference) }] });
  const seconds = (Date.now() - started) / 1000;
  spentCents += reply.usage.provider_cost_cents;
  const code = reply.answer;
  // Without: the agent reads the reference file and writes every line of the new one itself.
  const readTokens = await tokens(asRead(task.reference));
  const writeTokens = await tokens(code);
  // With: the agent writes a short description; its chat gets a one-line confirmation.
  const specTokens = await tokens(JSON.stringify({ spec: task.spec, reference: task.reference, target: task.target }));
  const confirm = await tokens(`Saved ${task.target}. It passed the automatic check. Use read_lines to look at any part of it.\n\n${footer(reply, "wrote the file")}`);
  const parses = (() => {
    const ext = /^\s*(import|export)\s/m.test(code) ? ".mjs" : ".cjs";
    const file = join(CACHE, `check-${task.id}${ext}`);
    writeFileSync(file, code);
    return spawnSync(process.execPath, ["--check", file]).status === 0;
  })();
  const without = readTokens + writeTokens;
  const withLu = specTokens + confirm;
  const row = {
    id: task.id,
    kind: "write",
    files: [task.reference],
    lines: code.split("\n").length,
    question: task.spec,
    tokens_without: without,
    tokens_with: withLu,
    saved_pct: Math.round((1 - withLu / without) * 1000) / 10,
    correct: parses && passes(code, task.check) && reply.check?.passed !== false,
    seconds: Math.round(seconds * 10) / 10,
    model: reply.model,
    less_usage_cost_usd: (reply.usage.provider_cost_cents * (1 + margin)) / 100,
    agent_cost_saved_usd: (readTokens * agentIn + writeTokens * agentOut - specTokens * agentOut - confirm * agentIn) / 1e6,
    answer: code,
  };
  rows.push(row);
  console.log(`${row.correct ? "ok " : "MISS"} ${task.id.padEnd(22)} ${String(without).padStart(6)} → ${String(withLu).padStart(5)} tokens (${row.saved_pct}% saved), ${row.seconds}s`);
}

// 3. Summary.
const pct = rows.map((r) => r.saved_pct).sort((a, b) => a - b);
const quantile = (q) => pct[Math.min(pct.length - 1, Math.floor(q * (pct.length - 1) + 0.5))];
const sum = (k) => rows.reduce((s, r) => s + r[k], 0);
const summary = {
  run_at: new Date().toISOString(),
  agent_model: AGENT_MODEL,
  packages: PACKAGES.map((p) => `${p.name}@${p.version}`),
  tasks: rows.length,
  correct: rows.filter((r) => r.correct).length,
  saved_pct: { min: pct[0], median: quantile(0.5), max: pct.at(-1), p25: quantile(0.25), p75: quantile(0.75) },
  overall_saved_pct: Math.round((1 - sum("tokens_with") / sum("tokens_without")) * 1000) / 10,
  tokens_without: sum("tokens_without"),
  tokens_with: sum("tokens_with"),
  less_usage_cost_usd: Math.round(sum("less_usage_cost_usd") * 10000) / 10000,
  agent_cost_saved_usd: Math.round(sum("agent_cost_saved_usd") * 10000) / 10000,
  median_seconds: rows.map((r) => r.seconds).sort((a, b) => a - b)[Math.floor(rows.length / 2)],
  margin_pct: core.DEFAULT_PRICING.usage_margin_percent,
};
mkdirSync(join(ROOT, "bench/results"), { recursive: true });
writeFileSync(join(ROOT, "bench/results/latest.json"), JSON.stringify({ summary, rows }, null, 2) + "\n");

const md = [
  "# Less Usage savings benchmark",
  "",
  `Run ${summary.run_at.slice(0, 10)} · agent model ${AGENT_MODEL} · code: ${summary.packages.join(", ")} (from the npm registry).`,
  "",
  `**${summary.tasks} tasks, ${summary.correct} answered correctly.** Tokens kept out of the agent's chat: median **${summary.saved_pct.median}%** (range ${summary.saved_pct.min}% to ${summary.saved_pct.max}%; overall ${summary.overall_saved_pct}%).`,
  "",
  `Cost of Less Usage's own model for all tasks: $${summary.less_usage_cost_usd.toFixed(4)} (provider price + ${summary.margin_pct}%). Cost of the same tokens on ${AGENT_MODEL}: $${summary.agent_cost_saved_usd.toFixed(4)}.`,
  "",
  "## Method",
  "",
  "- **Without Less Usage:** the agent reads each whole file into its chat, numbered line by line as its file-reading tool shows it; for a new file, it reads the reference file and writes every line itself.",
  "- **With Less Usage:** the agent's chat holds only its question (or a short description of the file) and Less Usage's answer, exactly as the add-on shows it.",
  "- Token counts come from Anthropic's token counter for the agent model. The smaller model's work runs through the relay's own code, with its default model choice.",
  "- Each answer is checked for facts that are in the file (listed in `bench/tasks.mjs`); a new file must also be valid JavaScript.",
  "- One read per task, counted once. In a real session the agent re-reads its whole chat on every later step, so the real saving is usually larger.",
  "",
  "## Tasks",
  "",
  "| Task | Lines | Without | With | Saved | Correct | Seconds |",
  "| --- | ---: | ---: | ---: | ---: | :---: | ---: |",
  ...rows.map((r) => `| ${r.id} | ${r.lines} | ${r.tokens_without} | ${r.tokens_with} | ${r.saved_pct}% | ${r.correct ? "yes" : "no"} | ${r.seconds} |`),
  "",
  "Repeat with `LESSUSAGE_ANTHROPIC_API_KEY=… node bench/run.mjs`.",
  "",
].join("\n");
writeFileSync(join(ROOT, "bench/RESULTS.md"), md);
console.log(`\n${summary.correct}/${summary.tasks} correct · median ${summary.saved_pct.median}% saved · Less Usage cost $${summary.less_usage_cost_usd.toFixed(4)}`);
