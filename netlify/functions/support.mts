/**
 * Netlify Function: /api/support and /api/support/:id — the customer's Help page.
 * Each customer only ever sees their own requests (packages/core/src/support-routes.ts).
 */
import type { Config } from "@netlify/functions";
import { serve } from "../lib/app";

export default serve((app, req) => app.support(req));

export const config: Config = {
  path: ["/api/support", "/api/support/*"],
  method: ["GET", "POST"],
  rateLimit: { windowLimit: 60, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
