/**
 * Netlify Function: POST /api/connect/start (one-click connect; see packages/core/src/connect.ts).
 * Thin wiring only.
 */
import type { Config } from "@netlify/functions";
import { serve } from "../lib/app";

export default serve((app, req, meta) => app.connect.start(req, meta));

export const config: Config = {
  path: "/api/connect/start",
  method: "POST",
  rateLimit: { windowLimit: 10, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
