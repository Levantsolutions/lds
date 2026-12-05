/**
 * Netlify Function: /api/admin/* — the control panel and control plane.
 * Every route checks the person's role and permissions on the server
 * (packages/core/src/admin/).
 */
import type { Config } from "@netlify/functions";
import { serve } from "../lib/app";

export default serve((app, req, meta) => app.admin(req, { ip: meta.ip }));

export const config: Config = {
  path: "/api/admin/*",
  method: ["GET", "POST"],
  rateLimit: { windowLimit: 300, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
