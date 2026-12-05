/**
 * Netlify Function: POST /api/collect — one cookie-free page-view beacon
 * (packages/core/src/analytics.ts). Always answers 204.
 */
import type { Config } from "@netlify/functions";
import { serve } from "../lib/app";

export default serve((app, req, meta) => app.collect(req, { ip: meta.ip, country: meta.country }));

export const config: Config = {
  path: "/api/collect",
  method: "POST",
  rateLimit: { windowLimit: 60, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
