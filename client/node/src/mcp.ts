/**
 * The Less Usage MCP server, shared by every app: the Claude desktop add-on,
 * and the server the editor extension registers for VS Code, Grok Build
 * (Cursor), Devin Desktop (Windsurf), Claude Code, Codex, Gemini CLI, GitHub
 * Copilot CLI, Cline, Kiro and Antigravity.
 *
 * Zero retention: nothing here logs. stdout carries only the MCP protocol, and
 * nothing is written to stderr, which apps keep in their logs.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { askAboutFiles, connectionStatus, listFiles, readLines, writeFile, type ToolContext, type ToolResult } from "./tools";

import { SERVER_NAME } from "./names";

export { SERVER_NAME };

export const INSTRUCTIONS = `Less Usage lets you work with files on this computer without filling the conversation with them.
- ask_about_files answers any question about large files or many files: a cheaper model reads them and only the answer comes back, with file and line numbers. Prefer it over reading large files yourself.
- list_files shows what's in a folder (free). read_lines shows exact lines (free).
- write_file creates a new file that follows the style of existing ones, checked before it's saved.
Paths can start with ~ for the home folder.`;

export interface ServerOptions {
  version: string;
  /** Runs before each tool, for example to pick up the app's current project folders. */
  beforeTool?: () => Promise<void>;
  /** Apps whose agent has its own file tools don't need list_files and read_lines. */
  fileTools?: boolean;
}

export function createLessUsageServer(ctx: ToolContext, opts: ServerOptions): McpServer {
  const reply = (r: ToolResult) => ({ content: [{ type: "text" as const, text: r.text }], ...(r.isError ? { isError: true } : {}) });
  const run = async (fn: () => Promise<ToolResult>) => {
    try {
      await opts.beforeTool?.();
      return reply(await fn());
    } catch {
      return reply({ text: "Less Usage hit an unexpected problem. Please try again.", isError: true });
    }
  };

  const server = new McpServer({ name: SERVER_NAME, version: opts.version }, { instructions: INSTRUCTIONS });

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
    (args) => run(() => askAboutFiles(ctx, args)),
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
    (args) => run(() => writeFile(ctx, args)),
  );

  if (opts.fileTools !== false) {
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
      (args) => run(() => listFiles(ctx, args)),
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
      (args) => run(() => readLines(ctx, args)),
    );
  }

  server.registerTool(
    "less_usage_status",
    {
      title: "Less Usage status",
      description: "Check that Less Usage is connected on this computer, and connect it if not (a browser window opens to approve it).",
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    () => run(() => connectionStatus(ctx)),
  );

  return server;
}
