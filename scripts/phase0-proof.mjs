#!/usr/bin/env node
// Phase 0 end-to-end proof, with real requests to Anthropic.
//
//   1. Size sweep (628 → 38,907 lines of real open-source code): bulk-read by
//      hand in a plain terminal, timed at the client and inside the relay;
//      whole-file tokens vs answer tokens from Anthropic's token counter (free).
//   2. Real Claude Code sessions, the same task with and without Less Usage:
//      the hook blocks a real Read, Claude runs bulk-read, and answers. The
//      baseline runs in a separate home with no plugin installed at all.
//   3. Fail-open with a working key: a relay whose deadline is forced short so
//      the real model call is cut off (a real session and by hand), a wrong
//      Less Usage key, an unreachable service, then recovery.
//   4. One code-write following a real reference file.
//
// Everything runs against the local relay (scripts/dev-server.mjs: the same
// function code Netlify runs). Spend is capped per session and in total.
// Output: .dev/proof/results.json and .dev/proof/sessions/*.jsonl.
//
// Usage: ANTHROPIC_API_KEY=... node scripts/phase0-proof.mjs
// In a Claude Code cloud session the runtime withholds a variable named
// ANTHROPIC_API_KEY, so the key can also be given as LESSUSAGE_ANTHROPIC_API_KEY.

import { spawn, spawnSync } from "node:child_process";
import { createHash, randomInt } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { basename, dirname, join, resolve } from "node:path";
import Anthropic from "@anthropic-ai/sdk";

const ROOT = resolve(dirname(new URL(import.meta.url).pathname), "..");
const OUT = join(ROOT, ".dev/proof");
const HOME = join(OUT, "home"); // Less Usage installed
const HOME_BASE = join(OUT, "home-baseline"); // nothing installed
const WORK = join(OUT, "work");
const SESSION_MODEL = process.env.PROOF_SESSION_MODEL || "claude-sonnet-5-5";
const SESSION_BUDGET_USD = process.env.PROOF_SESSION_BUDGET_USD || "1.00";
const TOTAL_SESSION_BUDGET_USD = Number(process.env.PROOF_TOTAL_SESSION_BUDGET_USD || "3.50");
const SESSION_TIERS = (process.env.PROOF_SESSION_TIERS || "S,M,L,XL").split(",");
// Claude's choice of tool varies between runs, so each with/without pair can be repeated.
const REPEATS = Math.max(1, Number(process.env.PROOF_REPEATS || "1"));
const PARTS = (process.env.PROOF_PARTS || "sweep,codewrite,sessions,failopen").split(",");
const RESULTS_FILE = process.env.PROOF_RESULTS_FILE || "results.json";
// Sweep tiers in order; a tier listed more than once is read that many times (e.g. "XL,XL,XL,XL,L,XXL").
const SWEEP_TIERS = (process.env.PROOF_SWEEP_TIERS || "S,M,L,XL,XXL").split(",");
// Sessions: a question to ask instead of each tier's own; and the sides to run: "with,without", or "with"
// alone when the change being checked can't affect the without side, so an earlier baseline stands.
const SESSION_QUESTION = process.env.PROOF_SESSION_QUESTION || "";
const SESSION_SIDES = (process.env.PROOF_SESSION_SIDES || "with,without").split(",");
const PROMPT_STYLE = process.env.PROOF_PROMPT_STYLE === "natural" ? "natural" : "read";
const CLAUDE_DIR = dirname(spawnSync("bash", ["-lc", "command -v claude"], { encoding: "utf8" }).stdout.trim() || "/opt/node22/bin/claude");

process.env.ANTHROPIC_API_KEY ||= process.env.LESSUSAGE_ANTHROPIC_API_KEY ?? "";
if (!process.env.ANTHROPIC_API_KEY) {
  console.error("Neither ANTHROPIC_API_KEY nor LESSUSAGE_ANTHROPIC_API_KEY is set in this session, so the real proof can't run yet.");
  process.exit(2);
}

const FILES = [
  { tier: "S", path: "node_modules/@anthropic-ai/sdk/src/lib/environments/worker.ts", question: "How does the worker decide when to stop, and what does it do on each kind of error?" },
  { tier: "M", path: "node_modules/@anthropic-ai/sdk/src/client.ts", question: "What are the retry rules: which responses are retried, the default number of retries, and how the delay between retries is calculated?" },
  { tier: "L", path: "node_modules/zod/src/v4/core/schemas.ts", question: "List every schema constructor that handles string formats (email, url, uuid and so on), with the line where each is defined." },
  { tier: "XL", path: "node_modules/@anthropic-ai/sdk/src/resources/beta/messages/messages.ts", question: "Which parameters does the streaming create call accept that the non-streaming one does not, and where are the stream event types defined?" },
  { tier: "XXL", path: "node_modules/vite/dist/node/chunks/node.js", question: "Where is the dev server's HTTP request pipeline set up, and which middlewares does it register, in order?" },
];

const anthropic = new Anthropic({ logLevel: "off", maxRetries: 2 });

function sh(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, ...opts });
  return { code: r.status ?? -1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

function numbered(content) {
  const body = content.endsWith("\n") ? content.slice(0, -1) : content;
  return body
    .split("\n")
    .map((l, i) => `${String(i + 1).padStart(6, " ")}\t${l}`)
    .join("\n");
}

async function countTokens(text, model = SESSION_MODEL) {
  const r = await anthropic.messages.countTokens({ model, messages: [{ role: "user", content: text }] });
  return r.input_tokens;
}

function freePort() {
  return new Promise((res) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => res(port));
    });
  });
}

function mintKey() {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let s = "";
  while (s.length < 40) s += alphabet[randomInt(62)];
  return `lu_dev_${s}`;
}

async function startRelay(port, keySha, extraEnv = {}) {
  const child = spawn(process.execPath, ["scripts/dev-server.mjs"], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), LESSUSAGE_PHASE0_KEY_SHA256: keySha, ...extraEnv },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const log = [];
  let buf = "";
  const onData = (d) => {
    buf += d.toString();
    let i;
    while ((i = buf.indexOf("\n")) !== -1) {
      log.push(buf.slice(0, i));
      buf = buf.slice(i + 1);
    }
  };
  child.stdout.on("data", onData);
  child.stderr.on("data", onData);
  for (let i = 0; i < 100; i++) {
    if (log.some((l) => l.includes("dev server on"))) return { child, log };
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`relay didn't start:\n${log.join("\n")}`);
}

/** Commands run synchronously, so let the relay's buffered log lines arrive first. */
const drain = () => new Promise((r) => setTimeout(r, 300));
const relayJson = (relay, from) =>
  relay.log
    .slice(from)
    .filter((l) => l.startsWith("{"))
    .map((l) => JSON.parse(l));

function envFor(home, extra = {}) {
  return {
    PATH: `${join(home, ".local/bin")}:${CLAUDE_DIR}:/usr/local/bin:/usr/bin:/bin`,
    HOME: home,
    XDG_CONFIG_HOME: join(home, ".config"),
    XDG_STATE_HOME: join(home, ".state"),
    LANG: "C.UTF-8",
    ...extra,
  };
}

/** Run a command in a plain, non-login, no-rc bash: no agent involved. */
function plain(script, args = [], extra = {}) {
  const t0 = performance.now();
  const r = sh("bash", ["--noprofile", "--norc", "-c", script, "_", ...args], { cwd: ROOT, env: envFor(HOME, extra) });
  return { ...r, seconds: Number(((performance.now() - t0) / 1000).toFixed(2)) };
}

function parseStream(stdout) {
  const events = stdout
    .split("\n")
    .filter(Boolean)
    .map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
  const steps = [];
  for (const e of events) {
    for (const block of e.message?.content ?? []) {
      if (block.type === "tool_use") steps.push({ kind: "tool_use", id: block.id, name: block.name, input: block.input });
      if (block.type === "tool_result") {
        const text = typeof block.content === "string" ? block.content : (block.content ?? []).map((c) => c.text ?? "").join("");
        steps.push({ kind: "tool_result", id: block.tool_use_id, is_error: Boolean(block.is_error), text: text.length > 6000 ? `${text.slice(0, 6000)}\n…[${text.length - 6000} more characters]` : text });
      }
    }
    if (e.type === "system" && e.subtype && /hook|notice|message/i.test(e.subtype)) steps.push({ kind: "system", subtype: e.subtype, text: e.message ?? e.content ?? "" });
  }
  const result = events.find((e) => e.type === "result") ?? null;
  return { steps, result, events: events.length };
}

/** Which tools Claude used, in order: "Read", "Grep", "bulk-read" and so on. */
function toolSummary(steps) {
  const sequence = steps
    .filter((x) => x.kind === "tool_use")
    .map((x) => (x.name === "Bash" && /\bbulk-read\b/.test(x.input?.command ?? "") ? "bulk-read" : x.name));
  const count = (n) => sequence.filter((x) => x === n).length;
  return { sequence, used_bulk_read: count("bulk-read") > 0, bulk_read: count("bulk-read"), grep: count("Grep"), read: count("Read") };
}

function runSession(label, home, cwd, prompt, extraEnv = {}) {
  const args = [
    "-p", prompt,
    "--model", SESSION_MODEL,
    "--output-format", "stream-json",
    "--verbose",
    "--max-budget-usd", SESSION_BUDGET_USD,
    "--allowedTools", "Read", "Grep", "Glob", "Bash(bulk-read:*)",
  ];
  const t0 = performance.now();
  const r = sh("claude", args, { cwd, env: envFor(home, { ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY, ...extraEnv }), timeout: 900_000 });
  mkdirSync(join(OUT, "sessions"), { recursive: true });
  writeFileSync(join(OUT, "sessions", `${label}.jsonl`), r.stdout);
  const parsed = parseStream(r.stdout);
  const u = parsed.result?.usage ?? {};
  return {
    label,
    seconds: Number(((performance.now() - t0) / 1000).toFixed(1)),
    exit: r.code,
    cost_usd: parsed.result?.total_cost_usd ?? null,
    turns: parsed.result?.num_turns ?? null,
    usage: { input: u.input_tokens ?? 0, cache_write: u.cache_creation_input_tokens ?? 0, cache_read: u.cache_read_input_tokens ?? 0, output: u.output_tokens ?? 0 },
    final_text: parsed.result?.result ?? null,
    steps: parsed.steps,
    stderr_tail: r.stderr.slice(-1500),
  };
}

async function main() {
  // A full run starts clean; a partial run into its own results file keeps earlier runs' data.
  if (PARTS.includes("sweep") && RESULTS_FILE === "results.json") rmSync(OUT, { recursive: true, force: true });
  rmSync(HOME, { recursive: true, force: true });
  for (const d of [HOME, HOME_BASE, WORK]) mkdirSync(d, { recursive: true });

  const key = mintKey();
  const keySha = createHash("sha256").update(key).digest("hex");
  const port = await freePort();
  // The relay runs with its production settings: 25 s deadline, reads over ~90K tokens split into parts.
  const relay = await startRelay(port, keySha);
  const results = { date: new Date().toISOString(), session_model: SESSION_MODEL, prompt_version: null, sweep: [], sessions: [], failopen: {}, codeWrite: null, spend: {} };
  let slowRelay = null;

  try {
    // Install exactly as a customer would, into an isolated home.
    const inst = sh("bash", ["client/install.sh"], { cwd: ROOT, env: envFor(HOME), input: "" });
    if (inst.code !== 0) throw new Error(`install failed:\n${inst.stdout}\n${inst.stderr}`);
    results.install = inst.stdout;
    const setup = sh("bash", ["--noprofile", "--norc", "-c", `lessusage setup --endpoint http://127.0.0.1:${port}`], { env: envFor(HOME), input: `${key}\n` });
    if (setup.code !== 0) throw new Error(`setup failed: ${setup.stderr}`);
    results.doctor = plain("lessusage doctor").stdout;
    results.plugin_list = sh("claude", ["plugin", "list"], { env: envFor(HOME) }).stdout;

    // 1. Size sweep, by hand in a plain terminal.
    const sweepFiles = SWEEP_TIERS.map((t) => FILES.find((f) => f.tier === t)).filter(Boolean);
    for (const [i, f] of (PARTS.includes("sweep") ? sweepFiles : []).entries()) {
      const repeat = sweepFiles.slice(0, i + 1).filter((x) => x.tier === f.tier).length;
      const content = readFileSync(join(ROOT, f.path), "utf8");
      const lines = content.split("\n").length - (content.endsWith("\n") ? 1 : 0);
      const wholeFileTokens = await countTokens(numbered(content));
      const mark = relay.log.length;
      const r = plain('bulk-read --question "$1" --paths "$2"', [f.question, f.path]);
      await drain();
      const log = relayJson(relay, mark).find((l) => l.event === "delegate") ?? {};
      const answer = r.code === 0 ? r.stdout.trim() : "";
      const answerTokens = answer ? await countTokens(answer) : null;
      results.prompt_version ??= log.prompt_version ?? null;
      results.sweep.push({
        tier: f.tier,
        repeat,
        path: f.path,
        lines,
        bytes: statSync(join(ROOT, f.path)).size,
        question: f.question,
        exit: r.code,
        client_seconds: r.seconds,
        relay_ms: log.duration_ms ?? null,
        model_ms: log.provider_ms ?? null,
        whole_file_tokens: wholeFileTokens,
        answer_tokens: answerTokens,
        relay_input_units: log.input_units ?? null,
        relay_output_units: log.output_units ?? null,
        thinking_units: log.thinking_units ?? null,
        provider_cost_cents: log.provider_cost_cents ?? null,
        charged_cents: log.cost_cents ?? null,
        relay_status: log.status ?? null,
        error_code: log.error_code ?? null,
        chunks: log.chunks ?? 1,
        calls: log.attempts ?? null,
        estimated_cost: log.estimated_cost ?? false,
        answer,
        footer: r.stderr.trim(),
      });
      process.stdout.write(`  sweep ${f.tier.padEnd(3)} ${String(lines).padStart(6)} lines  exit ${r.code}  ${r.seconds}s\n`);
    }

    // 4. One code-write following a real reference file.
    if (PARTS.includes("codewrite")) {
      const ref = "node_modules/@anthropic-ai/sdk/src/resources/models.ts";
      const target = join(OUT, "generated/teams.ts");
      const mark = relay.log.length;
      const r = plain('code-write --spec "$1" --reference "$2" --target "$3"', [
        "A Teams resource in the same style: retrieve(teamID) calling GET /v1/teams/{team_id}, and list(params) returning a paginated Page of Team via GET /v1/teams with after_id, before_id and limit. Define Team (id, name, created_at, type: 'team') and the params types.",
        ref,
        target,
      ]);
      await drain();
      const log = relayJson(relay, mark).find((l) => l.event === "delegate") ?? {};
      results.codeWrite = { exit: r.code, client_seconds: r.seconds, relay_ms: log.duration_ms ?? null, attempts: log.attempts ?? null, self_check_passed: log.self_check_passed ?? null, charged_cents: log.cost_cents ?? null, stdout: r.stdout.trim(), stderr: r.stderr.trim(), written: existsSync(target) ? readFileSync(target, "utf8") : null };
      process.stdout.write(`  code-write exit ${r.code} ${r.seconds}s\n`);
    }

    // 2. Real Claude Code sessions: with Less Usage, and the same task with nothing installed.
    let spent = 0;
    for (const f of PARTS.includes("sessions") ? FILES.filter((x) => SESSION_TIERS.includes(x.tier)) : []) {
      const dir = join(WORK, f.tier);
      mkdirSync(join(dir, "src"), { recursive: true });
      cpSync(join(ROOT, f.path), join(dir, "src", basename(f.path)));
      // "read" tells Claude to read the file (the case Less Usage is built for); "natural" just asks about it,
      // leaving Claude free to search instead, as people often do.
      const prompt =
        PROMPT_STYLE === "natural"
          ? `In src/${basename(f.path)}: ${SESSION_QUESTION || f.question} Keep the answer to a few short bullets.`
          : `Read src/${basename(f.path)} and answer: ${SESSION_QUESTION || f.question} Keep the answer to a few short bullets.`;
      for (let repeat = 1; repeat <= REPEATS; repeat++) {
        if (spent > TOTAL_SESSION_BUDGET_USD) {
          results.sessions.push({ tier: f.tier, repeat, skipped: `total session budget of $${TOTAL_SESSION_BUDGET_USD} reached` });
          continue;
        }
        plain("lessusage resume");
        const mark = relay.log.length;
        const withLU = runSession(`${f.tier}-with-${repeat}`, HOME, dir, prompt);
        await drain();
        const lu = relayJson(relay, mark).filter((l) => l.event === "delegate");
        withLU.relay_log = lu;
        withLU.lessusage_charged_cents = lu.reduce((s, l) => s + (l.cost_cents ?? 0), 0);
        withLU.lessusage_provider_cents = lu.reduce((s, l) => s + (l.provider_cost_cents ?? 0), 0);
        withLU.lessusage_calls = lu.length;
        withLU.tools = toolSummary(withLU.steps);
        const without = SESSION_SIDES.includes("without") ? runSession(`${f.tier}-without-${repeat}`, HOME_BASE, dir, prompt) : null;
        if (without) without.tools = toolSummary(without.steps);
        spent += (withLU.cost_usd ?? 0) + (without?.cost_usd ?? 0);
        results.sessions.push({ tier: f.tier, repeat, style: PROMPT_STYLE, lines: results.sweep.find((s) => s.tier === f.tier)?.lines, prompt, with: withLU, without });
        process.stdout.write(
          `  session ${f.tier} #${repeat}: with $${withLU.cost_usd} + LU ${withLU.lessusage_charged_cents.toFixed(3)}¢ [${withLU.tools.sequence.join(" ")}] / without ${without ? `$${without.cost_usd} [${without.tools.sequence.join(" ")}]` : "(not run)"}\n`,
        );
      }
    }
    results.spend.sessions_usd = spent;

    // 3. Fail-open with a working key.
    if (PARTS.includes("failopen")) {
      const fo = results.failopen;
      const slowPort = await freePort();
      slowRelay = await startRelay(slowPort, keySha, { LESSUSAGE_DEADLINE_MS: "3000" });
      const slowEnv = { LESSUSAGE_ENDPOINT: `http://127.0.0.1:${slowPort}` };
      const f = FILES[1];

      // 3a. A real session where the model call is cut off at the relay's deadline.
      // After a block, Claude may choose Grep instead of bulk-read; that run doesn't
      // exercise the failure, so try again (at most three sessions).
      const sf = FILES[0];
      const dir = join(WORK, "failopen");
      mkdirSync(join(dir, "src"), { recursive: true });
      cpSync(join(ROOT, sf.path), join(dir, "src", basename(sf.path)));
      fo.session_attempts = [];
      for (let attempt = 1; attempt <= 3; attempt++) {
        plain("lessusage resume");
        const mark = slowRelay.log.length;
        const s = runSession(`failopen-session-${attempt}`, HOME, dir, `Read src/${basename(sf.path)} and answer: ${sf.question} Keep the answer to a few short bullets.`, slowEnv);
        await drain();
        s.relay_log = relayJson(slowRelay, mark);
        s.status_after = plain("lessusage status").stdout.trim();
        fo.session_attempts.push({ attempt, cost_usd: s.cost_usd, used_bulk_read: s.steps.some((x) => x.kind === "tool_use" && x.name === "Bash" && /bulk-read/.test(x.input?.command ?? "")) });
        fo.session = s;
        fo.session_relay_log = s.relay_log;
        fo.status_after_session = s.status_after;
        if (fo.session_attempts.at(-1).used_bulk_read) break;
      }

      // 3b. By hand: the same cut-off, then what the hook does while paused.
      plain("lessusage resume");
      const manualMark = slowRelay.log.length;
      fo.manual_timeout = plain('bulk-read --question "$1" --paths "$2"', [f.question, f.path], slowEnv);
      await drain();
      fo.manual_timeout_relay_log = relayJson(slowRelay, manualMark);
      fo.status_after_manual = plain("lessusage status").stdout.trim();
      const hookInput = JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Read", tool_input: { file_path: join(ROOT, FILES[2].path) }, cwd: ROOT });
      fo.hook_while_paused = sh(join(HOME, ".lessusage/marketplace/plugin/hooks/check-file-size"), [], { env: envFor(HOME), input: hookInput }).stdout.trim();
      fo.hook_while_paused_again = sh(join(HOME, ".lessusage/marketplace/plugin/hooks/check-file-size"), [], { env: envFor(HOME), input: hookInput }).stdout.trim();

      // 3c. Wrong Less Usage key, with a working Anthropic key behind the relay.
      plain("lessusage resume");
      fo.wrong_key = plain('bulk-read --question "$1" --paths "$2"', [f.question, f.path], { LESSUSAGE_API_KEY: `lu_dev_${"x".repeat(40)}` });

      // 3d. Service unreachable.
      plain("lessusage resume");
      fo.unreachable = plain('bulk-read --question "$1" --paths "$2"', [f.question, f.path], { LESSUSAGE_ENDPOINT: "http://127.0.0.1:9" });
      fo.status_after_unreachable = plain("lessusage status").stdout.trim();

      // 3e. Recovery: the next success ends the pause by itself (no resume).
      fo.recovery = plain('bulk-read --question "$1" --paths "$2"', ["Which class is the default export?", f.path]);
      fo.status_after_recovery = plain("lessusage status").stdout.trim();
      const blockInput = hookInput;
      fo.hook_after_recovery = sh(join(HOME, ".lessusage/marketplace/plugin/hooks/check-file-size"), [], { env: envFor(HOME), input: blockInput }).stdout.trim();
      process.stdout.write(`  fail-open: session exit ${fo.session.exit}, manual exit ${fo.manual_timeout.code}, wrong key ${fo.wrong_key.code}, unreachable ${fo.unreachable.code}, recovery ${fo.recovery.code}\n`);
    }
  } finally {
    await drain();
    relay.child.kill();
    slowRelay?.child.kill();
    results.relay_log = relay.log;
    results.slow_relay_log = slowRelay?.log ?? [];
    writeFileSync(join(OUT, RESULTS_FILE), JSON.stringify(results, null, 2));
  }
  process.stdout.write(`\nRaw results: ${join(OUT, RESULTS_FILE)}\n`);
}

await main();
