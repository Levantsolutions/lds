/**
 * Netlify Function: POST /api/billing/resume
 * Undoes a cancellation before the period ends.
 * Thin wiring only; the logic is in packages/core/src/billing-routes.ts.
 */
import type { Config } from "@netlify/functions";
import { withBilling } from "../lib/app";

export default withBilling((billing, req, meta) => billing.resume(req, meta));

export const config: Config = {
  path: "/api/billing/resume",
  method: "POST",
  rateLimit: { windowLimit: 20, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
