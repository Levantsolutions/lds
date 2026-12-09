/**
 * GET /api/license: a fresh self-host licence for the account behind the
 * bearer key, while its self-host plan is live (trialing, active, past_due).
 *
 * The add-on calls this about once a day and keeps the answer, so it works
 * offline until the licence expires. Nothing about the customer's code or
 * questions is sent: only the key, in the Authorization header.
 */
import { apiError } from "./api";
import type { Db } from "./db";
import { json } from "./http";
import { dbAuthenticator } from "./keys";
import { GRACE_DAYS, signLicense, type LicenseKeys } from "./license";
import type { LogFields, Logger } from "./logger";

const LIVE = new Set(["trialing", "active", "past_due"]);
const DAY_MS = 86_400_000;

export interface LicenseDeps {
  db: Db;
  pepper: Buffer;
  /** Null when the server has no signing secret; the endpoint then says self-host isn't available. */
  keys: LicenseKeys | null;
  logger: Logger;
  now?: () => Date;
  /** Whether the owner charges for plans. Off: every active account gets a week's licence. Not given: charged (tests). */
  charging?: () => Promise<boolean>;
}

export function createLicenseRoutes(deps: LicenseDeps) {
  const { db, keys, logger } = deps;
  const authenticate = dbAuthenticator(db, deps.pepper);
  const now = deps.now ?? (() => new Date());

  async function issue(req: Request, meta: { requestId: string }): Promise<Response> {
    const log: LogFields = { request_id: meta.requestId, error_code: null };
    try {
      if (req.method !== "GET") return (log.status = 405), apiError(405, "method_not_allowed", "Use GET.");
      if (!keys) return (log.status = 503), (log.error_code = "license_not_configured"), apiError(503, "self_host_unavailable", "Self-host isn't available yet. Your tools will read files the usual way.");
      const auth = await authenticate(req);
      if (!auth?.userId) return (log.status = 401), (log.error_code = "bad_key"), apiError(401, "invalid_key", "This app isn't connected to a Less Usage account any more. Connect it again from your account page.");
      log.user_id = auth.userId;
      // Using your own AI key is part of the plan: any live plan (the free trial included) gets a licence.
      const { rows } = await db.query<{ user_status: string; status: string | null; trial_ends_at: Date | null; current_period_end: Date | null }>(
        `SELECT u.status AS user_status, s.status, s.trial_ends_at, s.current_period_end
           FROM users u LEFT JOIN subscriptions s ON s.user_id = u.id AND s.plan IN ('hosted', 'self_host')
          WHERE u.id = $1`,
        [auth.userId],
      );
      if (!rows[0] || rows[0].user_status !== "active") {
        return (log.status = 403), (log.error_code = "account_not_active"), apiError(403, "account_not_active", "This account is paused. Please contact support from your account page.");
      }
      const t = now();
      if (deps.charging && !(await deps.charging())) {
        // Less Usage is free: using your own AI key needs only an active account.
        const exp = new Date(t.getTime() + 7 * DAY_MS);
        const { token, payload } = signLicense(keys, { sub: auth.userId, exp, now: t });
        await db.tx(async (q) => {
          await q.query("DELETE FROM self_host_licenses WHERE user_id = $1 AND expires_at < $2", [auth.userId, new Date(t.getTime() - 30 * DAY_MS)]);
          await q.query("INSERT INTO self_host_licenses (id, user_id, signed_license, issued_at, expires_at) VALUES ($1, $2, $3, $4, $5)", [payload.lic, auth.userId, token, t, exp]);
        });
        log.status = 200;
        return json(200, { license: token, public_key: keys.publicJwk, expires_at: exp.toISOString(), plan_status: "free", choice: auth.choice ?? null });
      }
      const live = rows
        .filter((r) => r.status && LIVE.has(r.status) && !(r.status === "trialing" && r.trial_ends_at && r.trial_ends_at <= t))
        .map((r) => ({ status: r.status!, end: r.status === "trialing" ? (r.trial_ends_at ?? r.current_period_end) : (r.current_period_end ?? r.trial_ends_at) }))
        .sort((a, b) => (b.end?.getTime() ?? 0) - (a.end?.getTime() ?? 0));
      const best = live[0];
      if (!best) {
        return (log.status = 402), (log.error_code = "no_plan"), apiError(402, "no_plan", "Your Less Usage plan has ended. Choose a plan on the Billing page of your account to keep using your own AI key.");
      }
      const end = best.end;
      // Paid-up time plus a few days' grace; a week when Stripe hasn't told us the period yet.
      const exp = end ? new Date(Math.max(end.getTime() + GRACE_DAYS * DAY_MS, t.getTime() + DAY_MS)) : new Date(t.getTime() + 7 * DAY_MS);
      const { token, payload } = signLicense(keys, { sub: auth.userId, exp, now: t });
      await db.tx(async (q) => {
        // One row per issue, kept for a month after it expires (for support), then removed.
        await q.query("DELETE FROM self_host_licenses WHERE user_id = $1 AND expires_at < $2", [auth.userId, new Date(t.getTime() - 30 * DAY_MS)]);
        await q.query("INSERT INTO self_host_licenses (id, user_id, signed_license, issued_at, expires_at) VALUES ($1, $2, $3, $4, $5)", [payload.lic, auth.userId, token, t, exp]);
      });
      log.status = 200;
      // The AI model choice from the account page, so the dropdowns apply to self-host too.
      return json(200, { license: token, public_key: keys.publicJwk, expires_at: exp.toISOString(), plan_status: best.status, choice: auth.choice ?? null });
    } catch {
      log.status = 502;
      log.error_code = "license_failed";
      return apiError(502, "license_unavailable", "We couldn't check your licence just now. Your last licence keeps working until it expires.");
    } finally {
      logger.log("auth", log);
    }
  }

  return { issue };
}
