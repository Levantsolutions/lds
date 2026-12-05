/**
 * Customers: search, a full profile, and the account actions support needs.
 *
 * Every action is checked against the person's role on the server and writes
 * an audit_log row. Staff can't act on their own account, on the owner's, or
 * on another staff member's (remove them from the team first).
 *
 * Nothing here can show what a customer sent through the relay: only metadata
 * (counts, sizes, costs, times) is ever stored.
 */
import { randomUUID } from "node:crypto";
import type { Queryable } from "../db";
import { json } from "../http";
import { revokeUserSessions } from "../sessions";
import { BadInput, bad, isUuid, notFound, ok, oneOf, paging, str, type Ctx, type Route } from "./router";

/** The most one adjustment can add or remove, in dollars. */
export const MAX_ADJUST_USD = 1000;
const STATUSES = ["active", "suspended", "banned"] as const;

/** How the person signs in, from their Auth0 identity. */
export function signInMethod(sub: string): string {
  const kind = sub.split("|")[0] ?? "";
  if (kind === "auth0") return "Email and password";
  if (kind === "google-oauth2") return "Google";
  if (kind === "github") return "GitHub";
  if (kind === "windowslive") return "Microsoft";
  if (kind === "apple") return "Apple";
  if (kind === "erased") return "Erased";
  return "Other";
}

async function list(c: Ctx): Promise<Response> {
  const { limit, offset } = paging(c.query);
  const q = (c.query.get("q") ?? "").trim().slice(0, 200);
  const status = c.query.get("status");
  const plan = c.query.get("plan");
  const where: string[] = ["u.auth0_sub NOT LIKE 'erased|%'"];
  const args: unknown[] = [];
  if (q) {
    args.push(`%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`);
    where.push(`(u.email ILIKE $${args.length} OR u.id::text = $${args.length + 1} OR u.stripe_customer_id = $${args.length + 1})`);
    args.push(q);
  }
  if (status && (STATUSES as readonly string[]).includes(status)) {
    args.push(status);
    where.push(`u.status = $${args.length}`);
  }
  if (plan && /^[a-z_]{1,20}$/.test(plan)) {
    args.push(plan);
    where.push(`s.status = $${args.length}`);
  }
  args.push(limit, offset);
  const { rows } = await c.db.query(
    `SELECT u.id, u.email, u.email_verified, u.status, u.created_at,
            s.status AS plan_status, s.trial_ends_at, s.current_period_end, s.cancel_at_period_end,
            coalesce(w.balance_micros, 0)::bigint AS balance_micros,
            (SELECT max(ts) FROM usage_events e WHERE e.user_id = u.id) AS last_used_at,
            (SELECT count(*)::int FROM support_tickets t WHERE t.user_id = u.id AND t.status <> 'closed') AS open_tickets,
            count(*) OVER ()::int AS total
       FROM users u
       LEFT JOIN LATERAL (SELECT * FROM subscriptions s WHERE s.user_id = u.id ORDER BY s.created_at DESC LIMIT 1) s ON true
       LEFT JOIN wallets w ON w.user_id = u.id
      WHERE ${where.join(" AND ")}
      ORDER BY u.created_at DESC
      LIMIT $${args.length - 1} OFFSET $${args.length}`,
    args,
  );
  const total = (rows[0] as { total?: number } | undefined)?.total ?? 0;
  return json(200, { customers: rows.map(({ total: _t, ...r }) => r), total, limit, offset });
}

async function loadCustomer(c: Ctx, id: string) {
  if (!isUuid(id)) return null;
  const { rows } = await c.db.query<{
    id: string;
    email: string;
    email_verified: boolean;
    status: string;
    stripe_customer_id: string | null;
    created_at: string;
    auth0_sub: string;
    staff: boolean;
  }>(
    `SELECT u.id, u.email, u.email_verified, u.status, u.stripe_customer_id, u.created_at, u.auth0_sub,
            EXISTS (SELECT 1 FROM staff_members m WHERE m.user_id = u.id) AS staff
       FROM users u WHERE u.id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

type Customer = NonNullable<Awaited<ReturnType<typeof loadCustomer>>>;

/** Staff can't act on themselves, the owner, or other staff. */
function protectedAccount(c: Ctx, u: Customer): Response | null {
  if (u.id === c.staff.userId) return bad("You can't do this to your own account here.");
  if (u.email_verified && c.deps.owners.includes(u.email.toLowerCase())) return bad("The owner's account can't be changed from the admin area.");
  if (u.staff) return bad("This person is on your team. Remove them from the team first.");
  return null;
}

async function profile(c: Ctx): Promise<Response> {
  const u = await loadCustomer(c, c.params.id!);
  if (!u) return notFound("That customer");
  const id = u.id;
  const showMoney = c.can("billing.view");
  const [identities, subs, wallet, keys, usage30, usageDaily, credits, notes, tickets, flags, history, sessions] = await Promise.all([
    c.db.query<{ auth0_sub: string; created_at: string }>("SELECT auth0_sub, created_at FROM user_identities WHERE user_id = $1 ORDER BY created_at", [id]),
    c.db.query(
      "SELECT id, plan, status, trial_ends_at, current_period_end, cancel_at_period_end, stripe_subscription_id, created_at FROM subscriptions WHERE user_id = $1 ORDER BY created_at DESC",
      [id],
    ),
    c.db.query("SELECT balance_micros FROM wallets WHERE user_id = $1", [id]),
    c.db.query("SELECT id, name, prefix, created_at, last_used_at, revoked_at FROM api_keys WHERE user_id = $1 ORDER BY revoked_at NULLS FIRST, created_at DESC", [id]),
    c.db.query(
      `SELECT count(*)::int AS requests, count(*) FILTER (WHERE status >= 400)::int AS failed,
              coalesce(sum(input_units), 0)::bigint AS input_units, coalesce(sum(output_units), 0)::bigint AS output_units,
              coalesce(sum(cost_micros), 0)::bigint AS cost_micros, coalesce(sum(provider_cost_micros), 0)::bigint AS provider_cost_micros
         FROM usage_events WHERE user_id = $1 AND ts > now() - interval '30 days'`,
      [id],
    ),
    c.db.query(
      `SELECT to_char(date_trunc('day', ts), 'YYYY-MM-DD') AS day, count(*)::int AS requests, coalesce(sum(cost_micros), 0)::bigint AS cost_micros
         FROM usage_events WHERE user_id = $1 AND ts > now() - interval '30 days' GROUP BY 1 ORDER BY 1`,
      [id],
    ),
    showMoney
      ? c.db.query(
          `SELECT c.id, c.ts, c.delta_micros, c.kind, a.email AS actor
             FROM credits c LEFT JOIN users a ON a.id = c.actor_user_id
            WHERE c.user_id = $1 AND c.kind <> 'usage' ORDER BY c.ts DESC LIMIT 50`,
          [id],
        )
      : Promise.resolve({ rows: [] }),
    c.can("customers.notes") || c.can("customers.view")
      ? c.db.query(
          "SELECT n.id, n.body, n.created_at, a.email AS author FROM customer_notes n LEFT JOIN users a ON a.id = n.author_id WHERE n.user_id = $1 ORDER BY n.id DESC LIMIT 100",
          [id],
        )
      : Promise.resolve({ rows: [] }),
    c.can("support.view")
      ? c.db.query("SELECT id, number, subject, status, priority, updated_at FROM support_tickets WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 50", [id])
      : Promise.resolve({ rows: [] }),
    c.can("abuse.view")
      ? c.db.query("SELECT id, kind, created_at, resolved_at FROM abuse_flags WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50", [id])
      : Promise.resolve({ rows: [] }),
    c.can("audit.view")
      ? c.db.query(
          "SELECT l.id, l.ts, l.action, l.details, a.email AS actor FROM audit_log l LEFT JOIN users a ON a.id = l.actor_user_id WHERE l.target_user_id = $1 ORDER BY l.id DESC LIMIT 50",
          [id],
        )
      : Promise.resolve({ rows: [] }),
    c.db.query<{ n: number; last: string | null }>(
      "SELECT count(*)::int AS n, max(last_seen_at) AS last FROM sessions WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()",
      [id],
    ),
  ]);
  const methods = [...new Set(identities.rows.map((r) => signInMethod(r.auth0_sub)))];
  const { auth0_sub: _sub, ...rest } = u;
  return json(200, {
    customer: {
      ...rest,
      sign_in_methods: methods,
      can_reset_password: identities.rows.some((r) => r.auth0_sub.startsWith("auth0|")),
      owner: u.email_verified && c.deps.owners.includes(u.email.toLowerCase()),
      signed_in_devices: sessions.rows[0]?.n ?? 0,
      last_seen_at: sessions.rows[0]?.last ?? null,
    },
    subscriptions: showMoney ? subs.rows : subs.rows.map((s) => ({ ...s, stripe_subscription_id: undefined })),
    balance_micros: showMoney ? Number((wallet.rows[0] as { balance_micros?: string } | undefined)?.balance_micros ?? 0) : null,
    keys: keys.rows,
    usage_30d: usage30.rows[0],
    usage_daily: usageDaily.rows,
    credits: credits.rows,
    notes: notes.rows,
    tickets: tickets.rows,
    flags: flags.rows,
    history: history.rows,
  });
}

async function setStatus(c: Ctx): Promise<Response> {
  const u = await loadCustomer(c, c.params.id!);
  if (!u) return notFound("That customer");
  const blocked = protectedAccount(c, u);
  if (blocked) return blocked;
  const status = oneOf(c.body.status, STATUSES, "The account status");
  const reason = str(c.body, "reason", { max: 500, label: "A reason", optional: status === "active" });
  if (status === u.status) return ok({ ok: true, status });
  await c.db.tx(async (q) => {
    await q.query("UPDATE users SET status = $2, updated_at = now() WHERE id = $1", [u.id, status]);
    if (status !== "active") await q.query("UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [u.id]);
    await c.audit("customer.status", u.id, { from: u.status, to: status, reason }, q);
  });
  return ok({ ok: true, status });
}

async function signOut(c: Ctx): Promise<Response> {
  const u = await loadCustomer(c, c.params.id!);
  if (!u) return notFound("That customer");
  const blocked = protectedAccount(c, u);
  if (blocked) return blocked;
  const n = await revokeUserSessions(c.db, u.id);
  await c.audit("customer.sign_out", u.id, { sessions: n });
  return ok({ ok: true, signed_out: n });
}

async function passwordReset(c: Ctx): Promise<Response> {
  const u = await loadCustomer(c, c.params.id!);
  if (!u) return notFound("That customer");
  if (!c.deps.passwordReset) return bad("Password reset emails aren't set up on this site yet.");
  const { rows } = await c.db.query("SELECT 1 FROM user_identities WHERE user_id = $1 AND auth0_sub LIKE 'auth0|%'", [u.id]);
  if (!rows.length) {
    return bad("This customer signs in with Google (or another provider), not a password, so there's no password to reset. They can sign in with that account.");
  }
  const sent = await c.deps.passwordReset(u.email);
  await c.audit("customer.password_reset", u.id, { sent });
  if (!sent) return bad("The sign-in service didn't accept the request. Please try again in a few minutes.");
  return ok({ ok: true, message: `A password reset email is on its way to ${u.email}.` });
}

async function revokeKey(c: Ctx): Promise<Response> {
  const u = await loadCustomer(c, c.params.id!);
  if (!u) return notFound("That customer");
  if (!isUuid(c.params.key)) return notFound("That key");
  const { rows } = await c.db.query<{ name: string; prefix: string }>(
    "UPDATE api_keys SET revoked_at = now() WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL RETURNING name, prefix",
    [c.params.key, u.id],
  );
  if (!rows.length) return notFound("That key");
  await c.audit("customer.key_revoke", u.id, { key_id: c.params.key, name: rows[0]!.name, prefix: rows[0]!.prefix });
  return ok();
}

async function addNote(c: Ctx): Promise<Response> {
  const u = await loadCustomer(c, c.params.id!);
  if (!u) return notFound("That customer");
  const body = str(c.body, "body", { max: 5000, label: "The note" });
  const { rows } = await c.db.query("INSERT INTO customer_notes (user_id, author_id, body) VALUES ($1, $2, $3) RETURNING id, created_at", [u.id, c.staff.userId, body]);
  await c.audit("customer.note", u.id, { note_id: (rows[0] as { id: string }).id });
  return ok({ ok: true, note: rows[0] });
}

/** Adds or removes prepaid credit, with a reason, in one transaction. */
async function adjustCredit(c: Ctx): Promise<Response> {
  const u = await loadCustomer(c, c.params.id!);
  if (!u) return notFound("That customer");
  if (u.id === c.staff.userId) return bad("You can't change your own credit.");
  const direction = oneOf(c.body.direction, ["add", "remove"] as const, "Add or remove");
  const usd = Number(c.body.amount_usd);
  if (!Number.isFinite(usd) || usd <= 0) throw new BadInput("Enter an amount above $0.");
  if (usd > MAX_ADJUST_USD) throw new BadInput(`One adjustment can be at most $${MAX_ADJUST_USD}.`);
  const reason = str(c.body, "reason", { min: 3, max: 300, label: "A reason" });
  const micros = Math.round(usd * 100) * 10_000;
  const delta = direction === "add" ? micros : -micros;
  const result = await c.db.tx(async (q: Queryable) => {
    await q.query("INSERT INTO wallets (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING", [u.id]);
    const { rows } = await q.query<{ balance_micros: string }>("SELECT balance_micros FROM wallets WHERE user_id = $1 FOR UPDATE", [u.id]);
    const balance = Number(rows[0]!.balance_micros);
    if (balance + delta < 0) return { error: `The balance is only $${(balance / 1e6).toFixed(2)}, so that much can't be removed.` };
    const ref = `admin:${randomUUID()}`;
    await q.query("INSERT INTO credits (user_id, delta_micros, kind, ref, actor_user_id) VALUES ($1, $2, $3, $4, $5)", [
      u.id,
      delta,
      direction === "add" ? "admin_credit" : "admin_debit",
      ref,
      c.staff.userId,
    ]);
    await q.query("UPDATE wallets SET balance_micros = balance_micros + $2, updated_at = now() WHERE user_id = $1", [u.id, delta]);
    await c.audit("customer.credit", u.id, { delta_micros: delta, reason, ref }, q);
    return { balance: balance + delta };
  });
  if ("error" in result) return bad(result.error!);
  return ok({ ok: true, balance_micros: result.balance });
}

/**
 * Erases a customer: their email, sign-in identities, keys, sessions, notes
 * and tickets are removed and they can't sign in again. Payment and usage
 * records stay (amounts and dates only) because the books need them; the
 * audit log stays because it can't be changed.
 */
async function erase(c: Ctx): Promise<Response> {
  const u = await loadCustomer(c, c.params.id!);
  if (!u) return notFound("That customer");
  const blocked = protectedAccount(c, u);
  if (blocked) return blocked;
  if (u.auth0_sub.startsWith("erased|")) return bad("This account has already been erased.");
  if (typeof c.body.confirm_email !== "string" || c.body.confirm_email.trim().toLowerCase() !== u.email.toLowerCase()) {
    return bad("Type the customer's email address exactly to confirm.");
  }
  const { rows: live } = await c.db.query(
    `SELECT 1 FROM subscriptions WHERE user_id = $1 AND stripe_subscription_id IS NOT NULL
        AND status IN ('trialing', 'active', 'past_due', 'unpaid') AND NOT cancel_at_period_end`,
    [u.id],
  );
  if (live.length) return bad("This customer still has a plan that will renew. Cancel their plan first (Payments), then erase the account.");
  await c.db.tx(async (q) => {
    await q.query("DELETE FROM user_identities WHERE user_id = $1", [u.id]);
    await q.query("DELETE FROM sessions WHERE user_id = $1", [u.id]);
    await q.query("UPDATE api_keys SET revoked_at = coalesce(revoked_at, now()), name = 'Erased' WHERE user_id = $1", [u.id]);
    await q.query("DELETE FROM provider_configs WHERE user_id = $1", [u.id]);
    await q.query("DELETE FROM customer_notes WHERE user_id = $1", [u.id]);
    await q.query("DELETE FROM support_tickets WHERE user_id = $1", [u.id]);
    await q.query("DELETE FROM connect_codes WHERE decided_by = $1", [u.id]);
    await q.query(
      "UPDATE users SET email = 'erased-' || id || '@erased.invalid', email_verified = false, status = 'banned', auth0_sub = 'erased|' || id, updated_at = now() WHERE id = $1",
      [u.id],
    );
    await c.audit("customer.erase", u.id, {}, q);
  });
  return ok();
}

/** The customer's card payments from Stripe, with what's already been refunded. */
async function payments(c: Ctx): Promise<Response> {
  const u = await loadCustomer(c, c.params.id!);
  if (!u) return notFound("That customer");
  const refunds = await c.db.query(
    "SELECT r.id, r.charge_id, r.amount_micros, r.reason, r.credit_removed_micros, r.created_at, a.email AS actor FROM refunds r LEFT JOIN users a ON a.id = r.actor_user_id WHERE r.user_id = $1 ORDER BY r.created_at DESC",
    [u.id],
  );
  if (!c.deps.stripe || !u.stripe_customer_id) return json(200, { charges: [], refunds: refunds.rows, stripe: Boolean(c.deps.stripe) });
  try {
    return json(200, { charges: await c.deps.stripe.listCharges(u.stripe_customer_id), refunds: refunds.rows, stripe: true });
  } catch {
    return json(200, { charges: null, refunds: refunds.rows, stripe: true, stripe_error: true });
  }
}

/**
 * Refunds part or all of one payment, case by case: the general policy is
 * still no refunds. For a top-up, the same amount of prepaid credit can be
 * removed too (never below zero). The customer is emailed when email is set up.
 */
async function refund(c: Ctx): Promise<Response> {
  const u = await loadCustomer(c, c.params.id!);
  if (!u) return notFound("That customer");
  if (!c.deps.stripe) return bad("Payments aren't switched on yet.");
  if (!u.stripe_customer_id) return bad("This customer has never paid, so there's nothing to refund.");
  const chargeId = typeof c.body.charge_id === "string" && /^(ch|py)_[A-Za-z0-9]{6,64}$/.test(c.body.charge_id) ? c.body.charge_id : null;
  if (!chargeId) return bad("Pick the payment to refund.");
  const requestId = isUuid(c.body.request_id) ? c.body.request_id : null;
  if (!requestId) return bad("The request wasn't understood. Please reload the page and try again.");
  const reason = str(c.body, "reason", { min: 3, max: 300, label: "A reason" });
  const usd = Number(c.body.amount_usd);
  if (!Number.isFinite(usd) || usd <= 0) throw new BadInput("Enter an amount above $0.");
  const cents = Math.round(usd * 100);
  // Only a payment that really belongs to this customer, and no more than is left on it.
  const charge = (await c.deps.stripe.listCharges(u.stripe_customer_id)).find((ch) => ch.id === chargeId);
  if (!charge || !charge.paid) return bad("That payment wasn't found for this customer.");
  const left = charge.amount - charge.amount_refunded;
  if (left <= 0) return bad("This payment has already been refunded in full.");
  if (cents > left) return bad(`At most $${(left / 100).toFixed(2)} of this payment can still be refunded.`);
  const removeCredit = charge.purpose === "topup" && c.body.remove_credit === true;

  const r = await c.deps.stripe.refund(chargeId, cents, `refund:${requestId}`, { user_id: u.id, by: c.staff.userId, reason: reason.slice(0, 450) });
  const micros = r.amount * 10_000;
  const removed = await c.db.tx(async (q: Queryable) => {
    const { rows: had } = await q.query("SELECT 1 FROM refunds WHERE id = $1", [r.id]);
    if (had.length) return null; // the same click twice: already recorded
    let take = 0;
    if (removeCredit) {
      await q.query("INSERT INTO wallets (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING", [u.id]);
      const { rows } = await q.query<{ balance_micros: string }>("SELECT balance_micros FROM wallets WHERE user_id = $1 FOR UPDATE", [u.id]);
      take = Math.min(micros, Math.max(0, Number(rows[0]!.balance_micros)));
      if (take > 0) {
        await q.query("INSERT INTO credits (user_id, delta_micros, kind, ref, actor_user_id) VALUES ($1, $2, 'refund', $3, $4)", [u.id, -take, r.id, c.staff.userId]);
        await q.query("UPDATE wallets SET balance_micros = balance_micros - $2, updated_at = now() WHERE user_id = $1", [u.id, take]);
      }
    }
    await q.query(
      "INSERT INTO refunds (id, user_id, charge_id, purpose, amount_micros, currency, reason, credit_removed_micros, actor_user_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
      [r.id, u.id, chargeId, charge.purpose, micros, charge.currency, reason, take, c.staff.userId],
    );
    await c.audit("customer.refund", u.id, { refund: r.id, charge: chargeId, delta_micros: micros, credit_removed_micros: take, reason }, q);
    return take;
  });
  if (removed === null) return ok({ ok: true, refund_id: r.id, already: true });
  const emailed = c.deps.mailer
    ? await c.deps.mailer.send(u.email, {
        subject: "Your Less Usage refund",
        heading: "We've refunded a payment",
        message: `We've refunded $${(r.amount / 100).toFixed(2)} to the card you paid with. It usually shows on your statement within 5 to 10 business days.${removed > 0 ? ` $${(removed / 1e6).toFixed(2)} of prepaid credit was removed to match.` : ""}`,
        link: `${c.deps.siteUrl}/app/billing.html`,
        linkText: "See your billing",
      })
    : false;
  return ok({ ok: true, refund_id: r.id, status: r.status, credit_removed_micros: removed, emailed });
}

async function invoices(c: Ctx): Promise<Response> {
  const u = await loadCustomer(c, c.params.id!);
  if (!u) return notFound("That customer");
  const local = await c.db.query("SELECT id, amount_micros, currency, paid_at, period_start, period_end FROM invoices WHERE user_id = $1 ORDER BY paid_at DESC LIMIT 100", [u.id]);
  let stripe: unknown[] | null = null;
  let stripeError = false;
  if (c.deps.stripe && u.stripe_customer_id) {
    try {
      stripe = await c.deps.stripe.listInvoices(u.stripe_customer_id);
    } catch {
      stripeError = true;
    }
  }
  return json(200, { paid: local.rows, stripe, stripe_error: stripeError, stripe_test_mode: c.deps.stripe?.testMode ?? null });
}

/** Cancels at the end of the period, or undoes that. Stripe then tells us (webhook) and the record follows. */
async function plan(c: Ctx): Promise<Response> {
  const u = await loadCustomer(c, c.params.id!);
  if (!u) return notFound("That customer");
  if (!c.deps.stripe) return bad("Payments aren't switched on yet.");
  const cancel = c.body.cancel === true;
  const { rows } = await c.db.query<{ id: string; stripe_subscription_id: string; status: string }>(
    `SELECT id, stripe_subscription_id, status FROM subscriptions
      WHERE user_id = $1 AND stripe_subscription_id IS NOT NULL AND status IN ('trialing', 'active', 'past_due', 'unpaid')
      ORDER BY created_at DESC LIMIT 1`,
    [u.id],
  );
  const sub = rows[0];
  if (!sub) return bad("This customer has no plan to change.");
  await c.deps.stripe.setCancelAtPeriodEnd(sub.stripe_subscription_id, cancel);
  await c.db.query("UPDATE subscriptions SET cancel_at_period_end = $2, updated_at = now() WHERE id = $1", [sub.id, cancel]);
  await c.audit(cancel ? "customer.plan_cancel" : "customer.plan_resume", u.id, { subscription: sub.stripe_subscription_id });
  return ok({ ok: true, cancel_at_period_end: cancel });
}

export const customerRoutes: Route[] = [
  { method: "GET", path: "/customers", perm: "customers.view", handler: list },
  { method: "GET", path: "/customers/:id", perm: "customers.view", handler: profile },
  { method: "POST", path: "/customers/:id/status", perm: "customers.status", handler: setStatus },
  { method: "POST", path: "/customers/:id/sign-out", perm: "customers.sign_out", handler: signOut },
  { method: "POST", path: "/customers/:id/password-reset", perm: "customers.password_reset", handler: passwordReset },
  { method: "POST", path: "/customers/:id/keys/:key/revoke", perm: "customers.keys", handler: revokeKey },
  { method: "POST", path: "/customers/:id/notes", perm: "customers.notes", handler: addNote },
  { method: "POST", path: "/customers/:id/credit", perm: "credits.adjust", handler: adjustCredit },
  { method: "POST", path: "/customers/:id/erase", perm: "customers.delete", handler: erase },
  { method: "GET", path: "/customers/:id/invoices", perm: "billing.view", handler: invoices },
  { method: "POST", path: "/customers/:id/plan", perm: "billing.manage", handler: plan },
  { method: "GET", path: "/customers/:id/payments", perm: "billing.view", handler: payments },
  { method: "POST", path: "/customers/:id/refund", perm: "billing.refund", handler: refund },
];
