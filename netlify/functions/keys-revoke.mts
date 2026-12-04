/**
 * Netlify Function: POST /api/keys/revoke
 * Revokes one of the signed-in person's access keys.
 * Thin wiring only; the logic is in packages/core/src/console-routes.ts.
 */
import type { Config } from "@netlify/functions";
import { serve } from "../lib/app";

export default serve((app, req) => app.console.revokeKey(req));

export const config: Config = {
  path: "/api/keys/revoke",
  method: "POST",
  rateLimit: { windowLimit: 30, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
