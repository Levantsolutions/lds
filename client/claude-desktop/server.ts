/**
 * Less Usage for Claude desktop: the shared MCP server, packed as an add-on (.mcpb).
 *
 * Claude desktop starts it with the folders the customer allowed at install
 * time as its arguments. The first time it starts without a key, it opens the
 * browser at the Allow page once; any tool that needs Less Usage does the same
 * until the customer allows it. No key is ever typed or copied.
 */
import os from "node:os";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { readConfig, readState, writeState } from "../node/src/config";
import { Connector } from "../node/src/connect";
import { Folders } from "../node/src/files";
import { createLessUsageServer } from "../node/src/mcp";
import type { ToolContext } from "../node/src/tools";

declare const __LU_SITE__: string;
declare const __LU_VERSION__: string;

const SITE = (process.env.LESSUSAGE_ENDPOINT || (typeof __LU_SITE__ === "string" ? __LU_SITE__ : "https://lessusage.netlify.app")).replace(/\/+$/, "");
const VERSION = typeof __LU_VERSION__ === "string" ? __LU_VERSION__ : "0.0.0-dev";
const USER_AGENT = `lessusage-claude-desktop/${VERSION}`;

const allowed = process.argv.slice(2).filter(Boolean);
const ctx: ToolContext = {
  folders: new Folders(allowed.length ? allowed : [os.homedir()]),
  endpoint: SITE,
  userAgent: USER_AGENT,
  connector: new Connector({ endpoint: SITE, app: "claude_desktop", userAgent: USER_AGENT }),
  connectWaitMs: 25_000,
};

const server = createLessUsageServer(ctx, { version: VERSION });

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
