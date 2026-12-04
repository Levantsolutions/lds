/**
 * Netlify Function: POST /api/billing/checkout
 * Starts Embedded Checkout (add a card, start a plan, or add prepaid credit) after the no-refunds notice is confirmed.
 * Thin wiring only; the logic is in packages/core/src/billing-routes.ts.
 */
import type { Config } from "@netlify/functions";
import { withBilling } from "../lib/app";

export default withBilling((billing, req, meta) => billing.checkout(req, meta));

export const config: Config = {
  path: "/api/billing/checkout",
  method: "POST",
  rateLimit: { windowLimit: 20, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
