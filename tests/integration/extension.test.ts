/**
 * The editor extension, against a stand-in for the VS Code API and a local
 * Less Usage (connect routes + Postgres): install → "Connect" → Allow in the
 * browser → Less Usage is on for VS Code and for the other apps found, with
 * nothing typed or copied.
 */
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SESSION_COOKIE, createConnectRoutes, createSession } from "../../packages/core/src/index";
import { freshDb, type TestDb } from "../helpers/db";
import { fake, workspace, Uri } from "../helpers/fake-vscode";
import { TEST_PEPPER, createAccount } from "../helpers/fixtures";

let t: TestDb;
let tmp: string;
let home: string;
let site: string;
let server: http.Server;
let routes: ReturnType<typeof createConnectRoutes>;
const saved = { ...process.env };

async function waitFor<T>(fn: () => T | undefined, ms = 20_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v !== undefined) return v;
    if (Date.now() > end) throw new Error(`timed out; messages: ${JSON.stringify(fake.messages)}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

function context(extensionPath: string) {
  const state = new Map<string, unknown>();
  return {
    extensionPath,
    subscriptions: [] as Array<{ dispose(): void }>,
    globalState: { get: (k: string) => state.get(k), update: async (k: string, v: unknown) => void state.set(k, v) },
  };
}

beforeAll(async () => {
  t = await freshDb();
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lu-ext-")));
  home = path.join(tmp, "home");
  fs.mkdirSync(path.join(home, ".claude"), { recursive: true });
  fs.mkdirSync(path.join(home, ".codex"), { recursive: true });
  fs.mkdirSync(path.join(home, "shop"), { recursive: true });

  server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
    const r = new Request(`${site}${req.url}`, { method: req.method, headers, body: Buffer.concat(chunks) });
    const out = req.url === "/api/connect/start" ? await routes.start(r, { ip: "127.0.0.1" }) : req.url === "/api/connect/poll" ? await routes.poll(r) : new Response("{}", { status: 404 });
    res.writeHead(out.status, Object.fromEntries(out.headers));
    res.end(Buffer.from(await out.arrayBuffer()));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  site = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  routes = createConnectRoutes({ db: t.db, siteUrl: site, pepper: TEST_PEPPER, keyEnv: "test" });

  Object.assign(process.env, { HOME: home, XDG_CONFIG_HOME: path.join(home, ".config"), XDG_DATA_HOME: path.join(home, ".local/share"), LESSUSAGE_ENDPOINT: site });
  delete process.env.CLAUDE_CONFIG_DIR;
  delete process.env.CODEX_HOME;
}, 60_000);

afterAll(async () => {
  process.env = saved;
  await new Promise((r) => server?.close(r));
  await t?.drop();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

describe("editor extension", () => {
  it("Connect → Allow: on for VS Code, Claude Code and Codex, nothing typed", async () => {
    const extDir = path.join(tmp, "ext");
    fs.mkdirSync(path.join(extDir, "dist"), { recursive: true });
    fs.writeFileSync(path.join(extDir, "dist/lessusage-agent.js"), "// the Less Usage program\n");
    workspace.workspaceFolders = [{ uri: Uri.file(path.join(home, "shop")) }];

    // The customer: clicks Connect, then Allow on the page the browser opened.
    const customer = await createAccount(t.db, { plan: "active" });
    const cookie = `${SESSION_COOKIE}=${await createSession(t.db, customer.userId, { mfa: false })}`;
    fake.reset();
    fake.answer = (_text, buttons) => (buttons.includes("Connect") ? "Connect" : undefined);
    fake.onOpen = (url) => {
      const code = new URL(url).searchParams.get("code");
      void routes.decide(
        new Request(`${site}/api/connect/decide`, {
          method: "POST",
          headers: { cookie, origin: site, "x-requested-with": "lessusage", "content-type": "application/json" },
          body: JSON.stringify({ code, allow: true }),
        }),
      );
    };

    const { activate } = await import("../../client/vscode/src/extension");
    const ctx = context(extDir);
    activate(ctx as any);

    expect(fake.messages[0]!.text).toBe("Less Usage keeps big files out of your AI chats, so you use less of your plan. Connect it to VS Code, Claude Code and Codex?");
    const done = await waitFor(() => fake.messages.find((m) => m.text.startsWith("Less Usage is on for")));
    expect(done.text).toBe("Less Usage is on for VS Code, Claude Code and Codex. Start a new chat or session in Claude Code and Codex to begin saving.");
    expect(fake.opened[0]).toMatch(new RegExp(`^${site}/app/connect\\.html\\?code=[A-Z2-9]{4}-[A-Z2-9]{4}$`));
    expect(fake.status.text).toBe("$(check) Less Usage");

    // The key is saved once for the computer, readable by this user only.
    const cfg = fs.readFileSync(path.join(home, ".config/lessusage/config"), "utf8");
    expect(cfg).toMatch(/^api_key=lu_test_[A-Za-z0-9]{40}$/m);
    expect(fs.statSync(path.join(home, ".config/lessusage/config")).mode & 0o777).toBe(0o600);
    const { rows } = await t.db.query<{ name: string }>("SELECT name FROM api_keys WHERE user_id = $1 AND name LIKE 'VS Code%'", [customer.userId]);
    expect(rows).toHaveLength(1);

    // The program is kept in a fixed folder, and each app points at it.
    const program = path.join(home, ".local/share/lessusage/lessusage-agent.js");
    expect(fs.readFileSync(program, "utf8")).toBe("// the Less Usage program\n");
    const claude = JSON.parse(fs.readFileSync(path.join(home, ".claude.json"), "utf8"));
    expect(claude.mcpServers["less-usage"].args).toEqual([program, "mcp", "--app", "claude_code"]);
    expect(JSON.parse(fs.readFileSync(path.join(home, ".claude/settings.json"), "utf8")).hooks.PreToolUse[0].matcher).toBe("Read");
    expect(fs.readFileSync(path.join(home, ".codex/config.toml"), "utf8")).toContain("[mcp_servers.less-usage]");

    // VS Code gets the server through its own API, for the open project.
    const defs = await fake.providers.get("lessUsage").provideMcpServerDefinitions();
    expect(defs).toHaveLength(1);
    expect(defs[0].args).toEqual([program, "mcp", "--app", "vscode", path.join(home, "shop")]);
    expect(defs[0].env).toEqual({ ELECTRON_RUN_AS_NODE: "1" });

    // Turning it off in the other apps takes it out again.
    await fake.commands.get("lessUsage.turnOffOtherApps")!();
    expect(JSON.parse(fs.readFileSync(path.join(home, ".claude.json"), "utf8")).mcpServers).toEqual({});
    expect(fs.readFileSync(path.join(home, ".codex/config.toml"), "utf8")).not.toContain("less-usage");
    expect(fake.messages.at(-1)!.text).toBe("Less Usage is off in Claude Code and Codex.");
  });

  it("already connected on this computer (say, by the Claude desktop add-on): one click turns it on", async () => {
    fake.reset();
    fake.answer = (_text, buttons) => (buttons.includes("Turn on") ? "Turn on" : undefined);
    const { activate } = await import("../../client/vscode/src/extension");
    activate(context(path.join(tmp, "ext")) as any);
    const done = await waitFor(() => fake.messages.find((m) => m.text.startsWith("Less Usage is on for")));
    expect(fake.messages[0]!.text).toBe("Less Usage is connected on this computer. Turn it on for VS Code, Claude Code and Codex?");
    expect(done.text).toContain("Claude Code and Codex");
    expect(fake.opened).toEqual([]);
  });
});
