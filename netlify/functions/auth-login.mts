/**
 * Netlify Function: GET /api/auth/login
 * Starts sign-in at Auth0 (Google or email and password).
 * Thin wiring only; the logic is in packages/core/src/auth-routes.ts.
 */
import type { Config } from "@netlify/functions";
import { serve } from "../lib/app";

export default serve((app, req, meta) => app.auth.login(req, meta), { page: true });

export const config: Config = {
  path: "/api/auth/login",
  method: "GET",
  rateLimit: { windowLimit: 30, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
