/**
 * Sign-in, sign-out and "who am I" for the website and console.
 *
 *   GET  /api/auth/login     → Auth0 (Google in one click, or email and password)
 *   GET  /api/auth/callback  ← Auth0; creates or finds the account, starts a session
 *   POST /api/auth/logout    → ends the session here, then at Auth0
 *   GET  /api/me             → the signed-in person's plan and balance, for the page
 *
 * Everything sensitive happens here, on the server. The browser holds two
 * HttpOnly cookies at most: a 10-minute encrypted sign-in cookie (state, nonce
 * and PKCE verifier, so a callback can't be forged or replayed from another
 * browser) and the session cookie.
 *
 * When sign-in doesn't complete, the person lands back on the home page with
 * ?auth=<reason>, and the page explains it in plain words.
 */
import { loadPlans, publicPlans } from "./plans";
import { loadPricing, publicPricing } from "./pricing-settings";
import { loadFeatures } from "./features";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { EncryptJWT, jwtDecrypt } from "jose";
import { clearCookie, hostCookie, readCookie } from "./cookies";
import type { Db } from "./db";
import { json, redirect } from "./http";
import type { LogFields, Logger } from "./logger";
import { OidcError, pkceChallenge, type OidcClient, type OidcConfig } from "./oidc";
import { SESSION_ABSOLUTE_SECONDS, SESSION_COOKIE, createSession, readSession, revokeSession } from "./sessions";
import { hashIp, signIn } from "./signin";

export const SIGNIN_COOKIE = "__Host-lu_signin";
const SIGNIN_SECONDS = 600;
const CONNECTIONS = new Set(["google-oauth2", "Username-Password-Authentication"]);
const EMAIL = /^[^\s@<>"']{1,64}@[^\s@<>"']{1,190}\.[^\s@<>"']{2,63}$/;

export type AuthOutcome = "cancelled" | "expired" | "failed" | "unavailable" | "verify_email" | "no_email" | "suspended" | "blocked";

export interface AuthConfig {
  /** The site's origin, e.g. https://lessusage.com */
  siteUrl: string;
  oidc: OidcConfig;
  /** 32-byte key for the sign-in cookie. */
  cookieKey: Uint8Array;
  trialDays: number;
}

/** Reads the sign-in settings. Throws naming the missing settings, never their values. */
export function loadAuthConfig(env: Record<string, string | undefined> = process.env): AuthConfig {
  const missing: string[] = [];
  const need = (name: string) => {
    const v = env[name]?.trim();
    if (!v) missing.push(name);
    return v ?? "";
  };
  const site = need("LESSUSAGE_SITE_URL");
  const domain = need("LESSUSAGE_AUTH0_DOMAIN");
  const clientId = need("LESSUSAGE_AUTH0_CLIENT_ID");
  const clientSecret = need("LESSUSAGE_AUTH0_CLIENT_SECRET");
  const secret = need("LESSUSAGE_SESSION_SECRET");
  if (secret && !/^[0-9a-f]{64,}$/i.test(secret)) missing.push("LESSUSAGE_SESSION_SECRET (at least 32 random bytes, as hex)");
  if (missing.length) throw new Error(`Sign-in settings missing: ${missing.join(", ")}`);
  const siteUrl = new URL(site).origin;
  const issuer = /^https?:\/\//.test(domain) ? new URL(domain).toString() : `https://${domain}/`;
  const days = Number(env.LESSUSAGE_TRIAL_DAYS);
  return {
    siteUrl,
    oidc: { issuer, clientId, clientSecret, redirectUri: `${siteUrl}/api/auth/callback` },
    cookieKey: Buffer.from(secret, "hex").subarray(0, 32),
    trialDays: Number.isInteger(days) && days > 0 && days <= 365 ? days : 90,
  };
}

/** A same-site path to return to after sign-in; anything else becomes "/". */
/** Where to go after signing in: a page of ours that was asked for, else straight into the console. */
export function safeReturnTo(value: string | null): string {
  const CONSOLE = "/app/";
  if (!value || value.length > 200 || value === "/") return CONSOLE;
  if (!/^\/(?![/\\])[A-Za-z0-9\-._~/?=&%]*$/.test(value) || value.startsWith("/api/")) return CONSOLE;
  return value;
}

function sameText(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** A state-changing request must come from our own pages. */
export function isSameOrigin(req: Request, siteUrl: string): boolean {
  const origin = req.headers.get("origin");
  if (origin) return origin === siteUrl;
  return req.headers.get("sec-fetch-site") === "same-origin";
}

export interface AuthDeps {
  db: Db;
  oidc: OidcClient;
  config: AuthConfig;
  logger: Logger;
  /** For the sign-up IP blocklist (the access-key pepper). */
  pepper?: Buffer;
  /**
   * Runs once for a new account (creating its Stripe side of the trial). Best
   * effort, bounded in time: if it fails, it is retried when the person first
   * opens billing, and sign-in carries on.
   */
  onSignedUp?: (userId: string) => Promise<unknown>;
  /** Whether the owner charges for plans (admin area → Plans). Not given: charged (tests). */
  charging?: () => Promise<boolean>;
}

export interface AuthMeta {
  requestId: string;
  ip?: string;
}

interface SignInState {
  s: string;
  n: string;
  v: string;
  r: string;
}

export function createAuthRoutes(deps: AuthDeps) {
  const { db, oidc, config, logger } = deps;
  const home = (outcome: AuthOutcome, cookies: string[] = []) => redirect(`/?auth=${outcome}`, 302, cookies);

  async function login(req: Request, meta: AuthMeta): Promise<Response> {
    const log: LogFields = { request_id: meta.requestId };
    try {
      if (req.method !== "GET") return json(405, { error: { code: "method_not_allowed", message: "Use the sign-in button on the Less Usage website." } });
      const url = new URL(req.url);
      const connection = url.searchParams.get("connection");
      const screenHint = url.searchParams.get("screen_hint");
      const loginHint = url.searchParams.get("login_hint")?.trim() ?? "";
      const state: SignInState = {
        s: randomBytes(32).toString("base64url"),
        n: randomBytes(32).toString("base64url"),
        v: randomBytes(32).toString("base64url"),
        r: safeReturnTo(url.searchParams.get("return_to")),
      };
      const sealed = await new EncryptJWT({ ...state })
        .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
        .setIssuedAt()
        .setExpirationTime(`${SIGNIN_SECONDS}s`)
        .encrypt(config.cookieKey);
      const location = await oidc.authorizationUrl({
        state: state.s,
        nonce: state.n,
        codeChallenge: pkceChallenge(state.v),
        connection: connection && CONNECTIONS.has(connection) ? connection : undefined,
        screenHint: screenHint === "signup" || screenHint === "login" ? screenHint : undefined,
        loginHint: loginHint.length <= 254 && EMAIL.test(loginHint) ? loginHint : undefined,
        mfa: url.searchParams.get("mfa") === "1",
      });
      log.status = 302;
      return redirect(location, 302, [hostCookie(SIGNIN_COOKIE, sealed, SIGNIN_SECONDS)]);
    } catch (err) {
      log.status = 302;
      log.error_code = err instanceof OidcError ? `oidc_${err.reason}` : "unexpected";
      return home("unavailable");
    } finally {
      logger.log("auth", log);
    }
  }

  async function callback(req: Request, meta: AuthMeta): Promise<Response> {
    const log: LogFields = { request_id: meta.requestId, status: 302 };
    const clear = clearCookie(SIGNIN_COOKIE);
    const fail = (outcome: AuthOutcome, code: string = outcome) => {
      log.error_code = code;
      return home(outcome, [clear]);
    };
    try {
      if (req.method !== "GET") return fail("failed", "method_not_allowed");
      const url = new URL(req.url);
      const sealed = readCookie(req, SIGNIN_COOKIE);
      let state: SignInState;
      try {
        if (!sealed) throw new Error("missing");
        const { payload } = await jwtDecrypt(sealed, config.cookieKey, { keyManagementAlgorithms: ["dir"], contentEncryptionAlgorithms: ["A256GCM"] });
        state = payload as unknown as SignInState;
        if (typeof state.s !== "string" || typeof state.n !== "string" || typeof state.v !== "string") throw new Error("shape");
      } catch {
        return fail("expired");
      }
      // Auth0's error text isn't logged or shown: it can mention the person's details.
      const idpError = url.searchParams.get("error");
      if (idpError) return fail(idpError === "access_denied" ? "cancelled" : "failed", "idp_error");
      const returnedState = url.searchParams.get("state") ?? "";
      if (!sameText(returnedState, state.s)) return fail("failed", "state_mismatch");
      const code = url.searchParams.get("code");
      if (!code || code.length > 2048) return fail("failed", "no_code");

      const claims = await oidc.exchange(code, state.v, state.n);
      const ipHash = meta.ip && deps.pepper ? hashIp(meta.ip, deps.pepper) : null;
      // The trial length is set on the admin area's Pricing & promotions page (the environment's value until then).
      // While Less Usage is free (admin area → Plans), there's no trial and no plan to set up.
      const charging = deps.charging ? await deps.charging() : true;
      const trialDays = !charging
        ? null
        : (await db.query("SELECT 1 FROM app_settings WHERE key = 'pricing'")).rows.length
          ? (await loadPricing(db)).trial_days
          : config.trialDays;
      const result = await signIn(db, claims, { trialDays, ipHash });
      if (!result.ok) return fail(result.reason);
      log.user_id = result.userId;
      if (result.created && charging && deps.onSignedUp) {
        const done = deps.onSignedUp(result.userId).then(() => true, () => false);
        const inTime = await Promise.race([done, new Promise<false>((r) => setTimeout(() => r(false), 5_000).unref?.())]);
        if (!inTime) log.error_code = "billing_setup_deferred";
      }

      const token = await createSession(db, result.userId, { mfa: claims.mfa });
      return redirect(safeReturnTo(state.r), 302, [clear, hostCookie(SESSION_COOKIE, token, SESSION_ABSOLUTE_SECONDS)]);
    } catch (err) {
      return fail(err instanceof OidcError && err.reason === "discovery" ? "unavailable" : "failed", err instanceof OidcError ? `oidc_${err.reason}` : "unexpected");
    } finally {
      logger.log("auth", log);
    }
  }

  async function logout(req: Request, meta: AuthMeta): Promise<Response> {
    const log: LogFields = { request_id: meta.requestId };
    try {
      if (req.method !== "POST") {
        log.status = 405;
        return json(405, { error: { code: "method_not_allowed", message: "Sign out from the button in your Less Usage account." } });
      }
      if (!isSameOrigin(req, config.siteUrl)) {
        log.status = 403;
        log.error_code = "cross_site";
        return json(403, { error: { code: "forbidden", message: "Sign out from the button in your Less Usage account." } });
      }
      const session = await readSession(db, req);
      if (session) {
        log.user_id = session.userId;
        await revokeSession(db, session.tokenHash);
      }
      let location = "/";
      try {
        location = await oidc.logoutUrl(`${config.siteUrl}/`);
      } catch {
        log.error_code = "oidc_discovery"; // signed out here; Auth0's own sign-in cookie stays until it expires
      }
      log.status = 303;
      return redirect(location, 303, [clearCookie(SESSION_COOKIE)]);
    } finally {
      logger.log("auth", log);
    }
  }

  async function me(req: Request): Promise<Response> {
    if (req.method !== "GET") return json(405, { error: { code: "method_not_allowed", message: "Not available." } });
    const session = await readSession(db, req);
    if (!session) return json(200, { signed_in: false });
    const { rows } = await db.query<{
      status: string | null;
      trial_ends_at: Date | null;
      current_period_end: Date | null;
      cancel_at_period_end: boolean | null;
      has_payment_method: boolean | null;
      balance_micros: string | null;
      sh_status: string | null;
      sh_period_end: Date | null;
      sh_cancel: boolean | null;
      sh_license_until: Date | null;
    }>(
      `SELECT s.status, s.trial_ends_at, s.current_period_end, s.cancel_at_period_end, s.has_payment_method, w.balance_micros,
              sh.status AS sh_status, sh.current_period_end AS sh_period_end, sh.cancel_at_period_end AS sh_cancel,
              (SELECT max(expires_at) FROM self_host_licenses l WHERE l.user_id = u.id) AS sh_license_until
         FROM users u
         LEFT JOIN subscriptions s ON s.user_id = u.id AND s.plan = 'hosted'
         LEFT JOIN subscriptions sh ON sh.user_id = u.id AND sh.plan = 'self_host'
         LEFT JOIN wallets w ON w.user_id = u.id
        WHERE u.id = $1`,
      [session.userId],
    );
    const r = rows[0];
    return json(200, {
      signed_in: true,
      email: session.email,
      plan: r?.status
        ? {
            status: r.status,
            trial_ends_at: r.trial_ends_at?.toISOString() ?? null,
            current_period_end: r.current_period_end?.toISOString() ?? null,
            cancel_at_period_end: r.cancel_at_period_end ?? false,
            has_payment_method: r.has_payment_method ?? false,
          }
        : null,
      wallet: { balance_micros: Number(r?.balance_micros ?? 0) },
      // Own-key use: when the add-on last checked the plan (and the old separate Self-host plan, if any).
      self_host: r?.sh_status || r?.sh_license_until
        ? {
            status: r.sh_status ?? "included",
            current_period_end: r.sh_period_end?.toISOString() ?? null,
            cancel_at_period_end: r.sh_cancel ?? false,
            license_until: r.sh_license_until?.toISOString() ?? null,
          }
        : null,
      // Prices and promotions from the admin area, so every page shows the current ones.
      pricing: publicPricing(await loadPricing(db)),
      // Whether Less Usage charges for plans right now, and the plans on offer.
      plans: deps.charging ? publicPlans(await loadPlans(db)) : { charging: true, plans: [] },
      // The owner's switches, so the console shows only what's on.
      features: await loadFeatures(db),
      // Live Stripe keys are refused at start-up, so payments are always in test mode in this build.
      stripe_test_mode: true,
    });
  }

  return { login, callback, logout, me };
}
