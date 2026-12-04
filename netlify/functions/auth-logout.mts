/**
 * Netlify Function: POST /api/auth/logout
 * Ends the session, then signs out at Auth0.
 * Thin wiring only; the logic is in packages/core/src/auth-routes.ts.
 */
import type { Config } from "@netlify/functions";
import { serve } from "../lib/app";

export default serve((app, req, meta) => app.auth.logout(req, meta));

export const config: Config = {
  path: "/api/auth/logout",
  method: "POST",
  rateLimit: { windowLimit: 30, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
