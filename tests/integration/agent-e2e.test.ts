/**
 * The Less Usage program the editor extension registers with Claude Code,
 * Codex, Gemini CLI and the editors, bundled as it ships, against a local
 * Less Usage (relay + Postgres, mock model):
 *  - the read hook stops a whole read of a large file and names the tool;
 *  - the server reads the app's open projects (MCP roots) and nothing else;
 *  - when the tool can't help with a file, the hook lets that file through,
 *    so the agent never loops;
 *  - nothing from the files reaches the relay's log or the program's stderr.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ListRootsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAccounts, createApiKey, createDelegateHandler, createLogger, dbAuthenticator, loadAccountConfig, loadRelayConfig } from "../../packages/core/src/index";
import { MockAdapter } from "../../packages/providers/src/index";
import { canary, variants } from "../helpers/canary";
import { freshDb, type TestDb } from "../helpers/db";
import { TEST_PEPPER, createAccount } from "../helpers/fixtures";

let t: TestDb;
let tmp: string;
let home: string;
let project: string;
let elsewhere: string;
let program: string;
let server: http.Server;
let client: Client;
let childEnv: Record<string, string>;
let stderr = "";
const logLines: string[] = [];
const SECRET = canary("AGENTFILE");
const provider = new MockAdapter(() => "- `total` adds item prices — src/cart.ts:2");

const text = (r: any) => (r.content as Array<{ text: string }>).map((c) => c.text).join("\n");
const bigFile = (secret = "") => Array.from({ length: 600 }, (_, i) => `export const v${i} = ${i}; // ${i === 300 ? secret : ""}`).join("\n");

function hook(input: unknown, kind = "claude"): string {
  const r = spawnSync(process.execPath, [program, "hook", kind], { input: JSON.stringify(input), env: childEnv, encoding: "utf8" });
  expect(r.status).toBe(0);
  expect(r.stderr).toBe("");
  return r.stdout;
}

beforeAll(async () => {
  t = await freshDb();
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lu-agent-e2e-")));
  home = path.join(tmp, "home");
  project = path.join(home, "shop");
  elsewhere = path.join(home, "other");
  fs.mkdirSync(path.join(project, "src"), { recursive: true });
  fs.mkdirSync(elsewhere, { recursive: true });
  fs.writeFileSync(path.join(project, "src/cart.ts"), bigFile(SECRET));
  fs.writeFileSync(path.join(project, "src/tiny.ts"), "export const x = 1;\n");
  fs.mkdirSync(path.join(home, "third"), { recursive: true });
  fs.writeFileSync(path.join(home, "third/notes.ts"), bigFile());
  for (const name of ["copilot", "kiro", "antigravity"]) fs.writeFileSync(path.join(project, `src/${name}.ts`), bigFile());

  const handle = createDelegateHandler({
    provider,
    authenticate: dbAuthenticator(t.db, TEST_PEPPER),
    accounts: createAccounts(t.db, loadAccountConfig({})),
    logger: createLogger({ write: (l) => logLines.push(l) }),
    config: loadRelayConfig({}),
  });
  server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
    const r = new Request(`http://127.0.0.1${req.url}`, { method: req.method, headers, body: Buffer.concat(chunks) });
    const out = req.url === "/v1/delegate" ? await handle(r, { requestId: `agent-${logLines.length}` }) : new Response("{}", { status: 404 });
    res.writeHead(out.status, Object.fromEntries(out.headers));
    res.end(Buffer.from(await out.arrayBuffer()));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const site = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  // Already connected: the key the extension saved.
  const a = await createAccount(t.db, { plan: "active", balanceMicros: 5_000_000 });
  const key = await createApiKey(t.db, a.userId, { name: "VS Code (Mac)", env: "test", pepper: TEST_PEPPER });
  fs.mkdirSync(path.join(home, ".config/lessusage"), { recursive: true });
  fs.writeFileSync(path.join(home, ".config/lessusage/config"), `api_key=${key.key}\nendpoint=${site}\n`, { mode: 0o600 });

  // @ts-expect-error plain ES module without types
  const { buildProgram } = await import("../../scripts/build-extension.mjs");
  program = path.join(tmp, "lessusage-agent.js");
  await buildProgram(program, { site, version: "0.0.0-test" });

  childEnv = { PATH: process.env.PATH ?? "", HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: path.join(home, ".config"), LESSUSAGE_NO_BROWSER: "1" };
  // Started from a folder that isn't the project: only the app's roots make the project readable.
  const transport = new StdioClientTransport({ command: process.execPath, args: [program, "mcp", "--app", "claude_code"], env: childEnv, cwd: elsewhere, stderr: "pipe" });
  transport.stderr?.on("data", (d) => (stderr += String(d)));
  client = new Client({ name: "claude-code", version: "1.0.0" }, { capabilities: { roots: { listChanged: true } } });
  client.setRequestHandler(ListRootsRequestSchema, async () => ({ roots: [{ uri: `file://${project}`, name: "shop" }] }));
  await client.connect(transport);
}, 90_000);

afterAll(async () => {
  await client?.close();
  await new Promise((r) => server?.close(r));
  await t?.drop();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

describe("Less Usage program for coding apps, end to end", () => {
  it("offers only the tools that save tokens (the app reads and lists files itself)", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((x) => x.name).sort()).toEqual(["ask_about_files", "less_usage_status", "write_file"]);
  });

  it("the read hook stops a whole read of a large file and names the tool; small or partial reads pass", () => {
    const out = hook({ tool_name: "Read", tool_input: { file_path: "src/cart.ts" }, cwd: project });
    const d = JSON.parse(out);
    expect(d.hookSpecificOutput.permissionDecision).toBe("deny");
    expect(d.hookSpecificOutput.permissionDecisionReason).toContain("mcp__less-usage__ask_about_files");
    expect(hook({ tool_input: { file_path: "src/tiny.ts" }, cwd: project })).toBe("");
    expect(hook({ tool_input: { file_path: "src/cart.ts", offset: 10, limit: 50 }, cwd: project })).toBe("");
    expect(hook("not json")).toBe("");
  });

  it("the Gemini CLI read hook answers in Gemini's format", () => {
    const d = JSON.parse(hook({ hook_event_name: "BeforeTool", tool_name: "read_file", tool_input: { file_path: "src/cart.ts" }, cwd: project }, "gemini"));
    expect(d.decision).toBe("deny");
    expect(d.reason).toContain("Less Usage ask_about_files");
    expect(JSON.parse(hook({ tool_input: { file_path: "src/tiny.ts" }, cwd: project }, "gemini"))).toEqual({});
    expect(JSON.parse(hook({ tool_input: { file_path: "src/cart.ts", start_line: 10, end_line: 60 }, cwd: project }, "gemini"))).toEqual({});
  });

  it("the GitHub Copilot CLI hook denies once in Copilot's format, then lets the next read of that file through", () => {
    // toolArgs may arrive as a JSON string.
    const ask = { toolName: "view", toolArgs: JSON.stringify({ path: "src/copilot.ts" }), cwd: project };
    const d = JSON.parse(hook(ask, "copilot"));
    expect(d.permissionDecision).toBe("deny");
    expect(d.permissionDecisionReason).toContain("Less Usage ask_about_files");
    expect(d.permissionDecisionReason).toContain("read it again");
    expect(hook(ask, "copilot")).toBe(""); // the agent can still open a file it needs to change
    expect(hook({ toolName: "view", toolArgs: { path: "src/tiny.ts" }, cwd: project }, "copilot")).toBe("");
    expect(hook({ toolName: "bash", toolArgs: { command: "cat src/cart.ts" }, cwd: project }, "copilot")).toBe("");
    expect(hook("not json", "copilot")).toBe("");
  });

  it("the Kiro hook blocks with exit code 2 and the reason on stderr, as Kiro documents", () => {
    const run = (input: unknown) => spawnSync(process.execPath, [program, "hook", "kiro"], { input: JSON.stringify(input), env: childEnv, encoding: "utf8" });
    const ask = { hook_event_name: "PreToolUse", tool_name: "read_file", tool_input: { path: "src/kiro.ts" }, cwd: project };
    const blocked = run(ask);
    expect(blocked.status).toBe(2);
    expect(blocked.stderr).toContain("Less Usage ask_about_files");
    expect(blocked.stdout).toBe("");
    expect(run(ask).status).toBe(0);
    const small = run({ tool_name: "read_file", tool_input: { path: "src/tiny.ts" }, cwd: project });
    expect([small.status, small.stderr]).toEqual([0, ""]);
    expect(run("not json").status).toBe(0);
  });

  it("the Antigravity hook always answers with a decision", () => {
    const ask = (args: unknown, name = "read_file") => JSON.parse(hook({ hookEventName: "PreToolUse", toolCall: { id: "t1", name, args }, cwd: project }, "antigravity"));
    const d = ask({ Path: "src/antigravity.ts" });
    expect(d.decision).toBe("deny");
    expect(d.reason).toContain("read_file with StartLine and EndLine");
    expect(ask({ Path: "src/antigravity.ts", StartLine: 10, EndLine: 80 })).toEqual({ decision: "allow" });
    expect(ask({ Path: "src/tiny.ts" })).toEqual({ decision: "allow" });
    expect(ask({ CommandLine: "npm test" }, "run_command")).toEqual({ decision: "allow" });
    expect(JSON.parse(hook("not json", "antigravity"))).toEqual({ decision: "allow" });
  });

  it("answers about files in the app's project, using the folders the app reports", async () => {
    const r = await client.callTool({ name: "ask_about_files", arguments: { question: "Where is the total worked out?", paths: [path.join(project, "src/cart.ts")] } });
    expect(r.isError, text(r)).toBeFalsy();
    expect(text(r)).toContain("src/cart.ts:2");
    expect(text(r)).toMatch(/Less Usage read 1 file \(600 lines\) for you/);
  });

  it("when it can't help with a file, the hook lets that file through so the agent doesn't loop", async () => {
    const notes = path.join(home, "third/notes.ts");
    expect(JSON.parse(hook({ tool_input: { file_path: notes }, cwd: elsewhere })).hookSpecificOutput.permissionDecision).toBe("deny");
    const r = await client.callTool({ name: "ask_about_files", arguments: { question: "What is in it?", paths: [notes] } });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/outside the folders/);
    expect(hook({ tool_input: { file_path: notes }, cwd: elsewhere })).toBe("");
  });

  it("keeps file contents out of every log", () => {
    const all = `${logLines.join("\n")}\n${stderr}`;
    for (const v of variants(SECRET)) expect(all).not.toContain(v);
    expect(stderr).toBe("");
  });
});
