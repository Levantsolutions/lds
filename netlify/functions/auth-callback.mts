/**
 * Netlify Function: GET /api/auth/callback
 * Auth0 returns here; finds or creates the account and starts a session.
 * Thin wiring only; the logic is in packages/core/src/auth-routes.ts.
 */
import type { Config } from "@netlify/functions";
import { serve } from "../lib/app";

export default serve((app, req, meta) => app.auth.callback(req, meta), { page: true });

export const config: Config = {
  path: "/api/auth/callback",
  method: "GET",
  rateLimit: { windowLimit: 30, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
