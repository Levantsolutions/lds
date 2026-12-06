/**
 * The owner's own sign-in, on a hidden page reached with Shift+A: a username
 * and password, both set in Netlify's environment (LESSUSAGE_OWNER_USERNAME,
 * LESSUSAGE_OWNER_PASSWORD). Changing them there is how the password is reset.
 *
 *   POST /api/owner/login   { username, password }
 *
 * The session belongs to the owner's account (the first address in
 * LESSUSAGE_OWNER_EMAILS that has an account). While the username and password
 * are set, only sessions from this page open the admin area as owner (see
 * loadStaff). Ten wrong tries in a row lock the page for 15 minutes, on top of
 * the per-address rate limit. Nothing typed into the page is ever logged.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { CSRF_HEADER, CSRF_VALUE, apiError } from "./api";
import { isSameOrigin } from "./auth-routes";
import { hostCookie } from "./cookies";
import type { Db } from "./db";
import { json, readBodyLimited } from "./http";
import { SESSION_COOKIE, createSession } from "./sessions";

/** An owner session lasts 12 hours at most, then the page asks again. */
export const OWNER_SESSION_SECONDS = 12 * 3600;
const LOCK_AFTER = 10;
const LOCK_MINUTES = 15;
/** A shorter password is treated as not set, so the page can't be opened with a weak one. */
export const OWNER_PASSWORD_MIN = 12;
const NO_MATCH = "Those details don’t match.";

export interface OwnerSigninDeps {
  db: Db;
  siteUrl: string;
  pepper: Buffer;
  owners: string[];
  username: string | undefined;
  password: string | undefined;
}

/** Whether the owner's username and password are set (and the password is long enough). */
export function ownerSigninConfigured(username: string | undefined, password: string | undefined): boolean {
  return Boolean(username?.trim() && password && password.length >= OWNER_PASSWORD_MIN);
}

export function createOwnerSignin(deps: OwnerSigninDeps) {
  const { db, pepper } = deps;
  const configured = ownerSigninConfigured(deps.username, deps.password);
  // Compared as HMACs, so the comparison takes the same time whatever was typed.
  const mac = (v: string) => createHmac("sha256", pepper).update(`owner-signin:${v}`).digest();
  const wantUser = mac((deps.username ?? "").trim().toLowerCase());
  const wantPass = mac(deps.password ?? "");

  return {
    async login(req: Request): Promise<Response> {
      if (req.method !== "POST") return apiError(405, "method_not_allowed", "Not available.");
      if (!isSameOrigin(req, deps.siteUrl) || req.headers.get(CSRF_HEADER) !== CSRF_VALUE) return apiError(403, "forbidden", "Not available.");
      let b: Record<string, unknown> | null = null;
      try {
        const v: unknown = JSON.parse(await readBodyLimited(req, 2_048));
        b = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
      } catch {
        /* treated as empty */
      }
      const username = typeof b?.username === "string" ? b.username.trim().toLowerCase() : "";
      const password = typeof b?.password === "string" ? b.password.slice(0, 500) : "";

      const guard = await db.query<{ locked: boolean }>("SELECT coalesce(locked_until > now(), false) AS locked FROM owner_signin_guard WHERE id = 1");
      if (guard.rows[0]?.locked) return apiError(429, "locked", `Too many tries. Please wait ${LOCK_MINUTES} minutes and try again.`);

      const userOk = timingSafeEqual(mac(username), wantUser);
      const passOk = timingSafeEqual(mac(password), wantPass);
      const owner = (
        await db.query<{ id: string }>(
          `SELECT id FROM users WHERE lower(email) = ANY($1::text[]) AND email_verified AND status = 'active'
            ORDER BY array_position($1::text[], lower(email)) LIMIT 1`,
          [deps.owners],
        )
      ).rows[0];

      if (!configured || !userOk || !passOk || !owner) {
        const r = await db.query<{ locked: boolean }>(
          `UPDATE owner_signin_guard
              SET failed_count = CASE WHEN failed_count + 1 >= $1 THEN 0 ELSE failed_count + 1 END,
                  locked_until = CASE WHEN failed_count + 1 >= $1 THEN now() + make_interval(mins => $2) ELSE locked_until END
            WHERE id = 1 RETURNING coalesce(locked_until > now(), false) AS locked`,
          [LOCK_AFTER, LOCK_MINUTES],
        );
        if (r.rows[0]?.locked) {
          await db.query("INSERT INTO audit_log (actor_user_id, action, target_user_id, details) VALUES (NULL, 'owner.signin_locked', $1, $2)", [
            owner?.id ?? null,
            JSON.stringify({ minutes: LOCK_MINUTES }),
          ]);
        }
        return apiError(401, "no_match", NO_MATCH);
      }

      const token = await db.tx(async (t) => {
        await t.query("UPDATE owner_signin_guard SET failed_count = 0, locked_until = NULL WHERE id = 1");
        await t.query("INSERT INTO audit_log (actor_user_id, action, target_user_id, details) VALUES ($1, 'owner.signed_in', $1, '{}')", [owner.id]);
        return createSession(t, owner.id, { mfa: false, method: "owner_password", ttlSeconds: OWNER_SESSION_SECONDS });
      });
      return json(200, { go: "/admin/" }, { "set-cookie": hostCookie(SESSION_COOKIE, token, OWNER_SESSION_SECONDS) });
    },
  };
}
