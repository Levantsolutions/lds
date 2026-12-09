/**
 * Stripe, in TEST MODE ONLY.
 *
 * Every Stripe client is created through `createStripeGateway`, which refuses
 * any key that isn't a test key. Switching to live keys needs the owner's
 * explicit go-ahead, every time; this guard is what makes that enforceable,
 * and a test asserts it.
 *
 * The rest of the code talks to Stripe only through the small `BillingGateway`
 * interface, so it can be tested without a network.
 */
import Stripe from "stripe";

/** The no-refunds policy, worded as in the FAQ and Terms §8. Shown in full before any payment field. */
export const NO_REFUNDS_NOTICE =
  "No refunds. All subscription charges and pay-as-you-go usage are final once billed. Usage can't be refunded because the AI provider's cost is incurred the instant a request completes.";
/** Added after the notice while there is a free trial; {trial_adj} follows the trial length set on the admin area. */
export const NO_REFUNDS_TRIAL_NOTE = "If you're not sure yet, the {trial_adj} free trial costs nothing, and you can cancel any time before it ends.";

/** Repeated on Stripe's own form, beside the pay button (Stripe allows 1,200 characters). */
export const NO_REFUNDS_SUBMIT = "No refunds: subscription charges and prepaid credit are final once paid, as stated above and in the Less Usage Terms.";

export const PRICE_LOOKUP = { hosted: "lessusage_hosted_monthly", self_host: "lessusage_selfhost_monthly" } as const;
export const TOPUP_MIN_CENTS = 500;
export const TOPUP_MAX_CENTS = 50_000;

/** Throws unless the key is a Stripe test key. Never prints the key. */
export function assertTestKey(key: string | undefined): string {
  if (!key) throw new Error("STRIPE_SECRET_KEY is not set");
  if (/^(sk|rk)_live_/.test(key)) {
    throw new Error("Refusing a live Stripe key: Less Usage runs Stripe in test mode until the owner approves live keys.");
  }
  if (!/^(sk|rk)_test_/.test(key)) throw new Error("STRIPE_SECRET_KEY must be a Stripe test key (sk_test_ or rk_test_).");
  return key;
}

/**
 * For every server entry point, whether or not it uses Stripe: refuse to start
 * when a live Stripe key is configured anywhere in the environment.
 */
export function refuseLiveStripeKeys(env: Record<string, string | undefined> = process.env): void {
  for (const name of ["STRIPE_SECRET_KEY", "STRIPE_RESTRICTED_KEY"]) {
    if (/^(sk|rk)_live_/.test(env[name] ?? "")) {
      throw new Error(`Refusing to start: ${name} is a live Stripe key. Less Usage runs Stripe in test mode until the owner approves live keys.`);
    }
  }
  if (/^pk_live_/.test(env.STRIPE_PUBLISHABLE_KEY ?? "")) throw new Error("Refusing to start: STRIPE_PUBLISHABLE_KEY is a live key.");
}

export type Plan = "hosted" | "self_host";

export interface SubscriptionSnapshot {
  id: string;
  customerId: string;
  status: string;
  trialEnd: Date | null;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  /** A card is set to pay this subscription when the trial or period ends. */
  hasPaymentMethod: boolean;
  userId: string | null;
  plan: Plan | null;
  /** Which of the owner's plans (admin area → Plans) this subscription is for. */
  pricePlan?: string | null;
}

export type CheckoutRequest = {
  customerId: string;
  userId: string;
  /** When the person ticked "I've read the no-refunds notice" (ISO time). */
  ackAt: string;
  returnUrl: string;
} & (
  | { purpose: "card"; subscriptionId: string }
  | { purpose: "plan"; pricePlan?: { id: string; lookupKey: string; trialDays: number } }
  | { purpose: "selfhost" }
  | { purpose: "topup"; amountCents: number }
);

/** One of the owner's plans, as Stripe needs it: its id and its price's lookup key. */
export interface StripePlanRef {
  id: string;
  lookupKey: string;
}

export interface BillingGateway {
  createCustomer(userId: string, email: string): Promise<string>;
  createTrialSubscription(customerId: string, userId: string, trialEnd: Date, plan?: StripePlanRef): Promise<SubscriptionSnapshot>;
  createCheckoutSession(r: CheckoutRequest): Promise<{ id: string; clientSecret: string }>;
  setCancelAtPeriodEnd(subscriptionId: string, cancel: boolean): Promise<SubscriptionSnapshot>;
  createPortalSession(customerId: string, returnUrl: string): Promise<string>;
  /** After a card was added in Checkout: make it the default for the customer and the subscription. */
  useSetupPaymentMethod(setupIntentId: string, customerId: string, subscriptionId: string | null): Promise<void>;
  /** Verifies the signature against the raw body and returns the event. Throws on a bad signature. */
  verifyWebhook(rawBody: string, signature: string): Promise<Stripe.Event>;
}

const toDate = (s: number | null | undefined) => (s ? new Date(s * 1000) : null);

export function snapshotOf(sub: Stripe.Subscription): SubscriptionSnapshot {
  const plan = sub.metadata?.plan;
  return {
    id: sub.id,
    customerId: typeof sub.customer === "string" ? sub.customer : sub.customer.id,
    status: sub.status,
    trialEnd: toDate(sub.trial_end),
    // Since API 2025-03-31 the period lives on the subscription items.
    currentPeriodEnd: toDate(sub.items?.data?.[0]?.current_period_end),
    cancelAtPeriodEnd: sub.cancel_at_period_end,
    hasPaymentMethod: Boolean(sub.default_payment_method),
    userId: sub.metadata?.user_id || null,
    plan: plan === "hosted" || plan === "self_host" ? plan : null,
    pricePlan: /^[a-z0-9][a-z0-9-]{1,31}$/.test(sub.metadata?.price_plan ?? "") ? sub.metadata!.price_plan! : null,
  };
}

export interface StripeGatewayConfig {
  secretKey: string | undefined;
  webhookSecret: string | undefined;
  /** Ask for Terms acceptance on Stripe's form. Needs the Terms URL set in Stripe's Checkout settings first. */
  termsConsent?: boolean;
}

export function createStripeGateway(cfg: StripeGatewayConfig): BillingGateway {
  const stripe = new Stripe(assertTestKey(cfg.secretKey), { maxNetworkRetries: 2, timeout: 15_000 });
  const webhookSecret = cfg.webhookSecret ?? "";
  // Cached for a few minutes: the owner can change the plan price from the admin area.
  const prices = new Map<string, { id: string; at: number }>();

  async function priceId(planOrKey: Plan | string): Promise<string> {
    const key = planOrKey === "hosted" || planOrKey === "self_host" ? PRICE_LOOKUP[planOrKey] : planOrKey;
    const cached = prices.get(key);
    if (cached && Date.now() - cached.at < 5 * 60_000) return cached.id;
    const { data } = await stripe.prices.list({ lookup_keys: [key], active: true, limit: 1 });
    const id = data[0]?.id;
    if (!id) throw new Error(`No active Stripe price with lookup key ${key}; run npm run stripe:setup`);
    prices.set(key, { id, at: Date.now() });
    return id;
  }

  let portalConfig: string | null = null;
  async function portalConfigId(): Promise<string | null> {
    if (portalConfig) return portalConfig;
    const { data } = await stripe.billingPortal.configurations.list({ active: true, limit: 100 });
    portalConfig = data.find((c) => c.metadata?.lessusage === "1")?.id ?? null;
    return portalConfig;
  }

  return {
    async createCustomer(userId, email) {
      const c = await stripe.customers.create({ email, metadata: { user_id: userId } }, { idempotencyKey: `customer:${userId}` });
      return c.id;
    },

    async createTrialSubscription(customerId, userId, trialEnd, plan) {
      const sub = await stripe.subscriptions.create(
        {
          customer: customerId,
          items: [{ price: await priceId(plan?.lookupKey ?? "hosted") }],
          trial_end: Math.floor(trialEnd.getTime() / 1000),
          // No card yet: if none is added before the trial ends, Stripe ends the subscription.
          trial_settings: { end_behavior: { missing_payment_method: "cancel" } },
          payment_settings: { save_default_payment_method: "on_subscription" },
          metadata: { user_id: userId, plan: "hosted", ...(plan ? { price_plan: plan.id } : {}) },
        },
        { idempotencyKey: `trial:${userId}` },
      );
      return snapshotOf(sub);
    },

    async createCheckoutSession(r) {
      const metadata = { user_id: r.userId, purpose: r.purpose, no_refunds_ack_at: r.ackAt };
      const common: Stripe.Checkout.SessionCreateParams = {
        ui_mode: "embedded_page",
        customer: r.customerId,
        return_url: r.returnUrl,
        metadata,
        custom_text: { submit: { message: NO_REFUNDS_SUBMIT } },
        ...(cfg.termsConsent ? { consent_collection: { terms_of_service: "required" } } : {}),
      };
      let params: Stripe.Checkout.SessionCreateParams;
      if (r.purpose === "card") {
        params = {
          ...common,
          metadata: { ...metadata, subscription_id: r.subscriptionId },
          mode: "setup",
          currency: "usd",
          allowed_payment_method_types: ["card"],
          setup_intent_data: { metadata: { ...metadata, subscription_id: r.subscriptionId } },
        };
      } else if (r.purpose === "plan" && r.pricePlan) {
        const p = r.pricePlan;
        params = {
          ...common,
          metadata: { ...metadata, price_plan: p.id },
          mode: "subscription",
          line_items: [{ price: await priceId(p.lookupKey), quantity: 1 }],
          subscription_data: {
            metadata: { user_id: r.userId, plan: "hosted", price_plan: p.id },
            ...(p.trialDays > 0 ? { trial_period_days: p.trialDays } : {}),
          },
        };
      } else if (r.purpose === "plan" || r.purpose === "selfhost") {
        const plan = r.purpose === "plan" ? "hosted" : "self_host";
        params = {
          ...common,
          mode: "subscription",
          line_items: [{ price: await priceId(plan), quantity: 1 }],
          subscription_data: { metadata: { user_id: r.userId, plan } },
        };
      } else {
        params = {
          ...common,
          mode: "payment",
          allowed_payment_method_types: ["card"],
          line_items: [
            {
              quantity: 1,
              price_data: { currency: "usd", unit_amount: r.amountCents, product_data: { name: "Less Usage prepaid credit" } },
            },
          ],
          payment_intent_data: { metadata },
          metadata: { ...metadata, amount_cents: String(r.amountCents) },
        };
      }
      const s = await stripe.checkout.sessions.create(params);
      if (!s.client_secret) throw new Error("Stripe returned no client secret");
      return { id: s.id, clientSecret: s.client_secret };
    },

    async setCancelAtPeriodEnd(subscriptionId, cancel) {
      return snapshotOf(await stripe.subscriptions.update(subscriptionId, { cancel_at_period_end: cancel }));
    },

    async createPortalSession(customerId, returnUrl) {
      // Our own portal settings (made by stripe:setup), never the account's default: a Stripe
      // account can be shared with other products, whose default may differ.
      const configuration = await portalConfigId();
      const s = await stripe.billingPortal.sessions.create({ customer: customerId, return_url: returnUrl, ...(configuration ? { configuration } : {}) });
      return s.url;
    },

    async useSetupPaymentMethod(setupIntentId, customerId, subscriptionId) {
      const si = await stripe.setupIntents.retrieve(setupIntentId);
      const pm = typeof si.payment_method === "string" ? si.payment_method : si.payment_method?.id;
      if (!pm) throw new Error("The setup intent has no payment method");
      await stripe.customers.update(customerId, { invoice_settings: { default_payment_method: pm } });
      if (subscriptionId) await stripe.subscriptions.update(subscriptionId, { default_payment_method: pm });
    },

    async verifyWebhook(rawBody, signature) {
      if (!/^whsec_/.test(webhookSecret)) throw new Error("STRIPE_WEBHOOK_SECRET is not set");
      return stripe.webhooks.constructEventAsync(rawBody, signature, webhookSecret);
    },
  };
}
