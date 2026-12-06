/**
 * Adds Less Usage to the coding apps on this computer, through each app's own
 * settings file, and takes it out again. Every change:
 *  - touches only Less Usage's own entry, keeping everything else as it was;
 *  - is safe to repeat (running it twice changes nothing);
 *  - keeps a one-time backup of the file as it was before Less Usage first
 *    changed it (`<file>.lessusage-backup`);
 *  - is written atomically, and skipped if the file can't be read safely.
 *
 * Where each app keeps its settings comes from its own documentation (see
 * docs/research/agents-and-providers.md and docs/research/agents.md).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SERVER_NAME } from "./names";

type Env = Record<string, string | undefined>;

/** How to start the Less Usage program: a Node runtime, and the program file. */
export interface Runtime {
  command: string;
  /** For an editor's built-in runtime (Electron), ELECTRON_RUN_AS_NODE=1. */
  env: Record<string, string>;
  script: string;
  /** Node installed on the computer (not an app's own runtime): safe for hooks that block when they can't start. */
  system?: boolean;
}

export type AppId = "claude_code" | "codex" | "gemini_cli" | "cursor" | "windsurf" | "copilot_cli" | "cline" | "kiro" | "antigravity";

export interface AppResult {
  id: AppId;
  label: string;
  status: "connected" | "removed" | "not_found" | "failed";
  message?: string;
}

export const APP_LABELS: Record<AppId, string> = {
  claude_code: "Claude Code",
  codex: "Codex",
  gemini_cli: "Gemini CLI",
  cursor: "Grok Build (Cursor)",
  windsurf: "Devin Desktop (Windsurf)",
  copilot_cli: "GitHub Copilot CLI",
  cline: "Cline",
  kiro: "Kiro",
  antigravity: "Antigravity",
};

/** Marks Less Usage's own hook entries, so they can be found and replaced. */
const MARK = "lessusage-agent";

const home = (env: Env) => env.HOME || env.USERPROFILE || os.homedir();

function paths(env: Env) {
  const h = home(env);
  const claudeDir = env.CLAUDE_CONFIG_DIR || path.join(h, ".claude");
  return {
    claudeJson: env.CLAUDE_CONFIG_DIR ? path.join(env.CLAUDE_CONFIG_DIR, ".claude.json") : path.join(h, ".claude.json"),
    claudeDir,
    claudeSettings: path.join(claudeDir, "settings.json"),
    codexDir: env.CODEX_HOME || path.join(h, ".codex"),
    geminiDir: path.join(h, ".gemini"),
    cursorDir: path.join(h, ".cursor"),
    // Devin Desktop documents ~/.config/devin (%APPDATA%\devin on Windows); older Windsurf installs use ~/.codeium/windsurf.
    windsurfFiles: [
      path.join(h, ".codeium", "windsurf", "mcp_config.json"),
      path.join(env.XDG_CONFIG_HOME || path.join(h, ".config"), "devin", "mcp_config.json"),
      ...(env.APPDATA ? [path.join(env.APPDATA, "devin", "mcp_config.json")] : []),
    ],
    copilotDir: env.COPILOT_HOME || path.join(h, ".copilot"),
    clineDir: env.CLINE_DIR || path.join(h, ".cline"),
    clineMcp:
      env.CLINE_MCP_SETTINGS_PATH ||
      path.join(env.CLINE_DATA_DIR || path.join(env.CLINE_DIR || path.join(h, ".cline"), "data"), "settings", "cline_mcp_settings.json"),
    kiroDir: path.join(h, ".kiro"),
    // Antigravity (app, editor and command line) shares ~/.gemini/config with nothing else.
    antigravityDir: path.join(h, ".gemini", "config"),
  };
}

// ---------------------------------------------------------------------------
// Safe file editing

class Unreadable extends Error {}

function readJson(file: string): Record<string, any> {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (err: any) {
    if (err?.code === "ENOENT") return {};
    throw new Unreadable(`couldn't open ${path.basename(file)}`);
  }
  if (!text.trim()) return {};
  try {
    const v = JSON.parse(text);
    if (v && typeof v === "object" && !Array.isArray(v)) return v;
  } catch {
    /* fall through */
  }
  // Comments or hand edits we can't round-trip: leave the file alone.
  throw new Unreadable(`${path.basename(file)} has content Less Usage can't safely change`);
}

function writeAtomic(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (fs.existsSync(file) && !fs.existsSync(`${file}.lessusage-backup`)) fs.copyFileSync(file, `${file}.lessusage-backup`);
  const mode = fs.existsSync(file) ? fs.statSync(file).mode & 0o777 : 0o600;
  const tmp = `${file}.lessusage-${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, { mode });
  fs.renameSync(tmp, file);
}

function editJson(file: string, change: (j: Record<string, any>) => boolean): void {
  const j = readJson(file);
  if (change(j)) writeAtomic(file, `${JSON.stringify(j, null, 2)}\n`);
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function setServer(j: Record<string, any>, key: string, entry: Record<string, unknown> | null): boolean {
  const servers = j[key] && typeof j[key] === "object" ? j[key] : {};
  if (entry === null) {
    if (!(SERVER_NAME in servers)) return false;
    delete servers[SERVER_NAME];
    j[key] = servers;
    return true;
  }
  if (same(servers[SERVER_NAME], entry)) return false;
  servers[SERVER_NAME] = entry;
  j[key] = servers;
  return true;
}

// ---------------------------------------------------------------------------
// Commands

const q = (s: string) => `"${s.replace(/(["\\$`])/g, "\\$1")}"`;

/** A shell command line for a hook. Claude Code runs hooks in a POSIX shell (Git Bash on Windows). */
export function hookCommand(rt: Runtime, kind: string): string {
  const envs = Object.entries(rt.env).map(([k, v]) => `${k}=${v} `).join("");
  return `${envs}${q(rt.command)} ${q(rt.script)} hook ${kind}`;
}

/** A hook command for apps that run it through the system shell (Kiro, Antigravity): plain POSIX quoting. */
function shellHook(rt: Runtime, kind: string): string {
  const sq = (x: string) => `'${x.replace(/'/g, "'\\''")}'`;
  return `${sq(rt.command)} ${sq(rt.script)} hook ${kind}`;
}

/**
 * Whether a read hook is safe to add for an app whose hook blocks the tool, or
 * whose behaviour on a failed hook isn't documented, if the program can't start.
 * Only with Node installed on the computer; and, for hooks run through a shell,
 * not on Windows, where the shell isn't documented.
 */
const hookSafe = (rt: Runtime, viaShell: boolean, platform: NodeJS.Platform) => rt.system === true && !(viaShell && platform === "win32");

function serverEntry(rt: Runtime, app: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { command: rt.command, args: [rt.script, "mcp", "--app", app], ...(Object.keys(rt.env).length ? { env: rt.env } : {}), ...extra };
}

const isOurs = (h: any) => typeof h?.command === "string" && h.command.includes(MARK);

// ---------------------------------------------------------------------------
// Each app

function claudeCode(env: Env, rt: Runtime | null): void {
  const p = paths(env);
  editJson(p.claudeJson, (j) => setServer(j, "mcpServers", rt ? serverEntry(rt, "claude_code", { type: "stdio" }) : null));
  editJson(p.claudeSettings, (j) => {
    const hooks = j.hooks && typeof j.hooks === "object" ? j.hooks : {};
    const { next, changed } = setHookGroup(hooks.PreToolUse, rt ? { matcher: "Read", hooks: [{ type: "command", command: hookCommand(rt, "claude"), timeout: 10 }] } : null);
    if (!changed) return false;
    if (next.length) hooks.PreToolUse = next;
    else delete hooks.PreToolUse;
    if (Object.keys(hooks).length) j.hooks = hooks;
    else delete j.hooks;
    return true;
  });
}

const CODEX_BEGIN = "# >>> Less Usage (added by Less Usage; turn it off from Less Usage, not by hand) >>>";
const CODEX_END = "# <<< Less Usage <<<";

function codex(env: Env, rt: Runtime | null): void {
  const file = path.join(paths(env).codexDir, "config.toml");
  let text = "";
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (err: any) {
    if (err?.code !== "ENOENT") throw new Unreadable("couldn't open config.toml");
  }
  const start = text.indexOf(CODEX_BEGIN);
  const end = text.indexOf(CODEX_END);
  const without = start >= 0 && end > start ? text.slice(0, start).replace(/\n+$/, "\n") + text.slice(end + CODEX_END.length).replace(/^\n+/, "") : text;
  if (rt && new RegExp(`^\\[mcp_servers\\.(${SERVER_NAME}|"${SERVER_NAME}")\\]`, "m").test(without)) {
    throw new Unreadable("config.toml already has a less-usage server that someone added by hand");
  }
  const str = (s: string) => JSON.stringify(s); // a TOML basic string uses the same escapes
  const block = rt
    ? [
        CODEX_BEGIN,
        `[mcp_servers.${SERVER_NAME}]`,
        `command = ${str(rt.command)}`,
        `args = [${[rt.script, "mcp", "--app", "codex"].map(str).join(", ")}]`,
        ...(Object.keys(rt.env).length ? [`env = { ${Object.entries(rt.env).map(([k, v]) => `${k} = ${str(v)}`).join(", ")} }`] : []),
        "startup_timeout_sec = 20",
        "tool_timeout_sec = 90",
        CODEX_END,
      ].join("\n")
    : "";
  const next = block ? `${without.trimEnd()}${without.trim() ? "\n\n" : ""}${block}\n` : without;
  if (next !== text) writeAtomic(file, next);
}

/** Replaces Less Usage's entry in a `{matcher, hooks: [...]}` hook list (Claude Code, Gemini CLI), keeping everyone else's. */
function setHookGroup(list: unknown, group: Record<string, unknown> | null): { next: any[]; changed: boolean } {
  const cur: any[] = Array.isArray(list) ? list : [];
  const kept = cur
    .map((g) => (Array.isArray(g?.hooks) ? { ...g, hooks: g.hooks.filter((h: any) => !isOurs(h)) } : g))
    .filter((g) => !Array.isArray(g?.hooks) || g.hooks.length > 0);
  const next = group ? [...kept, group] : kept;
  return { next, changed: !same(next, cur) };
}

function gemini(env: Env, rt: Runtime | null): void {
  editJson(path.join(paths(env).geminiDir, "settings.json"), (j) => {
    let changed = setServer(j, "mcpServers", rt ? serverEntry(rt, "gemini_cli", { timeout: 90_000 }) : null);
    // BeforeTool on read_file (geminicli.com/docs/hooks): timeout in milliseconds.
    const hooks = j.hooks && typeof j.hooks === "object" ? j.hooks : {};
    const { next, changed: hooksChanged } = setHookGroup(
      hooks.BeforeTool,
      rt ? { matcher: "read_file", hooks: [{ name: "less-usage", type: "command", command: hookCommand(rt, "gemini"), timeout: 10_000 }] } : null,
    );
    if (hooksChanged) {
      if (next.length) hooks.BeforeTool = next;
      else delete hooks.BeforeTool;
      if (Object.keys(hooks).length) j.hooks = hooks;
      else delete j.hooks;
      changed = true;
    }
    return changed;
  });
}

/**
 * Grok Build (Cursor) gets the tools only. Its beforeReadFile hook can't tell
 * the agent why a read was stopped (only the person sees a message), and on
 * Windows it runs through PowerShell, so a read hook would just get in the way.
 */
function cursor(env: Env, rt: Runtime | null): void {
  const dir = paths(env).cursorDir;
  editJson(path.join(dir, "mcp.json"), (j) => setServer(j, "mcpServers", rt ? serverEntry(rt, "cursor") : null));
  // Take out a read hook an earlier version added.
  const hooksFile = path.join(dir, "hooks.json");
  if (!fs.existsSync(hooksFile)) return;
  editJson(hooksFile, (j) => {
    const list: any[] = Array.isArray(j.hooks?.beforeReadFile) ? j.hooks.beforeReadFile : [];
    const kept = list.filter((h) => !isOurs(h));
    if (kept.length === list.length) return false;
    if (kept.length) j.hooks.beforeReadFile = kept;
    else delete j.hooks.beforeReadFile;
    return true;
  });
}

function windsurf(env: Env, rt: Runtime | null): void {
  for (const file of paths(env).windsurfFiles) {
    if (!fs.existsSync(path.dirname(file))) continue;
    editJson(file, (j) => setServer(j, "mcpServers", rt ? serverEntry(rt, "windsurf") : null));
  }
}

/**
 * GitHub Copilot CLI: the server in mcp-config.json, and a preToolUse hook on
 * its `view` tool in a hooks file of our own. Copilot denies the tool when a
 * command hook can't run, so the hook is added only with Node installed, and
 * is run directly (no shell).
 */
function copilot(env: Env, rt: Runtime | null, platform: NodeJS.Platform): void {
  const dir = paths(env).copilotDir;
  editJson(path.join(dir, "mcp-config.json"), (j) =>
    setServer(j, "mcpServers", rt ? { type: "local", ...serverEntry(rt, "copilot_cli"), tools: ["*"] } : null),
  );
  ourHookFile(
    path.join(dir, "hooks", "less-usage.json"),
    rt && hookSafe(rt, false, platform)
      ? { version: 1, hooks: { preToolUse: [{ type: "command", exec: rt.command, args: [rt.script, "hook", "copilot"], matcher: "view", timeoutSec: 10 }] } }
      : null,
  );
}

/**
 * Cline: the tools only. A Cline hook that stops a tool ends the whole task,
 * not just that read, so a read hook would do more harm than good.
 */
function cline(env: Env, rt: Runtime | null): void {
  editJson(paths(env).clineMcp, (j) => setServer(j, "mcpServers", rt ? { ...serverEntry(rt, "cline"), disabled: false } : null));
}

/** Writes (or, with null, removes) a hooks file that belongs to Less Usage alone. */
function ourHookFile(file: string, want: Record<string, unknown> | null): void {
  if (!want) {
    fs.rmSync(file, { force: true });
    return;
  }
  const text = `${JSON.stringify(want, null, 2)}\n`;
  let cur = "";
  try {
    cur = fs.readFileSync(file, "utf8");
  } catch {
    /* not there yet */
  }
  if (cur !== text) writeAtomic(file, text);
}

/**
 * Kiro (editor and command line share ~/.kiro/settings/mcp.json). The command
 * line also loads global hooks from ~/.kiro/hooks/: a PreToolUse hook on
 * read_file. A Kiro hook that fails lets the read through, but it runs through
 * a shell, so it's added only where that shell is known.
 */
function kiro(env: Env, rt: Runtime | null, platform: NodeJS.Platform): void {
  const dir = paths(env).kiroDir;
  editJson(path.join(dir, "settings", "mcp.json"), (j) => setServer(j, "mcpServers", rt ? { ...serverEntry(rt, "kiro"), disabled: false } : null));
  ourHookFile(
    path.join(dir, "hooks", "less-usage.json"),
    rt && hookSafe(rt, true, platform)
      ? {
          version: "v1",
          hooks: [
            {
              name: "Less Usage",
              description: "Points the agent at Less Usage instead of reading a large file whole.",
              trigger: "PreToolUse",
              matcher: "^read_file$",
              action: { type: "command", command: shellHook(rt, "kiro") },
              timeout: 10,
            },
          ],
        }
      : null,
  );
}

/**
 * Antigravity (app, editor and command line): the server in
 * ~/.gemini/config/mcp_config.json and a PreToolUse hook on read_file in
 * ~/.gemini/config/hooks.json, which is shared, so only our own entry changes.
 * What Antigravity does when a hook fails isn't documented, so the hook is
 * added only with Node installed, and not on Windows.
 */
function antigravity(env: Env, rt: Runtime | null, platform: NodeJS.Platform): void {
  const dir = paths(env).antigravityDir;
  editJson(path.join(dir, "mcp_config.json"), (j) => setServer(j, "mcpServers", rt ? serverEntry(rt, "antigravity") : null));
  const hookFile = path.join(dir, "hooks.json");
  const want =
    rt && hookSafe(rt, true, platform)
      ? { PreToolUse: [{ matcher: "^read_file$", hooks: [{ type: "command", command: shellHook(rt, "antigravity"), timeout: 10 }] }] }
      : null;
  if (!want && !fs.existsSync(hookFile)) return;
  editJson(hookFile, (j) => setTop(j, want));
}

/** Sets or removes Less Usage's own top-level entry in a file keyed by name (Antigravity's hooks.json). */
function setTop(j: Record<string, any>, entry: Record<string, unknown> | null): boolean {
  if (entry === null) {
    if (!(SERVER_NAME in j)) return false;
    delete j[SERVER_NAME];
    return true;
  }
  if (same(j[SERVER_NAME], entry)) return false;
  j[SERVER_NAME] = entry;
  return true;
}

const APPLY: Record<AppId, (env: Env, rt: Runtime | null, platform: NodeJS.Platform) => void> = {
  claude_code: claudeCode,
  codex,
  gemini_cli: gemini,
  cursor,
  windsurf,
  copilot_cli: copilot,
  cline,
  kiro,
  antigravity,
};

/** Which apps are on this computer (each one's settings folder exists). */
export function detectApps(env: Env = process.env): AppId[] {
  const p = paths(env);
  const found: AppId[] = [];
  if (fs.existsSync(p.claudeDir) || fs.existsSync(p.claudeJson)) found.push("claude_code");
  if (fs.existsSync(p.codexDir)) found.push("codex");
  if (fs.existsSync(p.geminiDir)) found.push("gemini_cli");
  if (fs.existsSync(p.cursorDir)) found.push("cursor");
  if (p.windsurfFiles.some((f) => fs.existsSync(path.dirname(f)))) found.push("windsurf");
  if (fs.existsSync(p.copilotDir)) found.push("copilot_cli");
  if (fs.existsSync(p.clineDir) || fs.existsSync(path.dirname(p.clineMcp))) found.push("cline");
  if (fs.existsSync(p.kiroDir)) found.push("kiro");
  if (fs.existsSync(p.antigravityDir) || ["antigravity", "antigravity-cli", "antigravity-ide"].some((d) => fs.existsSync(path.join(home(env), ".gemini", d)))) {
    found.push("antigravity");
  }
  return found;
}

function each(ids: AppId[], env: Env, rt: Runtime | null, platform: NodeJS.Platform): AppResult[] {
  const present = new Set(detectApps(env));
  return ids.map((id) => {
    const label = APP_LABELS[id];
    if (!present.has(id)) return { id, label, status: "not_found" };
    try {
      APPLY[id](env, rt, platform);
      return { id, label, status: rt ? "connected" : "removed" };
    } catch (err) {
      return { id, label, status: "failed", message: err instanceof Unreadable ? err.message : "its settings couldn't be changed" };
    }
  });
}

/** Adds Less Usage to each of these apps that is on this computer. */
export function connectApps(rt: Runtime, ids: AppId[] = detectApps(), env: Env = process.env, platform: NodeJS.Platform = process.platform): AppResult[] {
  return each(ids, env, rt, platform);
}

/** Takes Less Usage out of every app it was added to. */
export function disconnectApps(ids: AppId[] = Object.keys(APPLY) as AppId[], env: Env = process.env, platform: NodeJS.Platform = process.platform): AppResult[] {
  return each(ids, env, null, platform);
}

/** Where the extension keeps the Less Usage program, outside its own (versioned) folder. */
export function programDir(env: Env = process.env, platform: NodeJS.Platform = process.platform): string {
  const h = home(env);
  if (platform === "darwin") return path.join(h, "Library", "Application Support", "Less Usage");
  if (platform === "win32") return path.join(env.LOCALAPPDATA || path.join(h, "AppData", "Local"), "Less Usage");
  return path.join(env.XDG_DATA_HOME || path.join(h, ".local", "share"), "lessusage");
}

export const PROGRAM_FILE = "lessusage-agent.js";
