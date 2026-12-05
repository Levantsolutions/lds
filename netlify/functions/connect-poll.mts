/**
 * Netlify Function: POST /api/connect/poll (one-click connect; see packages/core/src/connect.ts).
 * Thin wiring only.
 */
import type { Config } from "@netlify/functions";
import { serve } from "../lib/app";

export default serve((app, req) => app.connect.poll(req));

export const config: Config = {
  path: "/api/connect/poll",
  method: "POST",
  rateLimit: { windowLimit: 90, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
