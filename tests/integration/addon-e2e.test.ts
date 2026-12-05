/**
 * The real Claude desktop add-on, bundled as it ships, talking over MCP to a
 * local Less Usage (connect routes + relay + Postgres, mock model):
 *  - on first start it asks to connect; one Allow saves its key (owner-only file);
 *  - ask_about_files sends the files and returns only the answer;
 *  - it never reads outside the allowed folder or secret files;
 *  - nothing from the files reaches the relay's log or the add-on's stderr.
 */
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { build } from "esbuild";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  SESSION_COOKIE,
  createAccounts,
  createConnectRoutes,
  createDelegateHandler,
  createLogger,
  createSession,
  dbAuthenticator,
  loadAccountConfig,
  loadRelayConfig,
} from "../../packages/core/src/index";
import { MockAdapter } from "../../packages/providers/src/index";
import { canary, variants } from "../helpers/canary";
import { freshDb, type TestDb } from "../helpers/db";
import { TEST_PEPPER, createAccount } from "../helpers/fixtures";

const ROOT = path.resolve(__dirname, "../..");
let t: TestDb;
let tmp: string;
let home: string;
let project: string;
let server: http.Server;
let site: string;
let client: Client;
let stderr = "";
const logLines: string[] = [];
const SECRET_IN_FILE = canary("ADDONFILE");
const SECRET_IN_ENV = canary("ADDONENV");
const SECRET_IN_QUESTION = canary("ADDONQ");
const provider = new MockAdapter(() => "- `total` is computed in src/cart.ts:2 by adding item prices.");

function toRequest(req: http.IncomingMessage, body: Buffer): Request {
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
  return new Request(`${site}${req.url}`, { method: req.method, headers, body: req.method === "GET" ? undefined : body });
}

async function waitFor<T>(fn: () => Promise<T | undefined> | T | undefined, ms = 20_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v !== undefined) return v;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 100));
  }
}

const text = (r: any) => (r.content as Array<{ text: string }>).map((c) => c.text).join("\n");

beforeAll(async () => {
  t = await freshDb();
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lu-addon-e2e-")));
  home = path.join(tmp, "home");
  project = path.join(home, "shop");
  fs.mkdirSync(path.join(project, "src"), { recursive: true });
  fs.writeFileSync(path.join(project, "src/cart.ts"), `export const note = "${SECRET_IN_FILE}";\nexport const total = (xs: number[]) => xs.reduce((a, b) => a + b, 0);\n`);
  fs.writeFileSync(path.join(project, ".env"), `TOKEN=${SECRET_IN_ENV}\n`);
  fs.writeFileSync(path.join(home, "diary.txt"), "outside the allowed folder\n");
  // Claude Code is on this computer too (its settings folder exists), so the add-on offers it.
  fs.mkdirSync(path.join(home, ".claude"), { recursive: true });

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
    const r = toRequest(req, Buffer.concat(chunks));
    const p = new URL(r.url).pathname;
    const out =
      p === "/api/connect/start" ? await connectRoutes().start(r, { ip: "127.0.0.1" })
      : p === "/api/connect/poll" ? await connectRoutes().poll(r)
      : p === "/v1/delegate" ? await handle(r, { requestId: `e2e-${logLines.length}` })
      : new Response("not found", { status: 404 });
    res.writeHead(out.status, Object.fromEntries(out.headers));
    res.end(Buffer.from(await out.arrayBuffer()));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  site = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  // The verification link must point at this site, so build the routes once the port is known.
  let real: ReturnType<typeof createConnectRoutes> | null = null;
  const connectRoutes = () => (real ??= createConnectRoutes({ db: t.db, siteUrl: site, pepper: TEST_PEPPER, keyEnv: "test" }));

  const bundle = path.join(tmp, "addon/server/index.js");
  await build({
    entryPoints: [path.join(ROOT, "client/claude-desktop/server.ts")],
    outfile: bundle,
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node18",
    define: { __LU_SITE__: JSON.stringify(site), __LU_VERSION__: '"0.0.0-test"' },
    logLevel: "silent",
  });
  // @ts-expect-error plain ES module without types
  const { buildProgram } = await import("../../scripts/build-extension.mjs");
  await buildProgram(path.join(tmp, "addon/server/lessusage-agent.js"), { site, version: "0.0.0-test" });

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [bundle, project],
    env: { PATH: process.env.PATH ?? "", HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: path.join(home, ".config"), LESSUSAGE_NO_BROWSER: "1" },
    stderr: "pipe",
  });
  transport.stderr?.on("data", (d) => (stderr += String(d)));
  client = new Client({ name: "e2e", version: "1.0.0" });
  await client.connect(transport);
}, 60_000);

afterAll(async () => {
  await client?.close();
  await new Promise((r) => server?.close(r));
  await t?.drop();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

describe("Claude desktop add-on, end to end", () => {
  it("offers its tools", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((x) => x.name).sort()).toEqual(["ask_about_files", "less_usage_other_apps", "less_usage_status", "list_files", "read_lines", "write_file"]);
  });

  it("asks to connect on first start; one Allow saves a key only this user can read", async () => {
    // The add-on asked for a code by itself, right after starting.
    const row = await waitFor(async () => (await t.db.query<{ user_code: string; offered: string[] }>("SELECT user_code, offered FROM connect_codes ORDER BY created_at DESC LIMIT 1")).rows[0]);
    const code = row.user_code;
    expect(row.offered).toEqual(["claude_code"]);
    const a = await createAccount(t.db, { plan: "active", balanceMicros: 5_000_000 });
    const cookie = `${SESSION_COOKIE}=${await createSession(t.db, a.userId, { mfa: false })}`;
    const routes = createConnectRoutes({ db: t.db, siteUrl: site, pepper: TEST_PEPPER, keyEnv: "test" });
    const res = await routes.decide(
      new Request(`${site}/api/connect/decide`, {
        method: "POST",
        headers: { cookie, origin: site, "x-requested-with": "lessusage", "content-type": "application/json" },
        body: JSON.stringify({ code, allow: true, also: ["claude_code"] }),
      }),
    );
    expect(res.status).toBe(200);

    const file = path.join(home, ".config/lessusage/config");
    const saved = await waitFor(() => (fs.existsSync(file) && fs.readFileSync(file, "utf8").includes("api_key=") ? fs.readFileSync(file, "utf8") : undefined));
    expect(saved).toMatch(/^api_key=lu_test_[A-Za-z0-9]{40}$/m);
    expect(saved).toContain(`endpoint=${site}`);
    if (process.platform !== "win32") expect(fs.statSync(file).mode & 0o777).toBe(0o600);

    const status = await client.callTool({ name: "less_usage_status", arguments: {} });
    expect(text(status)).toMatch(/connected on this computer.*~\/shop/);

    // Claude Code was ticked: it now has the Less Usage program and its read hook.
    const program = path.join(home, ".local/share/lessusage/lessusage-agent.js");
    const claude = await waitFor(() => (fs.existsSync(path.join(home, ".claude.json")) ? JSON.parse(fs.readFileSync(path.join(home, ".claude.json"), "utf8")) : undefined));
    expect(claude.mcpServers["less-usage"].args).toEqual([program, "mcp", "--app", "claude_code"]);
    expect(fs.readFileSync(program, "utf8")).toContain(site);
    const settings = JSON.parse(fs.readFileSync(path.join(home, ".claude/settings.json"), "utf8"));
    expect(settings.hooks.PreToolUse[0].hooks[0].command).toContain("hook claude");
    expect(text(await client.callTool({ name: "less_usage_other_apps", arguments: {} }))).toMatch(/^Less Usage is on in Claude Code\./);
  });

  it("lists and reads locally, for free", async () => {
    const list = text(await client.callTool({ name: "list_files", arguments: { folder: "~/shop" } }));
    expect(list).toContain("src/cart.ts  (2 lines)");
    expect(list).not.toContain(".env");
    const lines = text(await client.callTool({ name: "read_lines", arguments: { path: "~/shop/src/cart.ts", start_line: 2 } }));
    expect(lines).toContain("2| export const total");
  });

  it("answers a question about files with only the answer and what it cost", async () => {
    const before = provider.calls.length;
    const r = await client.callTool({ name: "ask_about_files", arguments: { question: `Where is the total worked out? ${SECRET_IN_QUESTION}`, paths: ["~/shop/src"] } });
    expect(r.isError, text(r)).toBeFalsy();
    const out = text(r);
    expect(out).toContain("src/cart.ts:2");
    expect(out).toMatch(/Less Usage read 1 file \(2 lines\) for you\. About [\d,]+ tokens stayed out of this chat \(estimated\)\. Cost: \$/);
    expect(out).not.toContain(SECRET_IN_FILE);
    expect(provider.calls.length).toBeGreaterThan(before);
  });

  it("refuses secrets and anything outside the allowed folder", async () => {
    const env = await client.callTool({ name: "ask_about_files", arguments: { question: "What is in here?", paths: ["~/shop/.env"] } });
    expect(env.isError).toBe(true);
    expect(text(env)).toMatch(/passwords or keys/);
    const out = await client.callTool({ name: "read_lines", arguments: { path: "~/diary.txt" } });
    expect(out.isError).toBe(true);
    expect(text(out)).toMatch(/outside the folders/);
  });

  it("turns Less Usage off in the other apps when asked", async () => {
    const r = await client.callTool({ name: "less_usage_other_apps", arguments: { turn_off: true } });
    expect(text(r)).toBe("Less Usage is now off in Claude Code.");
    expect(JSON.parse(fs.readFileSync(path.join(home, ".claude.json"), "utf8")).mcpServers).toEqual({});
    expect(JSON.parse(fs.readFileSync(path.join(home, ".claude/settings.json"), "utf8")).hooks).toBeUndefined();
  });

  it("keeps file contents out of every log: the relay's and the add-on's", () => {
    expect(logLines.length).toBeGreaterThan(0);
    const all = `${logLines.join("\n")}\n${stderr}`;
    for (const secret of [SECRET_IN_FILE, SECRET_IN_ENV, SECRET_IN_QUESTION]) for (const v of variants(secret)) expect(all).not.toContain(v);
    expect(stderr).toBe("");
  });
});
