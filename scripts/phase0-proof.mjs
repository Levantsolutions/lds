#!/usr/bin/env node
// Phase 0 end-to-end proof, with real requests to Anthropic.
//
//   A. A real Claude Code session with the Less Usage plugin: the hook blocks a
//      real Read of a large file, Claude runs bulk-read, and answers. The same
//      question without the plugin is the baseline (tokens and cost compared).
//   B. bulk-read run by hand in a plain terminal (bash --noprofile --norc).
//   C. Tokens saved per file: what a whole-file Read puts in context vs. the
//      bulk-read answer, counted with Anthropic's token counter (free).
//   D. Latency by file size vs. the Netlify Functions synchronous limit, plus
//      one code-write.
//
// Everything runs against the local relay (scripts/dev-server.mjs, the same
// function code Netlify runs). Test files are real public open-source source
// files from installed npm packages. Output: .dev/proof/ (raw) and
// docs/PHASE0-PROOF.md (report). Spend is capped per Claude Code session.
//
// Usage: ANTHROPIC_API_KEY=... node scripts/phase0-proof.mjs [--skip-sessions]

import { spawn, spawnSync } from "node:child_process";
import { createHash, randomInt } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import Anthropic from "@anthropic-ai/sdk";

const ROOT = resolve(dirname(new URL(import.meta.url).pathname), "..");
const OUT = join(ROOT, ".dev/proof");
const HOME = join(OUT, "home");
const WORK = join(OUT, "work");
const SKIP_SESSIONS = process.argv.includes("--skip-sessions");
const SESSION_MODEL = process.env.PROOF_SESSION_MODEL || "claude-sonnet-5-5";
const SESSION_BUDGET_USD = process.env.PROOF_SESSION_BUDGET_USD || "1.00";
const NETLIFY_SYNC_LIMIT_S = 60; // docs.netlify.com, functions overview (checked 2026-12-03)
const NETLIFY_PKG_CONSTANT_S = 30; // @netlify/functions 6.1.2 SYNCHRONOUS_FUNCTION_TIMEOUT
const RELAY_DEADLINE_S = 50; // packages/core/src/config.ts default

if (!process.env.ANTHROPIC_API_KEY) {
  console.error("ANTHROPIC_API_KEY isn't set in this session, so the real proof can't run yet.");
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
  const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...opts });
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

async function startRelay(port, keySha) {
  const child = spawn(process.execPath, ["scripts/dev-server.mjs"], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), LESSUSAGE_PHASE0_KEY_SHA256: keySha },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const log = [];
  child.stdout.on("data", (d) => log.push(d.toString()));
  child.stderr.on("data", (d) => log.push(d.toString()));
  for (let i = 0; i < 100; i++) {
    if (log.join("").includes("dev server on")) return { child, log };
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`relay didn't start:\n${log.join("")}`);
}

function clientEnv(port, extra = {}) {
  return {
    PATH: `${join(HOME, ".local/bin")}:/usr/local/bin:/usr/bin:/bin`,
    HOME,
    XDG_CONFIG_HOME: join(HOME, ".config"),
    XDG_STATE_HOME: join(HOME, ".state"),
    LANG: "C.UTF-8",
    ...extra,
  };
}

function bulkRead(port, file, question) {
  const t0 = performance.now();
  const r = sh("bash", ["--noprofile", "--norc", "-c", 'bulk-read --json -q "$1" -p "$2"', "_", question, file], { cwd: ROOT, env: clientEnv(port) });
  const seconds = (performance.now() - t0) / 1000;
  let json = null;
  try {
    json = JSON.parse(r.stdout);
  } catch {}
  return { seconds, exit: r.code, json, stderr: r.stderr.trim() };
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
  const toolUses = [];
  const toolResults = [];
  for (const e of events) {
    for (const block of e.message?.content ?? []) {
      if (block.type === "tool_use") toolUses.push({ id: block.id, name: block.name, input: block.input });
      if (block.type === "tool_result") {
        const text = typeof block.content === "string" ? block.content : (block.content ?? []).map((c) => c.text ?? "").join("");
        toolResults.push({ id: block.tool_use_id, is_error: Boolean(block.is_error), text });
      }
    }
  }
  const result = events.find((e) => e.type === "result") ?? null;
  return { toolUses, toolResults, result };
}

function runSession(port, prompt, { disabled }) {
  const args = [
    "-p",
    prompt,
    "--model",
    SESSION_MODEL,
    "--output-format",
    "stream-json",
    "--verbose",
    "--max-budget-usd",
    SESSION_BUDGET_USD,
    "--allowedTools",
    "Read",
    "Grep",
    "Glob",
    "Bash(bulk-read:*)",
  ];
  const env = clientEnv(port, {
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
    ...(disabled ? { LESSUSAGE_DISABLE: "1" } : {}),
  });
  const t0 = performance.now();
  const r = sh("claude", args, { cwd: WORK, env, timeout: 600_000 });
  const parsed = parseStream(r.stdout);
  return { seconds: (performance.now() - t0) / 1000, exit: r.code, stderrTail: r.stderr.slice(-2000), ...parsed };
}

function fmt(n) {
  return n.toLocaleString("en-US");
}

async function main() {
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(HOME, { recursive: true });
  mkdirSync(WORK, { recursive: true });

  const key = mintKey();
  const port = await freePort();
  const relay = await startRelay(port, createHash("sha256").update(key).digest("hex"));
  const results = { date: new Date().toISOString(), session_model: SESSION_MODEL, port, files: [], sessions: {}, manual: null, codeWrite: null };

  try {
    // Install exactly as a customer would, into an isolated home.
    const inst = sh("bash", ["client/install.sh"], { cwd: ROOT, env: { ...clientEnv(port), LESSUSAGE_SKIP_CLAUDE: SKIP_SESSIONS ? "1" : "0" }, input: "" });
    if (inst.code !== 0) throw new Error(`install failed:\n${inst.stdout}\n${inst.stderr}`);
    const setup = sh("bash", ["--noprofile", "--norc", "-c", `lessusage setup --endpoint http://127.0.0.1:${port}`], { env: clientEnv(port), input: `${key}\n` });
    if (setup.code !== 0) throw new Error(`setup failed: ${setup.stderr}`);
    const doctor = sh("bash", ["--noprofile", "--norc", "-c", "lessusage doctor"], { env: clientEnv(port) });
    results.doctor = doctor.stdout;

    // B. By hand, in a plain terminal.
    const manualFile = FILES[1];
    const manual = sh("bash", ["--noprofile", "--norc", "-c", 'cd "$1" && bulk-read --question "$2" --paths "$3"', "_", ROOT, manualFile.question, manualFile.path], { env: clientEnv(port) });
    results.manual = { command: `bulk-read --question "${manualFile.question}" --paths ${manualFile.path}`, exit: manual.code, stdout: manual.stdout, stderr: manual.stderr.trim() };

    // C + D. Tokens saved and latency, per file size.
    for (const f of FILES) {
      const abs = join(ROOT, f.path);
      const content = readFileSync(abs, "utf8");
      const lines = content.split("\n").length - (content.endsWith("\n") ? 1 : 0);
      const fullReadTokens = await countTokens(numbered(content));
      const r = bulkRead(port, f.path, f.question);
      const answer = r.json?.answer ?? "";
      const answerTokens = answer ? await countTokens(answer) : null;
      results.files.push({
        tier: f.tier,
        path: f.path,
        lines,
        bytes: statSync(abs).size,
        question: f.question,
        exit: r.exit,
        seconds: Number(r.seconds.toFixed(2)),
        full_read_tokens: fullReadTokens,
        answer_tokens: answerTokens,
        tokens_saved: answerTokens === null ? null : fullReadTokens - answerTokens,
        reduction_pct: answerTokens === null ? null : Number((100 * (1 - answerTokens / fullReadTokens)).toFixed(1)),
        cost_cents: r.json?.usage?.cost_cents ?? null,
        model: r.json?.model ?? null,
        answer,
        notice: r.exit === 0 ? null : r.stderr,
      });
      process.stdout.write(`  ${f.tier.padEnd(3)} ${String(lines).padStart(6)} lines  exit ${r.exit}  ${r.seconds.toFixed(1)} s\n`);
    }

    // D. One code-write, following a real reference file.
    const ref = "node_modules/@anthropic-ai/sdk/src/resources/models.ts";
    const target = join(OUT, "generated/teams.ts");
    const t0 = performance.now();
    const cw = sh(
      "bash",
      ["--noprofile", "--norc", "-c", 'cd "$1" && code-write --spec "$2" --reference "$3" --target "$4"', "_", ROOT,
        "A Teams resource in the same style: retrieve(teamID) calling GET /v1/teams/{team_id}, and list(params) returning a paginated Page of Team via GET /v1/teams with after_id, before_id and limit. Define Team (id, name, created_at, type: 'team') and the params types.",
        ref, target],
      { env: clientEnv(port) },
    );
    results.codeWrite = { seconds: Number(((performance.now() - t0) / 1000).toFixed(2)), exit: cw.code, stdout: cw.stdout.trim(), stderr: cw.stderr.trim(), written: existsSync(target) ? readFileSync(target, "utf8") : null };

    // A. Real Claude Code sessions: with the plugin, and the same task without it.
    if (!SKIP_SESSIONS) {
      const sessionFile = FILES[1];
      mkdirSync(join(WORK, "src"), { recursive: true });
      cpSync(join(ROOT, sessionFile.path), join(WORK, "src/client.ts"));
      const prompt = `In src/client.ts: ${sessionFile.question} Answer in a few short bullets.`;
      results.sessions.with_plugin = runSession(port, prompt, { disabled: false });
      results.sessions.without_plugin = runSession(port, prompt, { disabled: true });
    }
  } finally {
    relay.child.kill();
    results.relay_access_log = relay.log.join("").split("\n").filter((l) => l.startsWith("POST") || l.startsWith("GET"));
    results.relay_log_lines = relay.log.join("").split("\n").filter((l) => l.startsWith("{"));
    writeFileSync(join(OUT, "results.json"), JSON.stringify(results, null, 2));
  }
  process.stdout.write(`\nRaw results: ${join(OUT, "results.json")}\n`);
  return results;
}

const r = await main();
const ok = r.files.filter((f) => f.exit === 0);
process.stdout.write(`\n${ok.length}/${r.files.length} bulk-reads answered. Max latency ${Math.max(...r.files.map((f) => f.seconds)).toFixed(1)} s vs. Netlify ${NETLIFY_SYNC_LIMIT_S} s (package constant ${NETLIFY_PKG_CONSTANT_S} s, relay deadline ${RELAY_DEADLINE_S} s).\n`);
for (const f of r.files) {
  process.stdout.write(`  ${f.tier}: ${fmt(f.lines)} lines, ${f.full_read_tokens ? fmt(f.full_read_tokens) : "?"} tokens whole → ${f.answer_tokens ?? "–"} tokens answer (${f.reduction_pct ?? "–"}% less), ${f.seconds} s\n`);
}
