/**
 * The Less Usage program the editor extension installs on the computer and
 * registers with each coding app. One file, two jobs:
 *
 *   lessusage-agent.js mcp --app <app> [folder ...]
 *     The MCP server for that app. It may read the app's open projects (the
 *     MCP "roots" the app reports), the folder it was started in, and any
 *     folders given here, never secret files.
 *
 *   lessusage-agent.js hook <claude|gemini|copilot|kiro|antigravity>
 *     The read hook: stops a whole read of a large file and points the agent
 *     at ask_about_files. Reads one JSON object on stdin, answers on stdout
 *     (Kiro: exit code 2 and the reason on stderr).
 *
 * It never logs. Every hook path that isn't a deliberate block allows the read.
 */
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { readConfig } from "../node/src/config";
import { Connector, type ConnectApp } from "../node/src/connect";
import { Folders } from "../node/src/files";
import { decideRead } from "../node/src/guard";
import { SERVER_NAME, createLessUsageServer } from "../node/src/mcp";
import type { ToolContext } from "../node/src/tools";

declare const __LU_SITE__: string;
declare const __LU_VERSION__: string;

const BUILT_SITE = typeof __LU_SITE__ === "string" ? __LU_SITE__ : "https://lessusage.netlify.app";
const VERSION = typeof __LU_VERSION__ === "string" ? __LU_VERSION__ : "0.0.0-dev";
const APPS: ConnectApp[] = ["claude_code", "vscode", "cursor", "windsurf", "codex", "gemini_cli", "copilot_cli", "cline", "kiro", "antigravity"];

function site(): string {
  return (process.env.LESSUSAGE_ENDPOINT || readConfig().endpoint || BUILT_SITE).replace(/\/+$/, "");
}

/** The folder an app started us in counts as its project, unless it's the whole disk. */
function startFolder(): string[] {
  const cwd = process.cwd();
  return path.parse(cwd).root === cwd ? [] : [cwd];
}

async function serve(argv: string[]): Promise<void> {
  let app: ConnectApp = "claude_code";
  const extra: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--app" && APPS.includes(argv[i + 1] as ConnectApp)) app = argv[++i] as ConnectApp;
    else if (argv[i]) extra.push(argv[i]!);
  }
  const endpoint = site();
  const userAgent = `lessusage-agent/${VERSION} (${app})`;
  const base = [...extra, ...startFolder()];
  const ctx: ToolContext = {
    folders: new Folders(base.length ? base : [os.homedir()]),
    endpoint,
    userAgent,
    connector: new Connector({ endpoint, app, userAgent }),
    connectWaitMs: 25_000,
  };
  const server = createLessUsageServer(ctx, {
    version: VERSION,
    // These apps' agents read and list files themselves; Less Usage adds only what saves tokens.
    fileTools: false,
    beforeTool: async () => {
      const inner = server.server;
      if (!inner.getClientCapabilities()?.roots) return;
      try {
        const { roots } = await inner.listRoots(undefined, { timeout: 3_000 });
        const folders = roots.map((r) => r.uri).filter((u) => u.startsWith("file:")).map((u) => fileURLToPath(u));
        if (folders.length) ctx.folders.replace([...extra, ...folders, ...startFolder()]);
      } catch {
        /* the app didn't answer: keep the folders we have */
      }
    },
  });
  await server.connect(new StdioServerTransport());
}

async function stdinJson(): Promise<any> {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return null;
  }
}

/** Tool arguments that may arrive as an object or as a JSON string. */
function args(v: unknown): Record<string, any> {
  if (v && typeof v === "object") return v as Record<string, any>;
  if (typeof v === "string") {
    try {
      const o = JSON.parse(v);
      if (o && typeof o === "object") return o;
    } catch {
      /* not JSON */
    }
  }
  return {};
}

/** A line range [start, end] as a number of lines, when it's a real range. */
function rangeLines(start: number | undefined, end: number | undefined): number | undefined {
  return start && end && end >= start ? end - start + 1 : undefined;
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && /^\d+$/.test(v) ? Number(v) : undefined);

async function hook(kind: string): Promise<void> {
  const input = await stdinJson();
  if (kind === "claude") {
    // Claude Code PreToolUse, matcher Read. No output means "carry on as usual".
    const t = input?.tool_input ?? {};
    const d = decideRead(
      { filePath: String(t.file_path ?? ""), cwd: input?.cwd, limit: num(t.limit), offset: num(t.offset), allowLarge: t.allow_large === true },
      { toolName: `mcp__${SERVER_NAME}__ask_about_files`, partialRead: "Read with offset and limit", appRefusesHuge: true },
    );
    if (d.block) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: d.reason } }));
    else if (d.notice) process.stdout.write(JSON.stringify({ systemMessage: d.notice }));
    return;
  }
  if (kind === "gemini") {
    // Gemini CLI BeforeTool, matcher read_file (geminicli.com/docs/hooks). `{}` lets it run as usual.
    const t = input?.tool_input ?? {};
    const start = num(t.start_line);
    const end = num(t.end_line);
    const limit = num(t.limit) ?? (start && end && end >= start ? end - start + 1 : undefined);
    const d = decideRead(
      { filePath: String(t.file_path ?? t.absolute_path ?? ""), cwd: input?.cwd, limit, offset: num(t.offset) ?? start },
      { toolName: "Less Usage ask_about_files", partialRead: "read_file with a line range" },
    );
    process.stdout.write(JSON.stringify(d.block ? { decision: "deny", reason: d.reason } : {}));
    return;
  }
  if (kind === "copilot") {
    // GitHub Copilot CLI preToolUse, matcher view. Empty output lets it run as usual.
    if (input?.toolName !== "view") return;
    const t = args(input.toolArgs);
    const range = Array.isArray(t.view_range) ? t.view_range.map(num) : [];
    const d = decideRead(
      { filePath: String(t.path ?? t.file_path ?? ""), cwd: input?.cwd, limit: rangeLines(range[0], range[1]), offset: range[0] },
      { toolName: "Less Usage ask_about_files", partialRead: "view", secondReadPasses: true },
    );
    if (d.block) process.stdout.write(JSON.stringify({ permissionDecision: "deny", permissionDecisionReason: d.reason }));
    return;
  }
  if (kind === "kiro") {
    // Kiro PreToolUse, matcher ^read_file$ (kiro.dev/docs/hooks/types): exit 2 blocks and gives stderr to the agent.
    const t = args(input?.tool_input);
    const d = decideRead(
      { filePath: String(t.path ?? ""), cwd: input?.cwd, limit: rangeLines(num(t.start_line), num(t.end_line)), offset: num(t.start_line) },
      { toolName: "Less Usage ask_about_files", partialRead: "read_file", secondReadPasses: true },
    );
    if (d.block) {
      process.stderr.write(d.reason);
      process.exitCode = 2;
    }
    return;
  }
  if (kind === "antigravity") {
    // Antigravity PreToolUse, matcher ^read_file$ (antigravity.google/docs/hooks): a decision is required.
    const call = input?.toolCall ?? {};
    const t = args(call.args);
    const start = num(t.StartLine);
    const d =
      call.name === "read_file"
        ? decideRead(
            { filePath: String(t.Path ?? ""), cwd: input?.cwd, limit: rangeLines(start, num(t.EndLine)), offset: start ?? (num(t.ByteOffset) ? 1 : undefined) },
            { toolName: "Less Usage ask_about_files", partialRead: "read_file with StartLine and EndLine" },
          )
        : { block: false as const };
    process.stdout.write(JSON.stringify(d.block ? { decision: "deny", reason: d.reason } : { decision: "allow" }));
    return;
  }
}

async function main(): Promise<void> {
  const [mode, ...rest] = process.argv.slice(2);
  if (mode === "mcp") return serve(rest);
  if (mode === "hook") {
    try {
      await hook(rest[0] ?? "");
    } catch {
      // A hook must never get in the way. Antigravity needs a decision, so give it one.
      if (rest[0] === "antigravity") process.stdout.write(JSON.stringify({ decision: "allow" }));
    }
    return;
  }
  process.exitCode = 2;
}

main().catch(() => process.exit(mode() === "hook" ? 0 : 1));

function mode(): string | undefined {
  return process.argv[2];
}
