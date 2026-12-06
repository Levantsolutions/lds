/**
 * Netlify Function: /mcp, the GitHub connector that Claude.ai and other chat
 * apps add (see packages/core/src/remote-mcp.ts). Thin wiring only.
 *
 * Reads go through the same relay handler as /v1/delegate (same checks and
 * metering), with a shorter deadline: fetching from GitHub takes some of the
 * function's 30 seconds.
 */
import type { Config, Context } from "@netlify/functions";
import { createRemoteMcp, dbAuthenticator, loadPepper, json } from "../../packages/core/src/index";
import { logger, serve, type App } from "../lib/app";
import { buildRelay, type RelayHandler } from "../lib/relay";

let relay: Promise<RelayHandler> | null = null;
let mcp: ReturnType<typeof createRemoteMcp> | null = null;

function connector(app: App, context: Context) {
  return (mcp ??= createRemoteMcp({
    db: app.db,
    siteUrl: app.siteUrl,
    enabled: app.connectorOn,
    authenticate: dbAuthenticator(app.db, loadPepper()),
    github: app.githubApp,
    version: "1.0.0",
    delegate: async (req) => {
      try {
        const handle = await (relay ??= buildRelay(logger, { maxDeadlineMs: 20_000 }));
        return await handle(req, { requestId: context.requestId || crypto.randomUUID() });
      } catch {
        relay = null;
        return json(500, { error: { code: "internal", message: "Something went wrong on our side. Please try again in a few minutes." } });
      }
    },
  }));
}

export default async (req: Request, context: Context): Promise<Response> => serve((app, r) => connector(app, context).handle(r))(req, context);

export const config: Config = {
  path: "/mcp",
  rateLimit: { windowLimit: 120, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
