/**
 * Adding Less Usage to other apps' settings: only our own entry changes, it's
 * safe to repeat, it can be undone, and files we can't safely edit are left alone.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { connectApps, detectApps, disconnectApps, hookCommand, programDir, type Runtime } from "../../client/node/src/apps";

let home: string;
let env: Record<string, string>;
const rt: Runtime = { command: "/usr/local/bin/node", env: {}, script: "/home/u/.local/share/lessusage/lessusage-agent.js" };
const electron: Runtime = { command: "C:\\Program Files\\Microsoft VS Code\\Code.exe", env: { ELECTRON_RUN_AS_NODE: "1" }, script: "C:\\Users\\u\\AppData\\Local\\Less Usage\\lessusage-agent.js" };

const read = (rel: string) => fs.readFileSync(path.join(home, rel), "utf8");
const json = (rel: string) => JSON.parse(read(rel));
const write = (rel: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(home, rel)), { recursive: true });
  fs.writeFileSync(path.join(home, rel), text);
};

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "lu-apps-"));
  env = { HOME: home };
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

function seedAll() {
  write(".claude.json", JSON.stringify({ numStartups: 7, mcpServers: { github: { command: "gh-mcp" } } }));
  write(".claude/settings.json", JSON.stringify({ model: "opus", hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "my-guard" }] }] } }));
  write(".codex/config.toml", 'model = "gpt-6.2-sol"\n\n[mcp_servers.docs]\ncommand = "docs-mcp"\n');
  write(".gemini/settings.json", JSON.stringify({ theme: "dark" }));
  write(".cursor/mcp.json", JSON.stringify({ mcpServers: {} }));
  fs.mkdirSync(path.join(home, ".codeium/windsurf"), { recursive: true });
}

describe("connecting other apps", () => {
  it("finds only the apps that are on this computer", () => {
    expect(detectApps(env)).toEqual([]);
    write(".codex/config.toml", "");
    write(".gemini/settings.json", "{}");
    expect(detectApps(env)).toEqual(["codex", "gemini_cli"]);
    expect(connectApps(rt, ["claude_code"], env)[0]!.status).toBe("not_found");
    expect(fs.existsSync(path.join(home, ".claude.json"))).toBe(false);
  });

  it("adds the server and read hooks, keeping everything else", () => {
    seedAll();
    const results = connectApps(rt, detectApps(env), env);
    expect(results.map((r) => [r.id, r.status])).toEqual([
      ["claude_code", "connected"],
      ["codex", "connected"],
      ["gemini_cli", "connected"],
      ["cursor", "connected"],
      ["windsurf", "connected"],
    ]);

    const cj = json(".claude.json");
    expect(cj.numStartups).toBe(7);
    expect(cj.mcpServers.github).toEqual({ command: "gh-mcp" });
    expect(cj.mcpServers["less-usage"]).toEqual({ command: rt.command, args: [rt.script, "mcp", "--app", "claude_code"], type: "stdio" });

    const cs = json(".claude/settings.json");
    expect(cs.model).toBe("opus");
    expect(cs.hooks.PreToolUse).toEqual([
      { matcher: "Bash", hooks: [{ type: "command", command: "my-guard" }] },
      { matcher: "Read", hooks: [{ type: "command", command: `"${rt.command}" "${rt.script}" hook claude`, timeout: 10 }] },
    ]);

    const toml = read(".codex/config.toml");
    expect(toml).toContain('model = "gpt-6.2-sol"');
    expect(toml).toContain("[mcp_servers.docs]");
    expect(toml).toContain(`[mcp_servers.less-usage]\ncommand = "${rt.command}"\nargs = ["${rt.script}", "mcp", "--app", "codex"]`);

    expect(json(".gemini/settings.json")).toEqual({
      theme: "dark",
      mcpServers: { "less-usage": { command: rt.command, args: [rt.script, "mcp", "--app", "gemini_cli"], timeout: 90000 } },
      hooks: { BeforeTool: [{ matcher: "read_file", hooks: [{ name: "less-usage", type: "command", command: `"${rt.command}" "${rt.script}" hook gemini`, timeout: 10000 }] }] },
    });
    expect(json(".cursor/mcp.json").mcpServers["less-usage"].args).toEqual([rt.script, "mcp", "--app", "cursor"]);
    // Grok Build gets the tools only: its read hook can't tell the agent why a read was stopped.
    expect(fs.existsSync(path.join(home, ".cursor/hooks.json"))).toBe(false);
    expect(json(".codeium/windsurf/mcp_config.json").mcpServers["less-usage"].args).toEqual([rt.script, "mcp", "--app", "windsurf"]);

    // The files as they were are kept once.
    expect(JSON.parse(read(".claude.json.lessusage-backup"))).toEqual({ numStartups: 7, mcpServers: { github: { command: "gh-mcp" } } });
  });

  it("running it again changes nothing; a new program path replaces the old entry", () => {
    seedAll();
    connectApps(rt, detectApps(env), env);
    const files = [".claude.json", ".claude/settings.json", ".codex/config.toml", ".gemini/settings.json", ".cursor/mcp.json"];
    const before = files.map(read);
    connectApps(rt, detectApps(env), env);
    expect(files.map(read)).toEqual(before);

    const moved = { ...rt, script: "/elsewhere/lessusage-agent.js" };
    connectApps(moved, detectApps(env), env);
    expect(json(".claude/settings.json").hooks.PreToolUse.filter((g: any) => g.matcher === "Read")).toHaveLength(1);
    expect(read(".codex/config.toml").match(/\[mcp_servers\.less-usage\]/g)).toHaveLength(1);
    expect(read(".codex/config.toml")).toContain("/elsewhere/lessusage-agent.js");
    expect(json(".gemini/settings.json").hooks.BeforeTool).toHaveLength(1);
  });

  it("takes out a Grok Build read hook an earlier version added, keeping the customer's own", () => {
    write(".cursor/mcp.json", "{}");
    write(".cursor/hooks.json", JSON.stringify({ version: 1, hooks: { beforeReadFile: [{ command: "mine.sh" }, { command: `"node" "/x/lessusage-agent.js" hook cursor` }] } }));
    connectApps(rt, ["cursor"], env);
    expect(json(".cursor/hooks.json")).toEqual({ version: 1, hooks: { beforeReadFile: [{ command: "mine.sh" }] } });
  });

  it("finds Devin Desktop's settings in its Windows folder too", () => {
    const appdata = path.join(home, "AppData", "Roaming");
    fs.mkdirSync(path.join(appdata, "devin"), { recursive: true });
    const r = connectApps(rt, ["windsurf"], { ...env, APPDATA: appdata });
    expect(r[0]!.status).toBe("connected");
    expect(JSON.parse(fs.readFileSync(path.join(appdata, "devin/mcp_config.json"), "utf8")).mcpServers["less-usage"].command).toBe(rt.command);
  });

  it("turning it off takes out only Less Usage", () => {
    seedAll();
    connectApps(rt, detectApps(env), env);
    const results = disconnectApps(undefined, env);
    expect(results.filter((r) => r.status === "removed").map((r) => r.id)).toEqual(["claude_code", "codex", "gemini_cli", "cursor", "windsurf"]);
    expect(json(".claude.json")).toEqual({ numStartups: 7, mcpServers: { github: { command: "gh-mcp" } } });
    expect(json(".claude/settings.json")).toEqual({ model: "opus", hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "my-guard" }] }] } });
    expect(read(".codex/config.toml")).toBe('model = "gpt-6.2-sol"\n\n[mcp_servers.docs]\ncommand = "docs-mcp"\n');
    expect(json(".gemini/settings.json")).toEqual({ theme: "dark", mcpServers: {} });
  });

  it("leaves alone settings it can't safely change", () => {
    write(".gemini/settings.json", '{\n  // my notes\n  "theme": "dark"\n}\n');
    write(".codex/config.toml", '[mcp_servers.less-usage]\ncommand = "mine"\n');
    const r = connectApps(rt, ["gemini_cli", "codex"], env);
    expect(r.map((x) => x.status)).toEqual(["failed", "failed"]);
    expect(r[0]!.message).toMatch(/can't safely change/);
    expect(r[1]!.message).toMatch(/added by hand/);
    expect(read(".gemini/settings.json")).toContain("// my notes");
    expect(read(".codex/config.toml")).toBe('[mcp_servers.less-usage]\ncommand = "mine"\n');
  });

  it("uses the editor's own runtime when there is no Node, quoting Windows paths", () => {
    write(".codex/config.toml", "");
    write(".claude/settings.json", "{}");
    connectApps(electron, ["codex", "claude_code"], env);
    expect(read(".codex/config.toml")).toContain('command = "C:\\\\Program Files\\\\Microsoft VS Code\\\\Code.exe"');
    expect(read(".codex/config.toml")).toContain('env = { ELECTRON_RUN_AS_NODE = "1" }');
    expect(hookCommand(electron, "claude")).toBe('ELECTRON_RUN_AS_NODE=1 "C:\\\\Program Files\\\\Microsoft VS Code\\\\Code.exe" "C:\\\\Users\\\\u\\\\AppData\\\\Local\\\\Less Usage\\\\lessusage-agent.js" hook claude');
    expect(hookCommand({ command: '/a "b"/node', env: {}, script: "/x/$HOME/lessusage-agent.js" }, "claude")).toBe('"/a \\"b\\"/node" "/x/\\$HOME/lessusage-agent.js" hook claude');
  });

  it("keeps the program in the usual per-user folder for each system", () => {
    expect(programDir({ HOME: "/Users/u" }, "darwin")).toBe("/Users/u/Library/Application Support/Less Usage");
    expect(programDir({ HOME: "/home/u" }, "linux")).toBe("/home/u/.local/share/lessusage");
    expect(programDir({ HOME: "C:\\Users\\u", LOCALAPPDATA: "C:\\Users\\u\\AppData\\Local" }, "win32")).toMatch(/AppData.Local.Less Usage$/);
  });
});
