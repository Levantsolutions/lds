/**
 * A stand-in for Stripe's API in tests, plus signed webhook deliveries.
 *
 * Webhook signatures are made and checked by the real Stripe SDK (offline), so
 * the signature path under test is the production one. API calls are recorded
 * and answered with plausible objects.
 */
import { randomBytes } from "node:crypto";
import Stripe from "stripe";
import type { BillingGateway, CheckoutRequest, SubscriptionSnapshot } from "../../packages/core/src/index";

export const WEBHOOK_SECRET = `whsec_${randomBytes(16).toString("hex")}`;
const stripe = new Stripe("sk_test_offline_only");

const id = (prefix: string) => `${prefix}_${randomBytes(8).toString("hex")}`;

export class FakeGateway implements BillingGateway {
  readonly calls: Array<{ op: string; args: unknown }> = [];
  readonly subs = new Map<string, SubscriptionSnapshot>();
  readonly checkouts: CheckoutRequest[] = [];
  failNext = false;

  private maybeFail(op: string) {
    if (this.failNext) {
      this.failNext = false;
      throw new Error(`stripe ${op} failed (simulated)`);
    }
  }

  async createCustomer(userId: string, email: string) {
    this.maybeFail("customer");
    this.calls.push({ op: "createCustomer", args: { userId, email } });
    return id("cus");
  }

  async createTrialSubscription(customerId: string, userId: string, trialEnd: Date, plan?: { id: string; lookupKey: string }) {
    this.maybeFail("subscription");
    this.calls.push({ op: "createTrialSubscription", args: { customerId, userId, trialEnd, plan } });
    const snap: SubscriptionSnapshot = { id: id("sub"), customerId, status: "trialing", trialEnd, currentPeriodEnd: trialEnd, cancelAtPeriodEnd: false, hasPaymentMethod: false, userId, plan: "hosted", pricePlan: plan?.id ?? null };
    this.subs.set(snap.id, snap);
    return snap;
  }

  async createCheckoutSession(r: CheckoutRequest) {
    this.maybeFail("checkout");
    this.checkouts.push(r);
    const sid = id("cs_test");
    return { id: sid, clientSecret: `${sid}_secret_${randomBytes(6).toString("hex")}` };
  }

  async setCancelAtPeriodEnd(subscriptionId: string, cancel: boolean) {
    this.maybeFail("update");
    this.calls.push({ op: "setCancelAtPeriodEnd", args: { subscriptionId, cancel } });
    const s = this.subs.get(subscriptionId) ?? {
      id: subscriptionId,
      customerId: "cus_x",
      status: "active",
      trialEnd: null,
      currentPeriodEnd: new Date(Date.now() + 20 * 86_400_000),
      cancelAtPeriodEnd: false,
      hasPaymentMethod: true,
      userId: null,
      plan: "hosted" as const,
    };
    const next = { ...s, cancelAtPeriodEnd: cancel };
    this.subs.set(subscriptionId, next);
    return next;
  }

  async createPortalSession(customerId: string, returnUrl: string) {
    this.calls.push({ op: "createPortalSession", args: { customerId, returnUrl } });
    return `https://billing.stripe.test/session/${id("bps")}`;
  }

  async useSetupPaymentMethod(setupIntentId: string, customerId: string, subscriptionId: string | null) {
    this.calls.push({ op: "useSetupPaymentMethod", args: { setupIntentId, customerId, subscriptionId } });
  }

  async verifyWebhook(rawBody: string, signature: string) {
    return stripe.webhooks.constructEventAsync(rawBody, signature, WEBHOOK_SECRET);
  }
}

/** A Stripe subscription object, shaped as this API version sends it. */
export function subscriptionObject(p: {
  id: string;
  customer: string;
  status: string;
  userId?: string;
  trialEnd?: Date | null;
  periodEnd?: Date;
  cancelAtPeriodEnd?: boolean;
  paymentMethod?: string | null;
}) {
  const s = (d: Date | null | undefined) => (d ? Math.floor(d.getTime() / 1000) : null);
  return {
    id: p.id,
    object: "subscription",
    customer: p.customer,
    status: p.status,
    trial_end: s(p.trialEnd ?? null),
    cancel_at_period_end: p.cancelAtPeriodEnd ?? false,
    default_payment_method: p.paymentMethod ?? null,
    metadata: p.userId ? { user_id: p.userId, plan: "hosted" } : {},
    items: { object: "list", data: [{ id: "si_1", object: "subscription_item", current_period_end: s(p.periodEnd ?? new Date(Date.now() + 30 * 86_400_000)) }] },
  };
}

/** A webhook delivery as Stripe sends it: JSON body and a signature over it. */
export function signedEvent(type: string, object: unknown, opts: { id?: string; created?: number; livemode?: boolean; secret?: string } = {}): Request {
  const payload = JSON.stringify({
    id: opts.id ?? id("evt"),
    object: "event",
    type,
    api_version: "2026-11-18.endive",
    created: opts.created ?? Math.floor(Date.now() / 1000),
    livemode: opts.livemode ?? false,
    data: { object },
  });
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret: opts.secret ?? WEBHOOK_SECRET });
  return new Request("https://lessusage.test/api/stripe/webhook", { method: "POST", headers: { "stripe-signature": header, "content-type": "application/json" }, body: payload });
}
