/**
 * Netlify Function: GET /api/keys (list) and POST /api/keys (create; the key is shown once).
 * Thin wiring only; the logic is in packages/core/src/console-routes.ts.
 */
import type { Config } from "@netlify/functions";
import { serve } from "../lib/app";

export default serve((app, req) => app.console.keys(req));

export const config: Config = {
  path: "/api/keys",
  method: ["GET", "POST"],
  rateLimit: { windowLimit: 60, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
