/**
 * What happens in our database when someone signs in.
 *
 * - Only verified email addresses are accepted (Auth0 sends the verification
 *   email for password sign-ups; Google addresses arrive verified).
 * - A known identity signs in to its account.
 * - A new identity whose verified address matches an existing account is
 *   linked to it (Google and email-and-password lead to one account).
 * - Otherwise a new account is created with its wallet, default model
 *   settings and the free trial (no card needed), in one transaction.
 * - Suspended and banned accounts can't sign in.
 */
import { createHmac } from "node:crypto";
import type { Db } from "./db";
import type { IdClaims } from "./oidc";

export type SignInResult =
  | { ok: true; userId: string; created: boolean; linked: boolean }
  | { ok: false; reason: "verify_email" | "no_email" | "suspended" | "blocked" };

export interface SignInOptions {
  /** Length of the plan's free trial, started at sign-up. Null while Less Usage is free: no plan row at all. */
  trialDays: number | null;
  /** Keyed hash of the visitor's IP address, checked against the blocklist before an account is created. */
  ipHash?: Buffer | null;
}

/** The provider part of an Auth0 subject ("google-oauth2|123" → "google-oauth2"). */
function providerOf(sub: string): string {
  const p = sub.split("|")[0] ?? "";
  return /^[a-z0-9-]{1,40}$/.test(p) ? p : "other";
}

export function hashIp(ip: string, pepper: Buffer): Buffer {
  return createHmac("sha256", pepper).update(`ip:${ip}`).digest();
}

export async function signIn(db: Db, claims: IdClaims, opts: SignInOptions): Promise<SignInResult> {
  if (!claims.email) return { ok: false, reason: "no_email" };
  if (!claims.emailVerified) return { ok: false, reason: "verify_email" };
  const email = claims.email.trim();

  return db.tx(async (q) => {
    const known = await q.query<{ id: string; status: string; email: string }>(
      "SELECT u.id, u.status, u.email FROM user_identities i JOIN users u ON u.id = i.user_id WHERE i.auth0_sub = $1 FOR UPDATE OF u",
      [claims.sub],
    );
    const existing = known.rows[0];
    if (existing) {
      if (existing.status !== "active") return { ok: false, reason: "suspended" } as const;
      if (existing.email !== email) {
        await q.query("UPDATE users SET email = $2, email_verified = true, updated_at = now() WHERE id = $1", [existing.id, email]);
      }
      return { ok: true, userId: existing.id, created: false, linked: false } as const;
    }

    const sameEmail = await q.query<{ id: string; status: string }>(
      "SELECT id, status FROM users WHERE lower(email) = lower($1) AND email_verified ORDER BY created_at LIMIT 1 FOR UPDATE",
      [email],
    );
    const match = sameEmail.rows[0];
    if (match) {
      if (match.status !== "active") return { ok: false, reason: "suspended" } as const;
      await q.query("INSERT INTO user_identities (auth0_sub, user_id) VALUES ($1, $2)", [claims.sub, match.id]);
      await q.query("INSERT INTO audit_log (actor_user_id, action, target_user_id, details) VALUES ($1, 'identity.linked', $1, $2)", [
        match.id,
        JSON.stringify({ provider: providerOf(claims.sub) }),
      ]);
      return { ok: true, userId: match.id, created: false, linked: true } as const;
    }

    if (opts.ipHash) {
      const blocked = await q.query("SELECT 1 FROM ip_blocklist WHERE ip_hash = $1", [opts.ipHash]);
      if (blocked.rows.length > 0) return { ok: false, reason: "blocked" } as const;
    }

    const { rows } = await q.query<{ id: string }>("INSERT INTO users (auth0_sub, email, email_verified) VALUES ($1, $2, true) RETURNING id", [claims.sub, email]);
    const userId = rows[0]!.id;
    await q.query("INSERT INTO user_identities (auth0_sub, user_id) VALUES ($1, $2)", [claims.sub, userId]);
    await q.query("INSERT INTO wallets (user_id) VALUES ($1)", [userId]);
    await q.query("INSERT INTO provider_configs (user_id) VALUES ($1)", [userId]);
    if (opts.trialDays !== null) {
      await q.query(
        "INSERT INTO subscriptions (user_id, plan, status, trial_ends_at) VALUES ($1, 'hosted', 'trialing', now() + make_interval(days => $2))",
        [userId, opts.trialDays],
      );
    }
    await q.query("INSERT INTO audit_log (actor_user_id, action, target_user_id, details) VALUES ($1, 'user.signup', $1, $2)", [
      userId,
      JSON.stringify({ provider: providerOf(claims.sub), trial_days: opts.trialDays }),
    ]);
    return { ok: true, userId, created: true, linked: false } as const;
  });
}
