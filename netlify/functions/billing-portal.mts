/**
 * Netlify Function: POST /api/billing/portal
 * Opens Stripe's Customer Portal for invoices and payment methods.
 * Thin wiring only; the logic is in packages/core/src/billing-routes.ts.
 */
import type { Config } from "@netlify/functions";
import { withBilling } from "../lib/app";

export default withBilling((billing, req, meta) => billing.portal(req, meta));

export const config: Config = {
  path: "/api/billing/portal",
  method: "POST",
  rateLimit: { windowLimit: 20, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
