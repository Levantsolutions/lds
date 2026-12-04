/**
 * Netlify Function: POST /api/stripe/webhook
 * Stripe's webhook. Signature-checked against the raw body; each event is applied once.
 * Thin wiring only; the logic is in packages/core/src/billing-routes.ts.
 */
import type { Config } from "@netlify/functions";
import { withBilling } from "../lib/app";

export default withBilling((billing, req, meta) => billing.webhook(req, meta));

export const config: Config = {
  path: "/api/stripe/webhook",
  method: "POST",
  rateLimit: { windowLimit: 600, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
