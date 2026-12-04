/**
 * Netlify Function: POST /api/billing/cancel
 * Cancels at the end of the period. The plan's status changes only when Stripe ends the subscription.
 * Thin wiring only; the logic is in packages/core/src/billing-routes.ts.
 */
import type { Config } from "@netlify/functions";
import { withBilling } from "../lib/app";

export default withBilling((billing, req, meta) => billing.cancel(req, meta));

export const config: Config = {
  path: "/api/billing/cancel",
  method: "POST",
  rateLimit: { windowLimit: 20, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
