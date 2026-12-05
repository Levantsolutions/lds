/**
 * Netlify Function: GET /api/models (what can be chosen, and the current choice)
 * and POST /api/models (save the account's provider, models and efforts).
 * Thin wiring only; the logic is in packages/core/src/console-routes.ts.
 */
import type { Config } from "@netlify/functions";
import { serve } from "../lib/app";

export default serve((app, req) => app.console.models(req));

export const config: Config = {
  path: "/api/models",
  method: ["GET", "POST"],
  rateLimit: { windowLimit: 60, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
