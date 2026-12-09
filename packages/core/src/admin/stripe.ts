/**
 * The Stripe calls the control panel makes: a customer's invoices and
 * payments, cancelling or resuming their plan, and refunding one payment case
 * by case (only for someone the owner allows: billing.refund). Test keys only
 * (assertTestKey) until the owner says to go live.
 */
import Stripe from "stripe";
import { PRICE_LOOKUP, assertTestKey } from "../billing";
import type { AdminCharge, AdminInvoice, AdminStripe } from "./router";

export function createAdminStripe(secretKey: string | undefined): AdminStripe {
  const stripe = new Stripe(assertTestKey(secretKey), { maxNetworkRetries: 2, timeout: 15_000 });
  return {
    testMode: true,
    async listInvoices(customerId) {
      const { data } = await stripe.invoices.list({ customer: customerId, limit: 50 });
      return data.map(
        (i): AdminInvoice => ({
          id: i.id ?? "",
          number: i.number ?? null,
          status: i.status ?? null,
          amount_due: i.amount_due,
          amount_paid: i.amount_paid,
          currency: i.currency,
          created: new Date(i.created * 1000).toISOString(),
          hosted_invoice_url: i.hosted_invoice_url ?? null,
          invoice_pdf: i.invoice_pdf ?? null,
          description: i.description ?? i.lines?.data?.[0]?.description ?? null,
        }),
      );
    },
    async setCancelAtPeriodEnd(subscriptionId, cancel) {
      await stripe.subscriptions.update(subscriptionId, { cancel_at_period_end: cancel });
    },
    async listCharges(customerId) {
      const { data } = await stripe.charges.list({ customer: customerId, limit: 50, expand: ["data.payment_intent"] });
      return data.map((ch): AdminCharge => {
        const pi = typeof ch.payment_intent === "object" && ch.payment_intent ? ch.payment_intent : null;
        const purpose = pi?.metadata?.purpose ?? ch.metadata?.purpose;
        return {
          id: ch.id,
          amount: ch.amount,
          amount_refunded: ch.amount_refunded,
          currency: ch.currency,
          created: new Date(ch.created * 1000).toISOString(),
          status: ch.status,
          paid: ch.paid,
          // Top-ups carry purpose=topup (Checkout); anything else on a customer with a plan is the plan.
          purpose: purpose === "topup" ? "topup" : purpose === "plan" || !purpose ? "plan" : "other",
          description: ch.description ?? null,
          receipt_url: ch.receipt_url ?? null,
        };
      });
    },
    async refund(chargeId, amountCents, key, metadata) {
      const r = await stripe.refunds.create({ charge: chargeId, amount: amountCents, reason: "requested_by_customer", metadata }, { idempotencyKey: key });
      return { id: r.id, amount: r.amount, status: r.status ?? null };
    },
    /**
     * Stripe prices can't be edited, so a new price is made and the plan's
     * lookup key moved to it. New subscriptions use it; existing ones keep the
     * price they signed up at, as Stripe does.
     */
    async getPlanPrice(lookupKey = PRICE_LOOKUP.hosted) {
      const { data } = await stripe.prices.list({ lookup_keys: [lookupKey], active: true, limit: 1 });
      return data[0]?.unit_amount ?? null;
    },
    async setPlanPrice(cents, plan) {
      const lookup = plan?.lookupKey ?? PRICE_LOOKUP.hosted;
      const { data } = await stripe.prices.list({ lookup_keys: [lookup], active: true, limit: 1 });
      const current = data[0];
      if (current && current.unit_amount === cents && current.currency === "usd" && current.recurring?.interval === "month") return current.id;
      const product = typeof current?.product === "string" ? current.product : current?.product?.id;
      const price = await stripe.prices.create({
        ...(product ? { product } : { product_data: { name: plan ? `Less Usage ${plan.name}` : "Less Usage" } }),
        currency: "usd",
        unit_amount: cents,
        recurring: { interval: "month" },
        lookup_key: lookup,
        transfer_lookup_key: true,
      });
      return price.id;
    },
  };
}

/**
 * Asks Auth0 to email a password reset link (its public "change password"
 * call, the same one its own sign-in page uses). Only for email-and-password
 * accounts. Returns whether Auth0 accepted it.
 */
export function auth0PasswordReset(cfg: { domain: string; clientId: string; connection: string }, doFetch: typeof fetch = fetch) {
  return async (email: string): Promise<boolean> => {
    try {
      const res = await doFetch(`https://${cfg.domain}/dbconnections/change_password`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ client_id: cfg.clientId, email, connection: cfg.connection }),
        signal: AbortSignal.timeout(10_000),
      });
      return res.ok;
    } catch {
      return false;
    }
  };
}
