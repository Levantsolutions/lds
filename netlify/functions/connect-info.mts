/**
 * Netlify Function: GET /api/connect/info (one-click connect; see packages/core/src/connect.ts).
 * Thin wiring only.
 */
import type { Config } from "@netlify/functions";
import { serve } from "../lib/app";

export default serve((app, req, meta) => app.connect.info(req, meta));

export const config: Config = {
  path: "/api/connect/info",
  method: "GET",
  rateLimit: { windowLimit: 60, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
