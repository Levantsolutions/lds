/**
 * Netlify Function: GET /api/usage/summary
 * Tiles, chart and recent activity for the console, from usage metadata only.
 * Thin wiring only; the logic is in packages/core/src/console-routes.ts.
 */
import type { Config } from "@netlify/functions";
import { serve } from "../lib/app";

export default serve((app, req) => app.console.usageSummary(req));

export const config: Config = {
  path: "/api/usage/summary",
  method: "GET",
  rateLimit: { windowLimit: 120, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
