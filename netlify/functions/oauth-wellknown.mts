/**
 * Netlify Function: the GitHub connector's sign-in addresses, for chat apps
 * (see packages/core/src/oauth.ts). Thin wiring only.
 */
import type { Config } from "@netlify/functions";
import { serve } from "../lib/app";

export default serve((app, req) =>
  new URL(req.url).pathname === "/.well-known/oauth-authorization-server" ? app.oauth.serverMetadata(req) : app.oauth.protectedResource(req),
);

export const config: Config = {
  path: ["/.well-known/oauth-authorization-server", "/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"],
  method: "GET",
  rateLimit: { windowLimit: 60, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
