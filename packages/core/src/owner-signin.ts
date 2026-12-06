/**
 * The owner's own sign-in, on a hidden page reached with Shift+A: username,
 * password and a 6-digit code from an authenticator app.
 *
 *   GET  /api/owner/status          is it set up, and may this browser set it up?
 *   POST /api/owner/setup/start     a new authenticator secret (QR code)
 *   POST /api/owner/setup/confirm   username, password and the first code: saved
 *   POST /api/owner/login           username, password and a code (or a recovery code)
 *
 * Setting it up (or again, after losing the password or authenticator) needs
 * the owner signed in the usual way with two-step sign-in, so finding the page
 * isn't enough. Once set up, only sessions from this page open the admin area
 * as owner (see loadStaff), unless the recovery switch is on.
 *
 * Passwords are scrypt hashes; the authenticator secret is encrypted with a key
 * derived from the pepper; recovery codes are kept only as HMACs. Ten wrong
 * tries in a row lock the page for 15 minutes, on top of the per-address rate
 * limit. Nothing typed into the page is ever logged.
 */
import { createCipheriv, createDecipheriv, createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from "node:crypto";
import QRCode from "qrcode";
import { CSRF_HEADER, CSRF_VALUE, apiError } from "./api";
import { isSameOrigin } from "./auth-routes";
import { hostCookie } from "./cookies";
import type { Db, Queryable } from "./db";
import { json, readBodyLimited } from "./http";
import { SESSION_COOKIE, createSession, readSession } from "./sessions";
import { base32, otpauthUri, verifyTotp } from "./totp";

/** An owner session lasts 12 hours at most, then the page asks again. */
export const OWNER_SESSION_SECONDS = 12 * 3600;
const SETUP_SECONDS = 15 * 60;
const LOCK_AFTER = 10;
const LOCK_MINUTES = 15;
const RECOVERY_CODES = 8;
const USERNAME = /^[a-z0-9._-]{3,64}$/;
const SCRYPT = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 } satisfies ScryptOptions;
const NO_MATCH = "Those details don’t match.";

export interface OwnerSigninDeps {
  db: Db;
  siteUrl: string;
  pepper: Buffer;
  owners: string[];
  /** Whether setting up needs a two-step session (off only in tests). */
  requireMfa: boolean;
  /** The recovery switch: lets the owner set the page up again after losing access. */
  recovery: boolean;
  now?: () => number;
}

function scrypt(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => scryptCb(password.normalize("NFKC"), salt, 32, SCRYPT, (err, key) => (err ? reject(err) : resolve(key))));
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64")}$${key.toString("base64")}`;
}

/** Always does the full work, so a wrong username takes as long as a wrong password. */
async function checkPassword(password: string, stored: string | null): Promise<boolean> {
  const parts = stored?.split("$");
  const ok = parts?.length === 6 && parts[0] === "scrypt" && parts[1] === String(SCRYPT.N);
  const salt = ok ? Buffer.from(parts[4]!, "base64") : Buffer.alloc(16);
  const want = ok ? Buffer.from(parts[5]!, "base64") : Buffer.alloc(32);
  const got = await scrypt(password, salt);
  return ok && want.length === got.length && timingSafeEqual(want, got);
}

export function createOwnerSignin(deps: OwnerSigninDeps) {
  const { db, pepper } = deps;
  const now = deps.now ?? Date.now;
  const secretKey = createHmac("sha256", pepper).update("lessusage owner authenticator v1").digest();
  const mac = (label: string, value: string) => createHmac("sha256", pepper).update(`${label}:${value}`).digest();

  const seal = (secret: Buffer): Buffer => {
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", secretKey, iv);
    const body = Buffer.concat([c.update(secret), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), body]);
  };
  const open = (sealed: Buffer): Buffer => {
    const d = createDecipheriv("aes-256-gcm", secretKey, sealed.subarray(0, 12));
    d.setAuthTag(sealed.subarray(12, 28));
    return Buffer.concat([d.update(sealed.subarray(28)), d.final()]);
  };
  const recoveryMac = (code: string) => mac("owner-recovery", code.toUpperCase().replace(/[^A-Z2-7]/g, ""));

  const ownerCookie = (token: string) => hostCookie(SESSION_COOKIE, token, OWNER_SESSION_SECONDS);

  function samePagePost(req: Request): Response | null {
    if (req.method !== "POST") return apiError(405, "method_not_allowed", "Not available.");
    if (!isSameOrigin(req, deps.siteUrl) || req.headers.get(CSRF_HEADER) !== CSRF_VALUE) return apiError(403, "forbidden", "Not available.");
    return null;
  }

  async function body(req: Request): Promise<Record<string, unknown> | null> {
    try {
      const v: unknown = JSON.parse(await readBodyLimited(req, 2_048));
      return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }

  async function isSetUp(q: Queryable = db): Promise<boolean> {
    return (await q.query("SELECT 1 FROM owner_credentials WHERE id = 1")).rowCount === 1;
  }

  /** The signed-in owner (usual sign-in, two-step) who may set the page up now, or null. */
  async function setupOwner(req: Request): Promise<{ userId: string; email: string } | null> {
    const s = await readSession(db, req);
    if (!s || s.method !== "auth0" || (deps.requireMfa && !s.mfa)) return null;
    const { rows } = await db.query<{ email: string; email_verified: boolean }>("SELECT email, email_verified FROM users WHERE id = $1 AND status = 'active'", [s.userId]);
    const u = rows[0];
    if (!u?.email_verified || !deps.owners.includes(u.email.toLowerCase())) return null;
    if ((await isSetUp()) && !deps.recovery) return null;
    return { userId: s.userId, email: u.email };
  }

  return {
    async status(req: Request): Promise<Response> {
      if (req.method !== "GET") return apiError(405, "method_not_allowed", "Not available.");
      const setUp = await isSetUp();
      return json(200, { set_up: setUp, can_set_up: Boolean(await setupOwner(req)), recovery: deps.recovery && setUp });
    },

    async setupStart(req: Request): Promise<Response> {
      const bad = samePagePost(req);
      if (bad) return bad;
      const owner = await setupOwner(req);
      if (!owner) return apiError(403, "forbidden", "Sign in the usual way, with two-step sign-in, to set this up.");
      const secret = randomBytes(20);
      await db.query(
        `INSERT INTO owner_setup (id, user_id, totp_secret, expires_at) VALUES (1, $1, $2, now() + make_interval(secs => $3))
         ON CONFLICT (id) DO UPDATE SET user_id = EXCLUDED.user_id, totp_secret = EXCLUDED.totp_secret, expires_at = EXCLUDED.expires_at`,
        [owner.userId, seal(secret), SETUP_SECONDS],
      );
      const uri = otpauthUri(secret, owner.email, "Less Usage");
      const qr = await QRCode.toString(uri, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
      return json(200, {
        qr: `data:image/svg+xml;base64,${Buffer.from(qr).toString("base64")}`,
        key: base32(secret).replace(/(.{4})/g, "$1 ").trim(),
        expires_in: SETUP_SECONDS,
      });
    },

    async setupConfirm(req: Request): Promise<Response> {
      const bad = samePagePost(req);
      if (bad) return bad;
      const owner = await setupOwner(req);
      if (!owner) return apiError(403, "forbidden", "Sign in the usual way, with two-step sign-in, to set this up.");
      const b = await body(req);
      const username = typeof b?.username === "string" ? b.username.trim().toLowerCase() : "";
      const password = typeof b?.password === "string" ? b.password : "";
      const code = typeof b?.code === "string" ? b.code.replace(/\s/g, "") : "";
      if (!USERNAME.test(username)) return apiError(400, "invalid_username", "Use 3 to 64 letters, numbers, dots, dashes or underscores for the username.");
      if (password.length < 12 || password.length > 200) return apiError(400, "weak_password", "Use a password of at least 12 characters.");
      if (password.toLowerCase().includes(username)) return apiError(400, "weak_password", "The password can’t contain the username.");
      const { rows } = await db.query<{ totp_secret: Buffer }>("SELECT totp_secret FROM owner_setup WHERE id = 1 AND user_id = $1 AND expires_at > now()", [owner.userId]);
      const pending = rows[0];
      if (!pending) return apiError(400, "setup_expired", "That setup timed out. Start again to get a new QR code.");
      const secret = open(pending.totp_secret);
      const step = verifyTotp(secret, code, { nowMs: now() });
      if (step === null) return apiError(400, "wrong_code", "That code didn’t match. Check your authenticator app shows Less Usage, and use the newest code.");

      const recovery = Array.from({ length: RECOVERY_CODES }, () => base32(randomBytes(7)).slice(0, 10).replace(/^(.{5})/, "$1-"));
      const passwordHash = await hashPassword(password);
      const token = await db.tx(async (t) => {
        await t.query(
          `INSERT INTO owner_credentials (id, user_id, username, password_hash, totp_secret, totp_last_step, recovery_hashes)
           VALUES (1, $1, $2, $3, $4, $5, $6)
           ON CONFLICT (id) DO UPDATE SET user_id = EXCLUDED.user_id, username = EXCLUDED.username, password_hash = EXCLUDED.password_hash,
             totp_secret = EXCLUDED.totp_secret, totp_last_step = EXCLUDED.totp_last_step, recovery_hashes = EXCLUDED.recovery_hashes,
             failed_count = 0, locked_until = NULL, updated_at = now()`,
          [owner.userId, username, passwordHash, seal(secret), step, recovery.map(recoveryMac)],
        );
        await t.query("DELETE FROM owner_setup WHERE id = 1");
        // Every other session of the owner's ends, so only the new sign-in is open.
        await t.query("UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [owner.userId]);
        await t.query("INSERT INTO audit_log (actor_user_id, action, target_user_id, details) VALUES ($1, 'owner.signin_set_up', $1, '{}')", [owner.userId]);
        return createSession(t, owner.userId, { mfa: true, method: "owner_password", ttlSeconds: OWNER_SESSION_SECONDS });
      });
      return json(200, { recovery_codes: recovery, go: "/admin/" }, { "set-cookie": ownerCookie(token) });
    },

    async login(req: Request): Promise<Response> {
      const bad = samePagePost(req);
      if (bad) return bad;
      const b = await body(req);
      const username = typeof b?.username === "string" ? b.username.trim().toLowerCase() : "";
      const password = typeof b?.password === "string" ? b.password.slice(0, 200) : "";
      const code = typeof b?.code === "string" ? b.code.trim() : "";

      const { rows } = await db.query<{
        user_id: string;
        username: string;
        password_hash: string;
        totp_secret: Buffer;
        totp_last_step: string;
        recovery_hashes: Buffer[];
        locked: boolean;
      }>(
        `SELECT user_id, username, password_hash, totp_secret, totp_last_step, recovery_hashes, coalesce(locked_until > now(), false) AS locked
           FROM owner_credentials WHERE id = 1`,
      );
      const c = rows[0];
      if (c?.locked) return apiError(429, "locked", `Too many tries. Please wait ${LOCK_MINUTES} minutes and try again.`);
      // The password check runs even with no account or a wrong username, so timing gives nothing away.
      const passwordOk = await checkPassword(password, c?.password_hash ?? null);
      const userOk = c ? timingSafeEqual(mac("owner-user", username), mac("owner-user", c.username)) : false;
      let step: number | null = null;
      let usedRecovery: Buffer | null = null;
      if (c && userOk && passwordOk) {
        if (/^\d{6}$/.test(code)) step = verifyTotp(open(c.totp_secret), code, { nowMs: now(), lastStep: Number(c.totp_last_step) });
        else if (code) {
          const m = recoveryMac(code);
          usedRecovery = c.recovery_hashes.find((h) => h.length === m.length && timingSafeEqual(h, m)) ?? null;
        }
      }
      const owner = c
        ? (
            await db.query<{ email: string; email_verified: boolean }>("SELECT email, email_verified FROM users WHERE id = $1 AND status = 'active'", [c.user_id])
          ).rows[0]
        : undefined;
      const ownerOk = Boolean(owner?.email_verified && deps.owners.includes(owner.email.toLowerCase()));

      if (!c || !userOk || !passwordOk || (step === null && !usedRecovery) || !ownerOk) {
        if (c) {
          const r = await db.query<{ locked: boolean }>(
            `UPDATE owner_credentials
                SET failed_count = CASE WHEN failed_count + 1 >= $1 THEN 0 ELSE failed_count + 1 END,
                    locked_until = CASE WHEN failed_count + 1 >= $1 THEN now() + make_interval(mins => $2) ELSE locked_until END
              WHERE id = 1 RETURNING locked_until > now() AS locked`,
            [LOCK_AFTER, LOCK_MINUTES],
          );
          if (r.rows[0]?.locked) {
            await db.query("INSERT INTO audit_log (actor_user_id, action, target_user_id, details) VALUES (NULL, 'owner.signin_locked', $1, $2)", [
              c.user_id,
              JSON.stringify({ minutes: LOCK_MINUTES }),
            ]);
          }
        }
        return apiError(401, "no_match", NO_MATCH);
      }

      const token = await db.tx(async (t) => {
        // The row is re-checked under a lock, so one code can't be used twice at the same moment.
        const fresh = await t.query<{ totp_last_step: string; recovery_hashes: Buffer[] }>("SELECT totp_last_step, recovery_hashes FROM owner_credentials WHERE id = 1 FOR UPDATE");
        const f = fresh.rows[0];
        if (!f) return null;
        if (step !== null) {
          if (step <= Number(f.totp_last_step)) return null;
          await t.query("UPDATE owner_credentials SET totp_last_step = $1, failed_count = 0, locked_until = NULL WHERE id = 1", [step]);
        } else if (usedRecovery) {
          const left = f.recovery_hashes.filter((h) => !(h.length === usedRecovery!.length && timingSafeEqual(h, usedRecovery!)));
          if (left.length === f.recovery_hashes.length) return null;
          await t.query("UPDATE owner_credentials SET recovery_hashes = $1, failed_count = 0, locked_until = NULL WHERE id = 1", [left]);
        }
        await t.query("INSERT INTO audit_log (actor_user_id, action, target_user_id, details) VALUES ($1, 'owner.signed_in', $1, $2)", [
          c.user_id,
          JSON.stringify({ with: step !== null ? "authenticator" : "recovery_code" }),
        ]);
        return createSession(t, c.user_id, { mfa: true, method: "owner_password", ttlSeconds: OWNER_SESSION_SECONDS });
      });
      if (!token) return apiError(401, "no_match", NO_MATCH);
      const recoveryLeft = usedRecovery ? c.recovery_hashes.length - 1 : null;
      return json(200, { go: "/admin/", recovery_codes_left: recoveryLeft }, { "set-cookie": ownerCookie(token) });
    },
  };
}
