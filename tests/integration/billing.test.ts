/**
 * Billing: the test-mode guard, checkout (no-refunds confirmation first),
 * cancel and resume, and Stripe's webhook (signatures, idempotency, event
 * order, and item 12's rule that only customer.subscription.deleted ends a
 * plan). Real Postgres; Stripe's API is a stand-in, its signature code is real.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  NO_REFUNDS_NOTICE,
  NO_REFUNDS_SUBMIT,
  SESSION_COOKIE,
  assertTestKey,
  createBillingRoutes,
  createLogger,
  createSession,
  createStripeGateway,
  refuseLiveStripeKeys,
} from "../../packages/core/src/index";
import { freshDb, type TestDb } from "../helpers/db";
import { createAccount, walletOf, type AccountSpec } from "../helpers/fixtures";
import { FakeGateway, signedEvent, subscriptionObject } from "../support/fake-billing";

const SITE = "https://lessusage.test";
let t: TestDb;
beforeAll(async () => {
  t = await freshDb();
});
afterAll(async () => {
  await t?.drop();
});

function setup() {
  const gateway = new FakeGateway();
  const lines: string[] = [];
  const billing = createBillingRoutes({ db: t.db, gateway, siteUrl: SITE, logger: createLogger({ write: (l) => lines.push(l) }), publishableKey: "pk_test_public" });
  return { gateway, billing, lines };
}

const meta = { requestId: "r1" };

async function signedIn(spec: AccountSpec = {}) {
  const a = await createAccount(t.db, spec);
  const token = await createSession(t.db, a.userId, { mfa: false });
  const post = (path: string, body: unknown = {}, headers: Record<string, string> = {}) =>
    new Request(`${SITE}${path}`, {
      method: "POST",
      headers: { cookie: `${SESSION_COOKIE}=${token}`, origin: SITE, "x-requested-with": "lessusage", "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  return { ...a, post };
}

async function hosted(userId: string) {
  const { rows } = await t.db.query<Record<string, any>>("SELECT * FROM subscriptions WHERE user_id = $1 AND plan = 'hosted'", [userId]);
  return rows[0]!;
}

describe("test mode only", () => {
  it("live Stripe keys are refused, and the error never prints the key", () => {
    for (const key of ["sk_live_abc123", "rk_live_abc123"]) {
      expect(() => assertTestKey(key)).toThrow(/test mode/);
      expect(() => createStripeGateway({ secretKey: key, webhookSecret: "whsec_x" })).toThrow(/test mode/);
      expect(() => refuseLiveStripeKeys({ STRIPE_SECRET_KEY: key })).toThrow(/live Stripe key/);
      try {
        assertTestKey(key);
      } catch (err) {
        expect(String(err)).not.toContain("abc123");
      }
    }
    expect(() => refuseLiveStripeKeys({ STRIPE_PUBLISHABLE_KEY: "pk_live_abc" })).toThrow(/live key/);
    expect(() => assertTestKey(undefined)).toThrow(/not set/);
    expect(() => assertTestKey("sk_something")).toThrow(/test key/);
    expect(assertTestKey("sk_test_abc")).toBe("sk_test_abc");
    expect(() => refuseLiveStripeKeys({ STRIPE_SECRET_KEY: "sk_test_abc", STRIPE_PUBLISHABLE_KEY: "pk_test_abc" })).not.toThrow();
  });

  it("the relay's own entry point refuses to start with a live key", async () => {
    vi.resetModules();
    const saved = { ...process.env };
    process.env.STRIPE_SECRET_KEY = "sk_live_not_allowed";
    process.env.LESSUSAGE_PHASE0_KEY_SHA256 = "0".repeat(64);
    delete process.env.LESSUSAGE_DATABASE_URL;
    const out: string[] = [];
    const spy = vi.spyOn(process.stdout, "write").mockImplementation((c: unknown) => (out.push(String(c)), true));
    try {
      const fn = (await import("../../netlify/functions/delegate.mts")).default;
      const res = await fn(new Request("http://relay.test/v1/delegate", { method: "POST", body: "{}" }), { requestId: "x" } as never);
      expect(res.status).toBe(500);
      expect(out.join("")).toContain("relay_misconfigured");
      expect(out.join("")).not.toContain("sk_live_not_allowed");
    } finally {
      spy.mockRestore();
      process.env = saved;
    }
  });

  it("an event from live mode is refused", async () => {
    const { billing } = setup();
    const res = await billing.webhook(signedEvent("customer.subscription.deleted", subscriptionObject({ id: "sub_live", customer: "cus_x", status: "canceled" }), { livemode: true }), meta);
    expect(res.status).toBe(400);
  });
});

describe("the no-refunds notice", () => {
  it("is worded as in the FAQ and Terms, and repeated on Stripe's form", () => {
    expect(NO_REFUNDS_NOTICE).toMatch(/^No refunds\. All subscription charges and pay-as-you-go usage are final once billed\./);
    expect(NO_REFUNDS_SUBMIT.length).toBeLessThanOrEqual(1200);
    expect(NO_REFUNDS_SUBMIT).toMatch(/No refunds/);
  });

  it("checkout can't start until the person confirms they've read it", async () => {
    const { billing, gateway } = setup();
    const u = await signedIn();
    for (const body of [{ purpose: "topup", amount_cents: 1000 }, { purpose: "topup", amount_cents: 1000, acknowledged: "yes" }]) {
      const res = await billing.checkout(u.post("/api/billing/checkout", body), meta);
      expect(res.status).toBe(400);
      expect(((await res.json()) as any).error.message).toMatch(/no-refunds notice/);
    }
    expect(gateway.checkouts).toHaveLength(0);
  });

  it("the confirmation time travels with the payment and into the audit log", async () => {
    const { billing, gateway } = setup();
    const u = await signedIn();
    const before = Date.now();
    const res = await billing.checkout(u.post("/api/billing/checkout", { purpose: "topup", amount_cents: 1000, acknowledged: true }), meta);
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.client_secret).toMatch(/^cs_test_/);
    expect(body.publishable_key).toBe("pk_test_public");
    const ack = Date.parse(gateway.checkouts[0]!.ackAt);
    expect(ack).toBeGreaterThanOrEqual(before - 5);
    const { rows } = await t.db.query<{ details: any }>("SELECT details FROM audit_log WHERE target_user_id = $1 AND action = 'billing.checkout_started'", [u.userId]);
    expect(rows[0]!.details.no_refunds_ack_at).toBe(gateway.checkouts[0]!.ackAt);
  });
});

describe("checkout", () => {
  it("only from our own pages, signed in", async () => {
    const { billing } = setup();
    const u = await signedIn();
    const ok = { purpose: "topup", amount_cents: 1000, acknowledged: true };
    expect((await billing.checkout(u.post("/api/billing/checkout", ok, { origin: "https://evil.test" }), meta)).status).toBe(403);
    expect((await billing.checkout(u.post("/api/billing/checkout", ok, { "x-requested-with": "" }), meta)).status).toBe(403);
    expect((await billing.checkout(u.post("/api/billing/checkout", ok, { cookie: "" }), meta)).status).toBe(401);
    expect((await billing.checkout(new Request(`${SITE}/api/billing/checkout`), meta)).status).toBe(405);
  });

  it("top-ups are between $5 and $500, in whole cents", async () => {
    const { billing, gateway } = setup();
    const u = await signedIn();
    for (const amount_cents of [499, 50_001, 10.5, "1000", null]) {
      const res = await billing.checkout(u.post("/api/billing/checkout", { purpose: "topup", amount_cents, acknowledged: true }), meta);
      expect(res.status, String(amount_cents)).toBe(400);
    }
    for (const amount_cents of [500, 50_000]) {
      expect((await billing.checkout(u.post("/api/billing/checkout", { purpose: "topup", amount_cents, acknowledged: true }), meta)).status).toBe(200);
    }
    // After paying, Stripe brings the person back to the page they came from.
    expect(gateway.checkouts.map((c) => c.returnUrl)).toEqual(Array(2).fill("https://lessusage.test/app/wallet.html?checkout={CHECKOUT_SESSION_ID}"));
  });

  it("adding a card to a trial creates the Stripe side of the trial once, ending on the same date", async () => {
    const { billing, gateway } = setup();
    const u = await signedIn({ plan: "trialing", trialDays: 80 });
    const localEnd = (await hosted(u.userId)).trial_ends_at as Date;
    for (let i = 0; i < 2; i++) {
      const res = await billing.checkout(u.post("/api/billing/checkout", { purpose: "card", acknowledged: true }), meta);
      expect(res.status).toBe(200);
    }
    const created = gateway.calls.filter((c) => c.op === "createTrialSubscription");
    expect(created).toHaveLength(1);
    expect((created[0]!.args as any).trialEnd.getTime()).toBe(localEnd.getTime());
    expect(gateway.calls.filter((c) => c.op === "createCustomer")).toHaveLength(1);
    const row = await hosted(u.userId);
    expect(row.stripe_subscription_id).toMatch(/^sub_/);
    expect(row.status).toBe("trialing");
    expect(gateway.checkouts.every((c) => c.purpose === "card" && "subscriptionId" in c && c.subscriptionId === row.stripe_subscription_id)).toBe(true);
  });

  it("starting a plan is refused while one is active", async () => {
    const { billing } = setup();
    const u = await signedIn({ plan: "trialing" });
    const res = await billing.checkout(u.post("/api/billing/checkout", { purpose: "plan", acknowledged: true }), meta);
    expect(res.status).toBe(409);
    const ended = await signedIn({ plan: "canceled" });
    expect((await billing.checkout(ended.post("/api/billing/checkout", { purpose: "plan", acknowledged: true }), meta)).status).toBe(200);
  });

  it("when Stripe is down, nothing is charged and the message says so", async () => {
    const { billing, gateway } = setup();
    const u = await signedIn();
    gateway.failNext = true;
    const res = await billing.checkout(u.post("/api/billing/checkout", { purpose: "topup", amount_cents: 1000, acknowledged: true }), meta);
    expect(res.status).toBe(502);
    expect(((await res.json()) as any).error.message).toMatch(/nothing was charged/);
  });
});

describe("cancel and resume", () => {
  it("cancel sets only the end-of-period flag; the status the relay checks is unchanged", async () => {
    const { billing, gateway } = setup();
    const u = await signedIn({ plan: "trialing" });
    const res = await billing.cancel(u.post("/api/billing/cancel"), meta);
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body).toMatchObject({ status: "trialing", cancel_at_period_end: true });
    expect(Date.parse(body.active_until)).toBeGreaterThan(Date.now());
    const row = await hosted(u.userId);
    expect(row.status).toBe("trialing");
    expect(row.cancel_at_period_end).toBe(true);
    expect(gateway.calls.find((c) => c.op === "setCancelAtPeriodEnd")!.args).toMatchObject({ cancel: true });

    expect((await billing.resume(u.post("/api/billing/resume"), meta)).status).toBe(200);
    expect((await hosted(u.userId)).cancel_at_period_end).toBe(false);
  });

  it("there's nothing to cancel once a plan has ended", async () => {
    const { billing } = setup();
    const u = await signedIn({ plan: "canceled" });
    expect((await billing.cancel(u.post("/api/billing/cancel"), meta)).status).toBe(409);
  });
});

describe("webhook", () => {
  async function linkedAccount(status = "active") {
    const u = await signedIn({ plan: status as AccountSpec["plan"], balanceMicros: 0 });
    const customer = `cus_${u.userId.slice(0, 8)}`;
    const sub = `sub_${u.userId.slice(0, 8)}`;
    await t.db.query("UPDATE users SET stripe_customer_id = $2 WHERE id = $1", [u.userId, customer]);
    await t.db.query("UPDATE subscriptions SET stripe_subscription_id = $2 WHERE user_id = $1", [u.userId, sub]);
    return { ...u, customer, sub };
  }

  it("rejects a missing or wrong signature, and a changed body", async () => {
    const { billing } = setup();
    const obj = subscriptionObject({ id: "sub_x", customer: "cus_x", status: "canceled" });
    const noSig = new Request(`${SITE}/api/stripe/webhook`, { method: "POST", body: "{}" });
    expect((await billing.webhook(noSig, meta)).status).toBe(400);
    expect((await billing.webhook(signedEvent("customer.subscription.deleted", obj, { secret: "whsec_wrong" }), meta)).status).toBe(400);
    const good = signedEvent("customer.subscription.deleted", obj);
    const tampered = new Request(good.url, { method: "POST", headers: good.headers, body: (await good.text()).replace("canceled", "active") });
    expect((await billing.webhook(tampered, meta)).status).toBe(400);
  });

  it("a top-up credits the wallet through the ledger, exactly once", async () => {
    const { billing } = setup();
    const u = await linkedAccount();
    const session = {
      id: `cs_test_${u.userId.slice(0, 8)}`,
      object: "checkout.session",
      mode: "payment",
      status: "complete",
      payment_status: "paid",
      amount_total: 1500,
      currency: "usd",
      customer: u.customer,
      metadata: { user_id: u.userId, purpose: "topup", no_refunds_ack_at: "2026-12-04T10:00:00.000Z" },
    };
    const evt = signedEvent("checkout.session.completed", session, { id: "evt_topup_1" });
    const first = await billing.webhook(evt, meta);
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ received: true, outcome: "credited" });
    // Stripe redelivers the same event (or it's resent from the Dashboard); and a second event
    // for the same session (async succeeded). Each is applied again and credits nothing more.
    const again = await billing.webhook(signedEvent("checkout.session.completed", session, { id: "evt_topup_1" }), meta);
    expect(await again.json()).toEqual({ received: true, outcome: "already_credited" });
    expect((await billing.webhook(signedEvent("checkout.session.async_payment_succeeded", session), meta)).status).toBe(200);
    expect(await walletOf(t.db, u.userId)).toEqual({ balance: 15_000_000, ledger: 15_000_000, openHolds: 0 });
    const { rows } = await t.db.query<{ details: any }>("SELECT details FROM audit_log WHERE target_user_id = $1 AND action = 'wallet.topup'", [u.userId]);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.details).toEqual({ amount_cents: 1500, no_refunds_ack_at: "2026-12-04T10:00:00.000Z" });
  });

  it("an unpaid checkout credits nothing", async () => {
    const { billing } = setup();
    const u = await linkedAccount();
    const session = { id: "cs_test_unpaid", object: "checkout.session", mode: "payment", payment_status: "unpaid", amount_total: 1500, currency: "usd", customer: u.customer, metadata: { user_id: u.userId, purpose: "topup" } };
    const res = await billing.webhook(signedEvent("checkout.session.completed", session), meta);
    expect(await res.json()).toEqual({ received: true, outcome: "not_paid" });
    expect((await walletOf(t.db, u.userId)).balance).toBe(0);
  });

  it("a card added in Checkout becomes the default for the customer and the subscription", async () => {
    const { billing, gateway } = setup();
    const u = await linkedAccount("trialing");
    const session = { id: "cs_test_card", object: "checkout.session", mode: "setup", status: "complete", setup_intent: "seti_1", customer: u.customer, metadata: { user_id: u.userId, purpose: "card", subscription_id: u.sub } };
    expect((await billing.webhook(signedEvent("checkout.session.completed", session), meta)).status).toBe(200);
    expect(gateway.calls.find((c) => c.op === "useSetupPaymentMethod")!.args).toEqual({ setupIntentId: "seti_1", customerId: u.customer, subscriptionId: u.sub });
    // The console stops asking for a card.
    expect((await hosted(u.userId)).has_payment_method).toBe(true);
  });

  it("whether a card is on file follows Stripe's subscription", async () => {
    const { billing } = setup();
    const u = await linkedAccount("trialing");
    expect((await hosted(u.userId)).has_payment_method).toBe(false);
    const trialEnd = new Date(Date.now() + 60 * 86_400_000);
    await billing.webhook(signedEvent("customer.subscription.updated", subscriptionObject({ id: u.sub, customer: u.customer, status: "trialing", trialEnd, paymentMethod: "pm_card_visa" })), meta);
    expect((await hosted(u.userId)).has_payment_method).toBe(true);
  });

  it("subscription changes are mirrored: dates and the cancel flag", async () => {
    const { billing } = setup();
    const u = await linkedAccount();
    const periodEnd = new Date(Date.now() + 25 * 86_400_000);
    await billing.webhook(signedEvent("customer.subscription.updated", subscriptionObject({ id: u.sub, customer: u.customer, status: "active", periodEnd, cancelAtPeriodEnd: true })), meta);
    const row = await hosted(u.userId);
    expect(row.status).toBe("active");
    expect(row.cancel_at_period_end).toBe(true);
    expect(Math.abs(row.current_period_end.getTime() - periodEnd.getTime())).toBeLessThan(1000);
  });

  it("item 12: only customer.subscription.deleted ends a plan", async () => {
    const { billing } = setup();
    const u = await linkedAccount();
    // Stripe may report "canceled" in an updated event; it is not applied.
    await billing.webhook(signedEvent("customer.subscription.updated", subscriptionObject({ id: u.sub, customer: u.customer, status: "canceled", cancelAtPeriodEnd: true })), meta);
    expect((await hosted(u.userId)).status).toBe("active");
    await billing.webhook(signedEvent("customer.subscription.deleted", subscriptionObject({ id: u.sub, customer: u.customer, status: "canceled" })), meta);
    expect((await hosted(u.userId)).status).toBe("canceled");
    const { rows } = await t.db.query("SELECT 1 FROM audit_log WHERE target_user_id = $1 AND action = 'plan.ended'", [u.userId]);
    expect(rows).toHaveLength(1);
  });

  it("an ended plan stays ended, even if an older event arrives late", async () => {
    const { billing } = setup();
    const u = await linkedAccount();
    const now = Math.floor(Date.now() / 1000);
    await billing.webhook(signedEvent("customer.subscription.deleted", subscriptionObject({ id: u.sub, customer: u.customer, status: "canceled" }), { created: now }), meta);
    await billing.webhook(signedEvent("customer.subscription.updated", subscriptionObject({ id: u.sub, customer: u.customer, status: "active" }), { created: now - 60 }), meta);
    expect((await hosted(u.userId)).status).toBe("canceled");
  });

  it("an older event can't undo a newer one", async () => {
    const { billing } = setup();
    const u = await linkedAccount();
    const now = Math.floor(Date.now() / 1000);
    await billing.webhook(signedEvent("customer.subscription.updated", subscriptionObject({ id: u.sub, customer: u.customer, status: "past_due" }), { created: now }), meta);
    await billing.webhook(signedEvent("customer.subscription.updated", subscriptionObject({ id: u.sub, customer: u.customer, status: "active" }), { created: now - 30 }), meta);
    expect((await hosted(u.userId)).status).toBe("past_due");
  });

  it("the end of an old subscription doesn't end a newer one", async () => {
    const { billing } = setup();
    const u = await linkedAccount();
    await billing.webhook(signedEvent("customer.subscription.deleted", subscriptionObject({ id: "sub_some_older_one", customer: u.customer, status: "canceled", userId: u.userId })), meta);
    expect((await hosted(u.userId)).status).toBe("active");
  });

  it("restarting after a plan ended: the new subscription replaces the ended one", async () => {
    const { billing } = setup();
    const u = await linkedAccount();
    await billing.webhook(signedEvent("customer.subscription.deleted", subscriptionObject({ id: u.sub, customer: u.customer, status: "canceled" })), meta);
    await billing.webhook(signedEvent("customer.subscription.created", subscriptionObject({ id: "sub_restarted", customer: u.customer, status: "active", userId: u.userId })), meta);
    const row = await hosted(u.userId);
    expect(row).toMatchObject({ status: "active", stripe_subscription_id: "sub_restarted", cancel_at_period_end: false });
  });

  it("a paid invoice is recorded for Spend This Period; a failed one marks the plan past due", async () => {
    const { billing } = setup();
    const u = await linkedAccount();
    const now = Math.floor(Date.now() / 1000);
    const invoice = { id: `in_${u.userId.slice(0, 8)}`, object: "invoice", customer: u.customer, amount_paid: 200, currency: "usd", period_start: now - 86_400, period_end: now, status_transitions: { paid_at: now }, parent: { type: "subscription_details", subscription_details: { subscription: u.sub } } };
    await billing.webhook(signedEvent("invoice.paid", invoice), meta);
    await billing.webhook(signedEvent("invoice.paid", invoice), meta);
    const { rows } = await t.db.query<{ amount_micros: string }>("SELECT amount_micros FROM invoices WHERE user_id = $1", [u.userId]);
    expect(rows.map((r) => Number(r.amount_micros))).toEqual([2_000_000]);
    await billing.webhook(signedEvent("invoice.payment_failed", { ...invoice, id: "in_failed", amount_paid: 0 }), meta);
    expect((await hosted(u.userId)).status).toBe("past_due");
  });

  it("each event is applied once, even when delivered twice", async () => {
    const { billing } = setup();
    const u = await linkedAccount();
    const evt = () => signedEvent("customer.subscription.deleted", subscriptionObject({ id: u.sub, customer: u.customer, status: "canceled" }), { id: `evt_once_${u.sub}` });
    const first = await billing.webhook(evt(), meta);
    const second = await billing.webhook(evt(), meta);
    expect(first.status).toBe(200);
    expect(await second.json()).toEqual({ received: true, duplicate: true, outcome: "duplicate" });
    const { rows } = await t.db.query("SELECT 1 FROM audit_log WHERE target_user_id = $1 AND action = 'plan.ended'", [u.userId]);
    expect(rows).toHaveLength(1);
  });
});
