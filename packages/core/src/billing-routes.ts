/**
 * Billing for the console, and Stripe's webhook.
 *
 *   POST /api/billing/checkout  → an Embedded Checkout session (card, plan or top-up)
 *   POST /api/billing/cancel    → cancel at the end of the period (nothing bills again)
 *   POST /api/billing/resume    → undo that, before the period ends
 *   POST /api/billing/portal    → Stripe's Customer Portal (invoices, payment methods)
 *   POST /api/stripe/webhook    ← Stripe
 *
 * Cancellation (item 12): cancelling sets Stripe's cancel_at_period_end and
 * records only that flag. The plan's status, which the relay checks on every
 * request, changes to canceled only when Stripe's customer.subscription.deleted
 * webhook arrives at the end of the period. No other event can set it.
 *
 * Checkout requires the person to have confirmed the no-refunds notice; the
 * time they did so is stored on the Stripe session and in the audit log.
 */
import type Stripe from "stripe";
import { apiError, requirePost } from "./api";
import { TOPUP_MAX_CENTS, TOPUP_MIN_CENTS, snapshotOf, type BillingGateway, type SubscriptionSnapshot } from "./billing";
import type { Db, Queryable } from "./db";
import { defaultPlan, planLookupKey, type PlanSettings } from "./plans";
import { loadPricing } from "./pricing-settings";
import { json, readBodyLimited } from "./http";
import type { LogFields, Logger } from "./logger";
import type { Session } from "./sessions";

const LIVE = new Set(["trialing", "active", "past_due"]);
const STATUSES = new Set(["trialing", "active", "past_due", "unpaid", "canceled", "incomplete", "incomplete_expired", "paused"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface BillingDeps {
  db: Db;
  gateway: BillingGateway;
  siteUrl: string;
  logger: Logger;
  /** Stripe's publishable key (public by design), returned to the checkout page. */
  publishableKey: string;
  /** The owner's plans and charging switch (admin area → Plans). Not given: one plan, always charged (tests). */
  plans?: () => Promise<PlanSettings>;
}

interface HostedRow {
  id: string;
  status: string;
  stripe_subscription_id: string | null;
  trial_ends_at: Date | null;
  current_period_end: Date | null;
  cancel_at_period_end: boolean;
}

export function createBillingRoutes(deps: BillingDeps) {
  const { db, gateway, siteUrl, logger } = deps;

  async function hostedRow(userId: string): Promise<HostedRow | null> {
    const { rows } = await db.query<HostedRow>(
      "SELECT id, status, stripe_subscription_id, trial_ends_at, current_period_end, cancel_at_period_end FROM subscriptions WHERE user_id = $1 AND plan = 'hosted'",
      [userId],
    );
    return rows[0] ?? null;
  }

  async function ensureCustomer(userId: string): Promise<string> {
    const { rows } = await db.query<{ email: string; stripe_customer_id: string | null }>("SELECT email, stripe_customer_id FROM users WHERE id = $1", [userId]);
    const user = rows[0];
    if (!user) throw new Error("no such user");
    if (user.stripe_customer_id) return user.stripe_customer_id;
    const id = await gateway.createCustomer(userId, user.email); // idempotent per user
    await db.query("UPDATE users SET stripe_customer_id = $2, updated_at = now() WHERE id = $1 AND stripe_customer_id IS NULL", [userId, id]);
    const again = await db.query<{ stripe_customer_id: string }>("SELECT stripe_customer_id FROM users WHERE id = $1", [userId]);
    return again.rows[0]!.stripe_customer_id;
  }

  /**
   * The free trial starts in our database at sign-up. This creates its Stripe
   * side (customer, and a cardless subscription ending on the same date), so
   * Stripe sends the trial-ending emails and ends it if no card is added.
   * Safe to call repeatedly; it does nothing once done.
   */
  async function ensureStripeTrial(userId: string): Promise<{ customerId: string; row: HostedRow | null }> {
    const customerId = await ensureCustomer(userId);
    const row = await hostedRow(userId);
    if (row && !row.stripe_subscription_id && row.status === "trialing" && row.trial_ends_at && row.trial_ends_at.getTime() > Date.now() + 60_000) {
      const first = deps.plans ? defaultPlan(await deps.plans()) : null;
      const snap = await gateway.createTrialSubscription(customerId, userId, row.trial_ends_at, first ? { id: first.id, lookupKey: planLookupKey(first.id) } : undefined);
      await db.query(
        `UPDATE subscriptions SET stripe_subscription_id = $2, trial_ends_at = COALESCE($3, trial_ends_at), current_period_end = $4, updated_at = now()
          WHERE id = $1 AND stripe_subscription_id IS NULL`,
        [row.id, snap.id, snap.trialEnd, snap.currentPeriodEnd],
      );
      if (snap.pricePlan) await db.query("UPDATE subscriptions SET price_plan = $2 WHERE id = $1", [row.id, snap.pricePlan]);
      return { customerId, row: await hostedRow(userId) };
    }
    return { customerId, row };
  }

  async function guarded(req: Request, meta: { requestId: string }, action: string, fn: (s: Session) => Promise<Response>): Promise<Response> {
    const log: LogFields = { request_id: meta.requestId, error_code: null };
    try {
      const s = await requirePost(db, req, siteUrl);
      if (s instanceof Response) {
        log.status = s.status;
        return s;
      }
      log.user_id = s.userId;
      const res = await fn(s);
      log.status = res.status;
      return res;
    } catch {
      log.status = 502;
      log.error_code = `${action}_failed`;
      return apiError(502, "billing_unavailable", "Payments are unavailable right now, so nothing was charged. Please try again in a few minutes.");
    } finally {
      logger.log("auth", log);
    }
  }

  async function audit(q: Queryable, userId: string, action: string, details: Record<string, unknown> = {}) {
    await q.query("INSERT INTO audit_log (actor_user_id, action, target_user_id, details) VALUES ($1, $2, $1, $3)", [userId, action, JSON.stringify(details)]);
  }

  // Console endpoints ------------------------------------------------------------

  async function checkout(req: Request, meta: { requestId: string }): Promise<Response> {
    return guarded(req, meta, "checkout", async (s) => {
      let body: { purpose?: unknown; amount_cents?: unknown; acknowledged?: unknown; plan_id?: unknown };
      try {
        body = JSON.parse(await readBodyLimited(req, 4_096));
      } catch {
        return apiError(400, "invalid_request", "Something was wrong with that request. Please reload the page and try again.");
      }
      if (body.acknowledged !== true) {
        return apiError(400, "acknowledgement_required", "Please tick the box to confirm you've read the no-refunds notice.");
      }
      const ackAt = new Date().toISOString();
      const returnPage = body.purpose === "topup" ? "wallet" : body.purpose === "selfhost" ? "selfhost" : "billing";
      const returnUrl = `${siteUrl}/app/${returnPage}.html?checkout={CHECKOUT_SESSION_ID}`;

      let session: { id: string; clientSecret: string };
      if (body.purpose === "topup") {
        const cents = body.amount_cents;
        // Limits from the admin area's Pricing & promotions page.
        const p = await loadPricing(db);
        const min = p.topup_min_cents ?? TOPUP_MIN_CENTS;
        const max = p.topup_max_cents ?? TOPUP_MAX_CENTS;
        if (typeof cents !== "number" || !Number.isInteger(cents) || cents < min || cents > max) {
          return apiError(400, "invalid_amount", `Choose an amount between $${(min / 100).toFixed(2)} and $${(max / 100).toFixed(2)}, in whole cents.`);
        }
        const customerId = await ensureCustomer(s.userId);
        session = await gateway.createCheckoutSession({ purpose: "topup", amountCents: cents, customerId, userId: s.userId, ackAt, returnUrl });
      } else if (body.purpose === "card") {
        const { customerId, row } = await ensureStripeTrial(s.userId);
        if (!row?.stripe_subscription_id || !LIVE.has(row.status)) {
          return apiError(409, "no_plan", "Your plan has ended, so there's no plan to add a card to. Start a new plan instead.");
        }
        session = await gateway.createCheckoutSession({ purpose: "card", subscriptionId: row.stripe_subscription_id, customerId, userId: s.userId, ackAt, returnUrl });
      } else if (body.purpose === "plan") {
        const row = await hostedRow(s.userId);
        if (row && LIVE.has(row.status) && !(row.status === "trialing" && row.trial_ends_at && row.trial_ends_at.getTime() <= Date.now())) {
          return apiError(409, "plan_active", "Your plan is already active. To keep it going after the trial, add a card instead.");
        }
        let pricePlan: { id: string; lookupKey: string; trialDays: number } | undefined;
        if (deps.plans) {
          const settings = await deps.plans();
          if (!settings.charging) return apiError(409, "free_now", "Less Usage is free right now, so there's no plan to buy.");
          const chosen = typeof body.plan_id === "string" ? settings.plans.find((p) => p.active && p.id === body.plan_id) : defaultPlan(settings);
          if (!chosen) return apiError(400, "unknown_plan", "That plan isn't offered any more. Please reload the page and choose again.");
          // A plan's free trial is for someone who has never had a plan.
          pricePlan = { id: chosen.id, lookupKey: planLookupKey(chosen.id), trialDays: row ? 0 : chosen.trial_days };
        }
        const customerId = await ensureCustomer(s.userId);
        session = await gateway.createCheckoutSession({ purpose: "plan", pricePlan, customerId, userId: s.userId, ackAt, returnUrl });
      } else if (body.purpose === "selfhost") {
        const { rows } = await db.query<{ status: string }>("SELECT status FROM subscriptions WHERE user_id = $1 AND plan = 'self_host'", [s.userId]);
        if (rows[0] && LIVE.has(rows[0].status)) return apiError(409, "plan_active", "Your Self-host plan is already active.");
        const customerId = await ensureCustomer(s.userId);
        session = await gateway.createCheckoutSession({ purpose: "selfhost", customerId, userId: s.userId, ackAt, returnUrl });
      } else {
        return apiError(400, "invalid_request", "Something was wrong with that request. Please reload the page and try again.");
      }
      await audit(db, s.userId, "billing.checkout_started", { purpose: body.purpose, plan_id: typeof body.plan_id === "string" ? body.plan_id.slice(0, 40) : null, no_refunds_ack_at: ackAt });
      return json(200, { client_secret: session.clientSecret, publishable_key: deps.publishableKey });
    });
  }

  async function setCancel(req: Request, meta: { requestId: string }, cancel: boolean): Promise<Response> {
    return guarded(req, meta, cancel ? "cancel" : "resume", async (s) => {
      const { row } = await ensureStripeTrial(s.userId);
      if (!row?.stripe_subscription_id || !LIVE.has(row.status)) {
        return apiError(409, "no_plan", "Your plan has already ended, so there's nothing to cancel.");
      }
      const snap = await gateway.setCancelAtPeriodEnd(row.stripe_subscription_id, cancel);
      // Only the flag and the date. The status stays as it is until Stripe ends the subscription.
      await db.query("UPDATE subscriptions SET cancel_at_period_end = $2, current_period_end = COALESCE($3, current_period_end), updated_at = now() WHERE id = $1", [
        row.id,
        snap.cancelAtPeriodEnd,
        snap.currentPeriodEnd,
      ]);
      await audit(db, s.userId, cancel ? "plan.cancel" : "plan.resume");
      const until = row.status === "trialing" ? (snap.trialEnd ?? row.trial_ends_at) : (snap.currentPeriodEnd ?? row.current_period_end);
      return json(200, { status: row.status, cancel_at_period_end: snap.cancelAtPeriodEnd, active_until: until?.toISOString() ?? null });
    });
  }

  async function portal(req: Request, meta: { requestId: string }): Promise<Response> {
    return guarded(req, meta, "portal", async (s) => {
      const customerId = await ensureCustomer(s.userId);
      return json(200, { url: await gateway.createPortalSession(customerId, `${siteUrl}/app/billing.html`) });
    });
  }

  // Webhook ----------------------------------------------------------------------

  async function userFor(q: Queryable, metadataUserId: string | null | undefined, customerId: string | null): Promise<string | null> {
    if (metadataUserId && UUID.test(metadataUserId)) {
      const { rows } = await q.query<{ id: string }>("SELECT id FROM users WHERE id = $1", [metadataUserId]);
      if (rows[0]) return rows[0].id;
    }
    if (customerId) {
      const { rows } = await q.query<{ id: string }>("SELECT id FROM users WHERE stripe_customer_id = $1", [customerId]);
      if (rows[0]) return rows[0].id;
    }
    return null;
  }

  async function applySubscription(snap: SubscriptionSnapshot, eventAt: Date, deleted: boolean): Promise<string> {
    return db.tx(async (q) => {
      const userId = await userFor(q, snap.userId, snap.customerId);
      if (!userId) return "unknown_customer";
      const plan = snap.plan ?? "hosted";
      const { rows } = await q.query<HostedRow & { stripe_event_at: Date | null }>(
        "SELECT id, status, stripe_subscription_id, trial_ends_at, current_period_end, cancel_at_period_end, stripe_event_at FROM subscriptions WHERE user_id = $1 AND plan = $2 FOR UPDATE",
        [userId, plan],
      );
      const row = rows[0];
      if (row) {
        const same = row.stripe_subscription_id === snap.id;
        if (!same && row.stripe_subscription_id) {
          // A different subscription than the one on file: only a replacement for one that has ended.
          if (deleted) return "other_subscription_ended";
          if (row.status !== "canceled" && row.status !== "incomplete_expired") return "conflict_ignored";
        }
        if (same && row.status === "canceled") return "already_ended"; // ended is final
        if (same && !deleted && row.stripe_event_at && eventAt < row.stripe_event_at) return "stale_ignored";
      }
      // Item 12: only customer.subscription.deleted ends a plan. A "canceled" status in any
      // other event is not applied; the deleted event follows.
      let status = deleted ? "canceled" : snap.status;
      if (!deleted && (status === "canceled" || !STATUSES.has(status))) status = row?.status ?? "incomplete";
      const params = [snap.id, status, snap.trialEnd, snap.currentPeriodEnd, deleted ? false : snap.cancelAtPeriodEnd, eventAt, snap.hasPaymentMethod];
      if (row) {
        await q.query(
          `UPDATE subscriptions SET stripe_subscription_id = $1, status = $2, trial_ends_at = $3, current_period_end = $4, cancel_at_period_end = $5,
             stripe_event_at = GREATEST(COALESCE(stripe_event_at, $6), $6), has_payment_method = $7, updated_at = now() WHERE id = $8`,
          [...params, row.id],
        );
        if (snap.pricePlan) await q.query("UPDATE subscriptions SET price_plan = $2 WHERE id = $1", [row.id, snap.pricePlan]);
      } else {
        await q.query(
          `INSERT INTO subscriptions (stripe_subscription_id, status, trial_ends_at, current_period_end, cancel_at_period_end, stripe_event_at, has_payment_method, user_id, plan, price_plan)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [...params, userId, plan, snap.pricePlan ?? null],
        );
      }
      if (deleted) await audit(q, userId, "plan.ended", { plan });
      return deleted ? "ended" : "mirrored";
    });
  }

  async function creditTopup(s: Stripe.Checkout.Session): Promise<string> {
    if (s.payment_status !== "paid" || !s.amount_total || (s.currency ?? "usd") !== "usd") return "not_paid";
    return db.tx(async (q) => {
      const userId = await userFor(q, s.metadata?.user_id, typeof s.customer === "string" ? s.customer : (s.customer?.id ?? null));
      if (!userId) return "unknown_customer";
      const micros = s.amount_total! * 10_000;
      const { rows } = await q.query("INSERT INTO credits (user_id, delta_micros, kind, ref) VALUES ($1, $2, 'topup', $3) ON CONFLICT (kind, ref) DO NOTHING RETURNING id", [
        userId,
        micros,
        s.id,
      ]);
      if (rows.length === 0) return "already_credited";
      await q.query("INSERT INTO wallets (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING", [userId]);
      await q.query("UPDATE wallets SET balance_micros = balance_micros + $2, updated_at = now() WHERE user_id = $1", [userId, micros]);
      await audit(q, userId, "wallet.topup", { amount_cents: s.amount_total, no_refunds_ack_at: s.metadata?.no_refunds_ack_at ?? null });
      return "credited";
    });
  }

  function isTopup(event: Stripe.Event): boolean {
    return (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") && event.data.object.metadata?.purpose === "topup";
  }

  async function applyEvent(event: Stripe.Event): Promise<string> {
    const at = new Date(event.created * 1000);
    switch (event.type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded": {
        const s = event.data.object;
        const purpose = s.metadata?.purpose;
        if (purpose === "topup") return creditTopup(s);
        if (purpose === "card" && s.status === "complete") {
          const customer = typeof s.customer === "string" ? s.customer : s.customer?.id;
          const intent = typeof s.setup_intent === "string" ? s.setup_intent : s.setup_intent?.id;
          if (!customer || !intent) return "incomplete";
          const subId = s.metadata?.subscription_id || null;
          await gateway.useSetupPaymentMethod(intent, customer, subId);
          const userId = await userFor(db, s.metadata?.user_id, customer);
          // Stripe's own "updated" event says the same; this shows it in the console straight away.
          if (userId && subId) await db.query("UPDATE subscriptions SET has_payment_method = true, updated_at = now() WHERE user_id = $1 AND stripe_subscription_id = $2", [userId, subId]);
          if (userId) await audit(db, userId, "billing.card_added", { no_refunds_ack_at: s.metadata?.no_refunds_ack_at ?? null });
          return "card_added";
        }
        return "ignored";
      }
      case "customer.subscription.created":
      case "customer.subscription.updated":
        return applySubscription(snapshotOf(event.data.object), at, false);
      case "customer.subscription.deleted":
        return applySubscription(snapshotOf(event.data.object), at, true);
      case "invoice.paid": {
        const inv = event.data.object;
        if (!inv.amount_paid || !inv.id) return "nothing_paid";
        const userId = await userFor(db, null, typeof inv.customer === "string" ? inv.customer : (inv.customer?.id ?? null));
        if (!userId) return "unknown_customer";
        const paidAt = inv.status_transitions?.paid_at ?? event.created;
        await db.query(
          `INSERT INTO invoices (id, user_id, amount_micros, currency, paid_at, period_start, period_end)
           VALUES ($1, $2, $3, $4, to_timestamp($5), to_timestamp($6), to_timestamp($7)) ON CONFLICT (id) DO NOTHING`,
          [inv.id, userId, inv.amount_paid * 10_000, inv.currency, paidAt, inv.period_start, inv.period_end],
        );
        return "invoice_recorded";
      }
      case "invoice.payment_failed": {
        const inv = event.data.object;
        const sub = inv.parent?.subscription_details?.subscription;
        const subId = typeof sub === "string" ? sub : sub?.id;
        if (!subId) return "no_subscription";
        // Q6: past_due keeps serving while Stripe retries the card.
        await db.query("UPDATE subscriptions SET status = 'past_due', updated_at = now() WHERE stripe_subscription_id = $1 AND status = 'active'", [subId]);
        return "past_due";
      }
      default:
        return "ignored";
    }
  }

  async function webhook(req: Request, meta: { requestId: string }): Promise<Response> {
    const log: LogFields = { request_id: meta.requestId };
    try {
      if (req.method !== "POST") return (log.status = 405), apiError(405, "method_not_allowed", "Stripe only.");
      const signature = req.headers.get("stripe-signature");
      if (!signature) return (log.status = 400), (log.error_code = "no_signature"), apiError(400, "bad_signature", "Missing signature.");
      let event: Stripe.Event;
      try {
        event = await gateway.verifyWebhook(await readBodyLimited(req, 1_048_576), signature);
      } catch {
        log.status = 400;
        log.error_code = "bad_signature";
        return apiError(400, "bad_signature", "The signature didn't match.");
      }
      if (event.livemode) {
        log.status = 400;
        log.error_code = "live_event_refused";
        return apiError(400, "live_event_refused", "Less Usage is in Stripe test mode.");
      }
      const inserted = await db.query("INSERT INTO stripe_events (id, type) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING RETURNING id", [event.id, event.type]);
      if (inserted.rows.length === 0 && !isTopup(event)) {
        // A top-up is always applied again: it can only be credited once (by its Checkout
        // session), so a resent event fixes a credit that didn't land and can't double it.
        const { rows } = await db.query<{ processed_at: Date | null }>("SELECT processed_at FROM stripe_events WHERE id = $1", [event.id]);
        if (rows[0]?.processed_at) {
          log.status = 200;
          log.error_code = "duplicate";
          return json(200, { received: true, duplicate: true, outcome: "duplicate" });
        }
      }
      const outcome = await applyEvent(event);
      await db.query("UPDATE stripe_events SET processed_at = now() WHERE id = $1", [event.id]);
      log.status = 200;
      log.error_code = outcome === "mirrored" || outcome === "ended" || outcome === "credited" ? null : outcome;
      // The outcome code (never any event content) shows in Stripe's delivery log, so a
      // payment that wasn't applied can be traced from the Stripe Dashboard.
      return json(200, { received: true, outcome });
    } catch {
      // Stripe retries a failed delivery; every step above is safe to repeat.
      log.status = 500;
      log.error_code = "webhook_failed";
      return apiError(500, "internal", "Not processed; please retry.");
    } finally {
      logger.log("auth", log);
    }
  }

  return {
    ensureStripeTrial,
    checkout,
    cancel: (req: Request, meta: { requestId: string }) => setCancel(req, meta, true),
    resume: (req: Request, meta: { requestId: string }) => setCancel(req, meta, false),
    portal,
    webhook,
  };
}
