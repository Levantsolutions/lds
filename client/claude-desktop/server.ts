/**
 * Less Usage for Claude desktop: the shared MCP server, packed as an add-on (.mcpb).
 *
 * Claude desktop starts it with the folders the customer allowed at install
 * time as its arguments. The first time it starts without a key, it opens the
 * browser at the Allow page once; any tool that needs Less Usage does the same
 * until the customer allows it. No key is ever typed or copied.
 *
 * The Allow page also offers to turn Less Usage on for the other coding apps
 * found on this computer, Claude Code above all (Claude desktop's Code tab and
 * the terminal), ticked by default. If the customer keeps them ticked, the
 * add-on installs the Less Usage program and adds it to those apps' settings.
 */
import os from "node:os";
import path from "node:path";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { APP_LABELS, PROGRAM_FILE, connectApps, detectApps, disconnectApps, type AppId } from "../node/src/apps";
import { readConfig, readState, writeState } from "../node/src/config";
import { Connector, type AlsoApp } from "../node/src/connect";
import { Folders } from "../node/src/files";
import { createLessUsageServer } from "../node/src/mcp";
import { installProgram } from "../node/src/program";
import type { ToolContext } from "../node/src/tools";

declare const __LU_SITE__: string;
declare const __LU_VERSION__: string;

const SITE = (process.env.LESSUSAGE_ENDPOINT || (typeof __LU_SITE__ === "string" ? __LU_SITE__ : "https://lessusage.netlify.app")).replace(/\/+$/, "");
const VERSION = typeof __LU_VERSION__ === "string" ? __LU_VERSION__ : "0.0.0-dev";
const USER_AGENT = `lessusage-claude-desktop/${VERSION}`;
const STATE = "claude-desktop";

interface DesktopState {
  connect_prompted_at: string;
  /** The other apps the customer turned Less Usage on for, from the Allow page. */
  apps_on: AppId[];
}

const and = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
const state = () => readState<DesktopState>(STATE);
const saveState = (change: Partial<DesktopState>) => writeState(STATE, { ...state(), ...change });

/** The program ships next to this server, inside the add-on. */
const program = () => installProgram(path.join(__dirname, PROGRAM_FILE));

function turnOn(apps: AppId[]): AppId[] {
  if (!apps.length) return [];
  const on = connectApps(program(), apps).filter((r) => r.status === "connected").map((r) => r.id);
  saveState({ apps_on: [...new Set([...(state().apps_on ?? []), ...on])] });
  return on;
}

const allowed = process.argv.slice(2).filter(Boolean);
const ctx: ToolContext = {
  folders: new Folders(allowed.length ? allowed : [os.homedir()]),
  endpoint: SITE,
  userAgent: USER_AGENT,
  connector: new Connector({
    endpoint: SITE,
    app: "claude_desktop",
    userAgent: USER_AGENT,
    // Editors (Grok Build, Devin Desktop) get the editor extension instead.
    offer: () => detectApps().filter((id): id is AlsoApp & AppId => id !== "cursor" && id !== "windsurf"),
    onConnected: (o) => void turnOn(o.also),
  }),
  connectWaitMs: 25_000,
};

const server = createLessUsageServer(ctx, { version: VERSION });

server.registerTool(
  "less_usage_other_apps",
  {
    title: "Less Usage in other apps",
    description:
      "Shows which other coding apps on this computer (Claude Code, Codex, Gemini CLI, GitHub Copilot CLI, Cline, Kiro, Antigravity) have Less Usage turned on, and turns it off in them when asked. " +
      "Use only when the person asks about Less Usage in those apps.",
    inputSchema: {
      turn_off: z.boolean().optional().describe("true to turn Less Usage off in the other apps; leave out to just see where it's on"),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  async ({ turn_off }) => {
    try {
      const on = state().apps_on ?? [];
      if (turn_off) {
        const off = disconnectApps(on.length ? on : undefined).filter((r) => r.status === "removed").map((r) => r.label);
        saveState({ apps_on: [] });
        return { content: [{ type: "text" as const, text: off.length ? `Less Usage is now off in ${and(off)}.` : "Less Usage wasn't on in any other app." }] };
      }
      const text = on.length
        ? `Less Usage is on in ${and(on.map((id) => APP_LABELS[id]))}. Start a new session there to use it. To turn it off, ask to turn off Less Usage in other apps.`
        : "Less Usage isn't on in any other app. It's offered on the Allow page when you connect, for the apps found on this computer.";
      return { content: [{ type: "text" as const, text }] };
    } catch {
      return { content: [{ type: "text" as const, text: "Less Usage couldn't change the other apps' settings." }], isError: true };
    }
  },
);

async function main(): Promise<void> {
  await server.connect(new StdioServerTransport());
  const s = state();
  if (readConfig().apiKey) {
    // Keep the other apps pointing at the current program (it moves when Claude updates the add-on).
    if (s.apps_on?.length) turnOn(s.apps_on);
    return;
  }
  // Right after install: open the Allow page once, so connecting needs no extra step.
  if (!s.connect_prompted_at) {
    saveState({ connect_prompted_at: new Date().toISOString() });
    void ctx.connector.connect(0).catch(() => {});
  }
}

main().catch(() => process.exit(1));
