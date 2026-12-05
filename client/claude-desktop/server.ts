/**
 * Less Usage for Claude desktop: a local MCP server packed as an add-on (.mcpb).
 *
 * Claude desktop starts it with the folders the customer allowed at install
 * time as its arguments. It gives Claude tools to look at those folders while
 * keeping big files out of the chat: a cheaper model reads them through Less
 * Usage and only the answer comes back.
 *
 * Connecting: the first time it starts without a key, it opens the browser at
 * the Allow page once; any tool that needs Less Usage does the same until the
 * customer allows it. No key is ever typed or copied.
 *
 * Zero retention: this process never logs. stdout carries only the MCP
 * protocol, and nothing is written to stderr, which Claude keeps in its logs.
 */
import os from "node:os";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { readConfig, readState, writeState } from "../node/src/config";
import { Connector } from "../node/src/connect";
import { Folders } from "../node/src/files";
import { askAboutFiles, connectionStatus, listFiles, readLines, writeFile, type ToolContext, type ToolResult } from "../node/src/tools";

declare const __LU_SITE__: string;
declare const __LU_VERSION__: string;

const SITE = (process.env.LESSUSAGE_ENDPOINT || (typeof __LU_SITE__ === "string" ? __LU_SITE__ : "https://lessusage.netlify.app")).replace(/\/+$/, "");
const VERSION = typeof __LU_VERSION__ === "string" ? __LU_VERSION__ : "0.0.0-dev";
const USER_AGENT = `lessusage-claude-desktop/${VERSION}`;

const INSTRUCTIONS = `Less Usage lets you work with files on this computer without filling the conversation with them.
- list_files shows what's in a folder (free).
- ask_about_files answers any question about large files or many files: a cheaper model reads them and only the answer comes back, with file and line numbers. Prefer it over reading large files yourself.
- read_lines shows exact lines (free). Use it for small files, or for the few lines an answer pointed to.
- write_file creates a new file that follows the style of existing ones, checked before it's saved.
Paths can start with ~ for the home folder.`;

const allowed = process.argv.slice(2).filter(Boolean);
const ctx: ToolContext = {
  folders: new Folders(allowed.length ? allowed : [os.homedir()]),
  endpoint: SITE,
  userAgent: USER_AGENT,
  connector: new Connector({ endpoint: SITE, app: "claude_desktop", userAgent: USER_AGENT }),
  connectWaitMs: 25_000,
};

const reply = (r: ToolResult) => ({ content: [{ type: "text" as const, text: r.text }], ...(r.isError ? { isError: true } : {}) });
const safe = (fn: () => Promise<ToolResult>) => async () => {
  try {
    return reply(await fn());
  } catch {
    return reply({ text: "Less Usage hit an unexpected problem. Please try again.", isError: true });
  }
};

const server = new McpServer({ name: "less-usage", version: VERSION }, { instructions: INSTRUCTIONS });

server.registerTool(
  "list_files",
  {
    title: "List files",
    description: "List the files in a folder on this computer, with line counts, marking the large ones. Free: runs on this computer.",
    inputSchema: {
      folder: z.string().describe("Full path of the folder, for example ~/projects/shop"),
      depth: z.number().int().min(1).max(8).optional().describe("How many folder levels to go down (default 3)"),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  (args) => safe(() => listFiles(ctx, args))(),
);

server.registerTool(
  "ask_about_files",
  {
    title: "Ask about files (Less Usage)",
    description:
      "Answer a question about one or more files or folders without reading them into this chat. A cheaper model reads them through Less Usage and returns only the answer, " +
      "with file and line numbers. Use it for how something works, where something happens, or lists of things. Costs a few cents from Less Usage credit.",
    inputSchema: {
      question: z.string().describe("What you need to know, as a full question"),
      paths: z.array(z.string()).min(1).max(64).describe("Files or folders to read (full paths; up to 64 files in total)"),
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  (args) => safe(() => askAboutFiles(ctx, args))(),
);

server.registerTool(
  "read_lines",
  {
    title: "Read lines",
    description: "Show exact lines of a text file, numbered, up to 400 at a time. Free. For understanding a large file, ask_about_files is much cheaper.",
    inputSchema: {
      path: z.string().describe("Full path of the file"),
      start_line: z.number().int().min(1).optional().describe("First line to show (default 1)"),
      end_line: z.number().int().min(1).optional().describe("Last line to show"),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  (args) => safe(() => readLines(ctx, args))(),
);

server.registerTool(
  "write_file",
  {
    title: "Write a new file (Less Usage)",
    description:
      "Create a new file that follows the style of existing files. A model writes it through Less Usage, a second pass checks it, and it is saved only if the check passes. " +
      "The file's text doesn't come back into this chat. Costs a few cents from Less Usage credit.",
    inputSchema: {
      instructions: z.string().describe("Everything the new file must contain and do"),
      target: z.string().describe("Full path of the new file"),
      example_files: z.array(z.string()).min(1).max(64).describe("Existing files to follow, the closest example first"),
      overwrite: z.boolean().optional().describe("Replace the file if it already exists"),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
  },
  (args) => safe(() => writeFile(ctx, args))(),
);

server.registerTool(
  "less_usage_status",
  {
    title: "Less Usage status",
    description: "Check that Less Usage is connected on this computer, and connect it if not (a browser window opens to approve it).",
    inputSchema: {},
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  () => safe(() => connectionStatus(ctx))(),
);

async function main(): Promise<void> {
  await server.connect(new StdioServerTransport());
  // Right after install: open the Allow page once, so connecting needs no extra step.
  const state = readState<{ connect_prompted_at: string }>("claude-desktop");
  if (!readConfig().apiKey && !state.connect_prompted_at) {
    writeState("claude-desktop", { connect_prompted_at: new Date().toISOString() });
    void ctx.connector.connect(0).catch(() => {});
  }
}

main().catch(() => process.exit(1));
