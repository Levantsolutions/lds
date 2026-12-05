/**
 * Netlify Function: POST /api/connect/decide (one-click connect; see packages/core/src/connect.ts).
 * Thin wiring only.
 */
import type { Config } from "@netlify/functions";
import { serve } from "../lib/app";

export default serve((app, req) => app.connect.decide(req));

export const config: Config = {
  path: "/api/connect/decide",
  method: "POST",
  rateLimit: { windowLimit: 30, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
