/**
 * Console sessions.
 *
 * The browser holds only an opaque random token in the `__Host-lu_session`
 * cookie (HttpOnly, so page scripts can't read it). The database keeps its
 * SHA-256, so a copy of the table can't be used to sign in. A session ends at
 * whichever comes first: 30 days after sign-in, 7 days without use, sign-out,
 * or the account being suspended (which revokes every session at once).
 */
import { createHash, randomBytes } from "node:crypto";
import { readCookie } from "./cookies";
import type { Db, Queryable } from "./db";

export const SESSION_COOKIE = "__Host-lu_session";
export const SESSION_ABSOLUTE_SECONDS = 30 * 24 * 3600;
const IDLE_SECONDS = 7 * 24 * 3600;
/** last_seen_at is refreshed at most this often, to keep writes rare. */
const TOUCH_SECONDS = 5 * 60;

export function hashSessionToken(token: string): Buffer {
  return createHash("sha256").update(token).digest();
}

/** How a session was signed in: the usual Google/email sign-in, or the owner's hidden page. */
export type SessionMethod = "auth0" | "owner_password";

export async function createSession(db: Queryable, userId: string, opts: { mfa: boolean; method?: SessionMethod; ttlSeconds?: number }): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await db.query("INSERT INTO sessions (token_hash, user_id, mfa, method, expires_at) VALUES ($1, $2, $3, $4, now() + make_interval(secs => $5))", [
    hashSessionToken(token),
    userId,
    opts.mfa,
    opts.method ?? "auth0",
    opts.ttlSeconds ?? SESSION_ABSOLUTE_SECONDS,
  ]);
  return token;
}

export interface Session {
  userId: string;
  email: string;
  mfa: boolean;
  method: SessionMethod;
  tokenHash: Buffer;
}

export async function readSession(db: Db, req: Request): Promise<Session | null> {
  const token = readCookie(req, SESSION_COOKIE);
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const tokenHash = hashSessionToken(token);
  const { rows } = await db.query<{ user_id: string; email: string; mfa: boolean; method: SessionMethod; stale: boolean }>(
    `SELECT s.user_id, u.email, s.mfa, s.method, s.last_seen_at < now() - make_interval(secs => $3) AS stale
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now()
        AND s.last_seen_at > now() - make_interval(secs => $2) AND u.status = 'active'`,
    [tokenHash, IDLE_SECONDS, TOUCH_SECONDS],
  );
  const row = rows[0];
  if (!row) return null;
  if (row.stale) await db.query("UPDATE sessions SET last_seen_at = now() WHERE token_hash = $1", [tokenHash]);
  return { userId: row.user_id, email: row.email, mfa: row.mfa, method: row.method, tokenHash };
}

export async function revokeSession(db: Db, tokenHash: Buffer): Promise<void> {
  await db.query("UPDATE sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL", [tokenHash]);
}

/** Signs the user out everywhere (used when an account is suspended). */
export async function revokeUserSessions(db: Db, userId: string): Promise<number> {
  const { rowCount } = await db.query("UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [userId]);
  return rowCount ?? 0;
}
