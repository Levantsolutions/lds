/**
 * Netlify Function: GET /api/me
 * The signed-in person's email, plan and balance, for the website and console.
 * Thin wiring only; the logic is in packages/core/src/auth-routes.ts.
 */
import type { Config } from "@netlify/functions";
import { serve } from "../lib/app";

export default serve((app, req) => app.auth.me(req));

export const config: Config = {
  path: "/api/me",
  method: "GET",
  rateLimit: { windowLimit: 120, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
