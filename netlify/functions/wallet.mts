/**
 * Netlify Function: GET /api/wallet
 * Prepaid credit balance and its ledger.
 * Thin wiring only; the logic is in packages/core/src/console-routes.ts.
 */
import type { Config } from "@netlify/functions";
import { serve } from "../lib/app";

export default serve((app, req) => app.console.wallet(req));

export const config: Config = {
  path: "/api/wallet",
  method: "GET",
  rateLimit: { windowLimit: 120, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
