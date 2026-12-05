/**
 * Sign-in end to end against a stand-in Auth0 (a real OpenID server on
 * 127.0.0.1), with a real Postgres database: login → Auth0 → callback →
 * account and session → /api/me → sign-out. And every way it must refuse.
 */
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_PRICING,
  SESSION_COOKIE,
  SIGNIN_COOKIE,
  createAuthRoutes,
  createLogger,
  createOidcClient,
  hashIp,
  loadAuthConfig,
  revokeUserSessions,
  safeReturnTo,
  savePricing,
  type AuthMeta,
} from "../../packages/core/src/index";
import { freshDb, type TestDb } from "../helpers/db";
import { TEST_PEPPER } from "../helpers/fixtures";
import { startMockOidc, type MockOidc, type MockUser } from "../support/mock-oidc";

const SITE = "https://lessusage.test";
let t: TestDb;
let idp: MockOidc;
let routes: ReturnType<typeof createAuthRoutes>;
const logLines: string[] = [];

beforeAll(async () => {
  t = await freshDb();
  idp = await startMockOidc({ callbackUrl: `${SITE}/api/auth/callback` });
  routes = makeRoutes(idp);
});
afterAll(async () => {
  await idp?.close();
  await t?.drop();
});
beforeEach(() => {
  logLines.length = 0;
});

function makeRoutes(provider: MockOidc, extraEnv: Record<string, string> = {}) {
  const config = loadAuthConfig({
    LESSUSAGE_SITE_URL: SITE,
    LESSUSAGE_AUTH0_DOMAIN: provider.issuer,
    LESSUSAGE_AUTH0_CLIENT_ID: provider.clientId,
    LESSUSAGE_AUTH0_CLIENT_SECRET: provider.clientSecret,
    LESSUSAGE_SESSION_SECRET: "5e".repeat(32),
    ...extraEnv,
  });
  return createAuthRoutes({ db: t.db, oidc: createOidcClient(config.oidc), config, logger: createLogger({ write: (l) => logLines.push(l) }), pepper: TEST_PEPPER });
}

type Route = (req: Request, meta: AuthMeta) => Promise<Response>;

/** A browser with a cookie jar. */
class Browser {
  readonly jar = new Map<string, string>();
  readonly setCookies: string[] = [];
  constructor(readonly ip = "203.0.113.7") {}
  async go(route: Route, path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    if (this.jar.size) headers.set("cookie", [...this.jar].map(([k, v]) => `${k}=${v}`).join("; "));
    const res = await route(new Request(new URL(path, SITE), { ...init, headers }), { requestId: `req-${randomBytes(3).toString("hex")}`, ip: this.ip });
    for (const c of res.headers.getSetCookie()) {
      this.setCookies.push(c);
      const [pair] = c.split(";");
      const i = pair!.indexOf("=");
      const name = pair!.slice(0, i);
      const value = pair!.slice(i + 1);
      if (/Max-Age=0/.test(c)) this.jar.delete(name);
      else this.jar.set(name, value);
    }
    return res;
  }
  async me(): Promise<Record<string, any>> {
    return (await (await this.go((req) => routes.me(req), "/api/me")).json()) as Record<string, any>;
  }
}

const meRoute: Route = (req) => routes.me(req);

async function startSignIn(b: Browser, query = "connection=google-oauth2", r = routes): Promise<string> {
  const res = await b.go(r.login, `/api/auth/login?${query}`);
  expect(res.status).toBe(302);
  return res.headers.get("location")!;
}

async function signInAs(b: Browser, user: MockUser, query?: string, r = routes): Promise<Response> {
  const callback = idp.authorize(await startSignIn(b, query, r), user);
  return b.go(r.callback, callback);
}

const google = (email = `g-${randomBytes(4).toString("hex")}@gmail.test`): MockUser => ({ sub: `google-oauth2|${randomBytes(8).toString("hex")}`, email, email_verified: true });

async function count(sql: string, params: unknown[] = []): Promise<number> {
  const { rows } = await t.db.query<{ n: string }>(`SELECT COUNT(*) AS n FROM ${sql}`, params);
  return Number(rows[0]!.n);
}

describe("sign-up and sign-in", () => {
  it("new customers get the free trial length set on the admin area's Pricing & promotions page", async () => {
    const [owner] = (await t.db.query<{ id: string }>("INSERT INTO users (auth0_sub, email, email_verified) VALUES ('test|pricing-owner', 'pricing-owner@example.test', true) RETURNING id")).rows;
    await savePricing(t.db, { ...DEFAULT_PRICING, trial_days: 14 }, owner!.id);
    try {
      const b = new Browser();
      expect((await signInAs(b, google())).status).toBe(302);
      const days = (Date.parse((await b.me()).plan.trial_ends_at) - Date.now()) / 86_400_000;
      expect(days).toBeGreaterThan(13.9);
      expect(days).toBeLessThan(14.1);
    } finally {
      await t.db.query("DELETE FROM app_settings");
    }
  });

  it("Google, first time: creates the account with its trial, starts a session, lands in the console", async () => {
    const b = new Browser();
    const user = google();
    const res = await signInAs(b, user);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/app/");

    // One-click Google: the login sent the connection, PKCE and a nonce.
    expect(idp.lastAuthorize!.get("connection")).toBe("google-oauth2");
    expect(idp.lastAuthorize!.get("scope")).toBe("openid profile email");

    const session = b.setCookies.find((c) => c.startsWith(`${SESSION_COOKIE}=`) && !/Max-Age=0/.test(c))!;
    expect(session).toMatch(/; Path=\/; HttpOnly; Secure; SameSite=Lax$/);
    expect(session).toMatch(/Max-Age=2592000/);
    expect(b.jar.has(SIGNIN_COOKIE)).toBe(false); // the sign-in cookie is cleared

    const me = await b.me();
    expect(me.signed_in).toBe(true);
    expect(me.email).toBe(user.email);
    expect(me.plan.status).toBe("trialing");
    const days = (Date.parse(me.plan.trial_ends_at) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(89.9);
    expect(days).toBeLessThan(90.1);
    expect(me.wallet.balance_micros).toBe(0);

    const { rows } = await t.db.query<{ id: string }>("SELECT id FROM users WHERE email = $1", [user.email]);
    const userId = rows[0]!.id;
    expect(await count("wallets WHERE user_id = $1", [userId])).toBe(1);
    expect(await count("provider_configs WHERE user_id = $1", [userId])).toBe(1);
    expect(await count("user_identities WHERE user_id = $1", [userId])).toBe(1);
    expect(await count("audit_log WHERE target_user_id = $1 AND action = 'user.signup'", [userId])).toBe(1);
    // The session token itself is not in the database, only its hash.
    const token = b.jar.get(SESSION_COOKIE)!;
    const { rows: s } = await t.db.query<{ token_hash: Buffer }>("SELECT token_hash FROM sessions WHERE user_id = $1", [userId]);
    expect(s[0]!.token_hash.toString("hex")).not.toContain(Buffer.from(token).toString("hex"));
  });

  it("signing in again finds the same account and creates nothing new", async () => {
    const user = google();
    await signInAs(new Browser(), user);
    const users = await count("users");
    const b = new Browser();
    expect((await signInAs(b, user)).headers.get("location")).toBe("/app/");
    expect(await count("users")).toBe(users);
    expect((await b.me()).email).toBe(user.email);
  });

  it("email and password: the address is passed to Auth0, and the sign-up screen is asked for", async () => {
    const b = new Browser();
    const email = `p-${randomBytes(4).toString("hex")}@example.test`;
    const user = { sub: `auth0|${randomBytes(8).toString("hex")}`, email, email_verified: true };
    const res = await signInAs(b, user, `screen_hint=signup&login_hint=${encodeURIComponent(email)}`);
    expect(res.headers.get("location")).toBe("/app/");
    expect(idp.lastAuthorize!.get("login_hint")).toBe(email);
    expect(idp.lastAuthorize!.get("screen_hint")).toBe("signup");
    expect(idp.lastAuthorize!.has("connection")).toBe(false);
  });

  it("an email-and-password account and Google with the same verified address are one account", async () => {
    const email = `both-${randomBytes(4).toString("hex")}@example.test`;
    const pw = new Browser();
    await signInAs(pw, { sub: `auth0|${randomBytes(8).toString("hex")}`, email, email_verified: true });
    const g = new Browser();
    await signInAs(g, { sub: `google-oauth2|${randomBytes(8).toString("hex")}`, email: email.toUpperCase(), email_verified: true });
    expect(await count("users WHERE lower(email) = lower($1)", [email])).toBe(1);
    const { rows } = await t.db.query<{ id: string }>("SELECT id FROM users WHERE lower(email) = lower($1)", [email]);
    expect(await count("user_identities WHERE user_id = $1", [rows[0]!.id])).toBe(2);
    expect(await count("audit_log WHERE target_user_id = $1 AND action = 'identity.linked'", [rows[0]!.id])).toBe(1);
    expect((await g.me()).signed_in).toBe(true);
  });

  it("an unverified email address can't sign in or create an account", async () => {
    const b = new Browser();
    const email = `unverified-${randomBytes(4).toString("hex")}@example.test`;
    const res = await signInAs(b, { sub: `auth0|${randomBytes(8).toString("hex")}`, email, email_verified: false });
    expect(res.headers.get("location")).toBe("/?auth=verify_email");
    expect(await count("users WHERE email = $1", [email])).toBe(0);
    expect((await b.me()).signed_in).toBe(false);
  });

  it("a suspended account can't sign in", async () => {
    const user = google();
    await signInAs(new Browser(), user);
    await t.db.query("UPDATE users SET status = 'suspended' WHERE email = $1", [user.email]);
    const b = new Browser();
    expect((await signInAs(b, user)).headers.get("location")).toBe("/?auth=suspended");
    expect(b.jar.has(SESSION_COOKIE)).toBe(false);
  });

  it("a new account can't be created from a blocked network, but existing accounts still sign in", async () => {
    const existing = google();
    await signInAs(new Browser("198.51.100.9"), existing);
    await t.db.query("INSERT INTO ip_blocklist (ip_hash, reason) VALUES ($1, 'test')", [hashIp("198.51.100.9", TEST_PEPPER)]);
    expect((await signInAs(new Browser("198.51.100.9"), google())).headers.get("location")).toBe("/?auth=blocked");
    expect((await signInAs(new Browser("198.51.100.9"), existing)).headers.get("location")).toBe("/app/");
  });

  it("records a second factor when Auth0 reports one", async () => {
    const user = { ...google(), amr: ["mfa"] };
    await signInAs(new Browser(), user);
    const { rows } = await t.db.query<{ mfa: boolean }>("SELECT s.mfa FROM sessions s JOIN users u ON u.id = s.user_id WHERE u.email = $1", [user.email]);
    expect(rows[0]!.mfa).toBe(true);
  });
});

describe("refusals: a forged, replayed or tampered sign-in never starts a session", () => {
  it("the person cancelled at Auth0", async () => {
    const b = new Browser();
    await startSignIn(b);
    const res = await b.go(routes.callback, "/api/auth/callback?error=access_denied&error_description=User%20cancelled");
    expect(res.headers.get("location")).toBe("/?auth=cancelled");
    expect(b.jar.has(SIGNIN_COOKIE)).toBe(false);
  });

  it("no sign-in cookie (expired, or a callback started in another browser)", async () => {
    const victim = new Browser();
    const callback = idp.authorize(await startSignIn(new Browser()), google());
    const before = idp.tokenRequests;
    const res = await victim.go(routes.callback, callback);
    expect(res.headers.get("location")).toBe("/?auth=expired");
    expect(victim.jar.has(SESSION_COOKIE)).toBe(false);
    expect(idp.tokenRequests).toBe(before); // the code was never sent to Auth0
  });

  it("a tampered sign-in cookie", async () => {
    const b = new Browser();
    const callback = idp.authorize(await startSignIn(b), google());
    const sealed = b.jar.get(SIGNIN_COOKIE)!;
    b.jar.set(SIGNIN_COOKIE, sealed.slice(0, -4) + (sealed.endsWith("AAAA") ? "BBBB" : "AAAA"));
    expect((await b.go(routes.callback, callback)).headers.get("location")).toBe("/?auth=expired");
  });

  it("a state that doesn't match this browser's sign-in", async () => {
    const b = new Browser();
    const callback = new URL(idp.authorize(await startSignIn(b), google()));
    callback.searchParams.set("state", "forged-state");
    const before = idp.tokenRequests;
    expect((await b.go(routes.callback, callback.pathname + callback.search)).headers.get("location")).toBe("/?auth=failed");
    expect(idp.tokenRequests).toBe(before); // refused before the code was used
  });

  it("a code that was already used", async () => {
    const b = new Browser();
    const callback = idp.authorize(await startSignIn(b), google());
    const sealed = b.jar.get(SIGNIN_COOKIE)!;
    expect((await b.go(routes.callback, callback)).headers.get("location")).toBe("/app/");
    const replay = new Browser();
    replay.jar.set(SIGNIN_COOKIE, sealed);
    expect((await replay.go(routes.callback, callback)).headers.get("location")).toBe("/?auth=failed");
    expect(replay.jar.has(SESSION_COOKIE)).toBe(false);
  });

  for (const tamper of ["nonce", "audience", "issuer", "signature", "expired", "alg_none"] as const) {
    it(`an ID token with the wrong ${tamper}`, async () => {
      const b = new Browser();
      const user = google();
      const callback = idp.authorize(await startSignIn(b), user);
      idp.tamper = tamper;
      expect((await b.go(routes.callback, callback)).headers.get("location")).toBe("/?auth=failed");
      expect(b.jar.has(SESSION_COOKIE)).toBe(false);
      expect(await count("users WHERE email = $1", [user.email])).toBe(0);
    });
  }

  it("the wrong client secret", async () => {
    const wrong = makeRoutes({ ...idp, clientSecret: "not-the-secret" });
    const b = new Browser();
    expect((await signInAs(b, google(), undefined, wrong)).headers.get("location")).toBe("/?auth=failed");
  });

  it("Auth0 unreachable: a plain message, not an error page", async () => {
    const down = makeRoutes({ ...idp, issuer: "http://127.0.0.1:9/" });
    const res = await new Browser().go(down.login, "/api/auth/login");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/?auth=unavailable");
  });

  it("only same-site paths are returned to after sign-in", async () => {
    expect(safeReturnTo("/app/keys.html")).toBe("/app/keys.html");
    for (const bad of ["https://evil.test/", "//evil.test", "/\\evil.test", "javascript:alert(1)", "/api/auth/logout", "app", null]) {
      expect(safeReturnTo(bad)).toBe("/app/");
    }
    const b = new Browser();
    expect((await signInAs(b, google(), "return_to=%2F%2Fevil.test")).headers.get("location")).toBe("/app/");
    const b2 = new Browser();
    expect((await signInAs(b2, google(), "return_to=%2Fapp%2F")).headers.get("location")).toBe("/app/");
  });

  it("only known connections and real email addresses are passed on", async () => {
    await startSignIn(new Browser(), "connection=evil-idp&login_hint=not-an-email&screen_hint=admin");
    for (const k of ["connection", "login_hint", "screen_hint"]) expect(idp.lastAuthorize!.has(k)).toBe(false);
  });
});

describe("sessions and sign-out", () => {
  it("/api/me when signed out", async () => {
    const res = await new Browser().go(meRoute, "/api/me");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ signed_in: false });
  });

  it("a session ends after 7 days unused, after 30 days in all, or when the account is suspended", async () => {
    for (const age of ["idle", "absolute", "suspended", "revoked_all"] as const) {
      const b = new Browser();
      const user = google();
      await signInAs(b, user);
      expect((await b.me()).signed_in).toBe(true);
      const { rows } = await t.db.query<{ id: string }>("SELECT id FROM users WHERE email = $1", [user.email]);
      const userId = rows[0]!.id;
      if (age === "idle") await t.db.query("UPDATE sessions SET last_seen_at = now() - interval '8 days' WHERE user_id = $1", [userId]);
      if (age === "absolute") await t.db.query("UPDATE sessions SET expires_at = now() - interval '1 second' WHERE user_id = $1", [userId]);
      if (age === "suspended") await t.db.query("UPDATE users SET status = 'suspended' WHERE id = $1", [userId]);
      if (age === "revoked_all") expect(await revokeUserSessions(t.db, userId)).toBe(1);
      expect((await b.me()).signed_in, age).toBe(false);
    }
  });

  it("a forged session cookie is just signed out", async () => {
    const b = new Browser();
    b.jar.set(SESSION_COOKIE, randomBytes(32).toString("base64url"));
    expect((await b.me()).signed_in).toBe(false);
    b.jar.set(SESSION_COOKIE, "x'; DROP TABLE users; --");
    expect((await b.me()).signed_in).toBe(false);
  });

  it("sign-out ends the session here and sends the browser to Auth0's sign-out", async () => {
    const b = new Browser();
    await signInAs(b, google());
    const res = await b.go(routes.logout, "/api/auth/logout", { method: "POST", headers: { origin: SITE } });
    expect(res.status).toBe(303);
    const to = new URL(res.headers.get("location")!);
    expect(`${to.origin}${to.pathname}`).toBe(`${idp.issuer}v2/logout`);
    expect(to.searchParams.get("returnTo")).toBe(`${SITE}/`);
    expect(to.searchParams.get("client_id")).toBe(idp.clientId);
    expect(b.jar.has(SESSION_COOKIE)).toBe(false);
    expect(await count("sessions WHERE revoked_at IS NOT NULL")).toBeGreaterThan(0);
  });

  it("the old session cookie doesn't work after sign-out", async () => {
    const b = new Browser();
    await signInAs(b, google());
    const stolen = b.jar.get(SESSION_COOKIE)!;
    await b.go(routes.logout, "/api/auth/logout", { method: "POST", headers: { origin: SITE } });
    const thief = new Browser();
    thief.jar.set(SESSION_COOKIE, stolen);
    expect((await thief.me()).signed_in).toBe(false);
  });

  it("sign-out from another site, or by a plain link, is refused", async () => {
    const b = new Browser();
    await signInAs(b, google());
    expect((await b.go(routes.logout, "/api/auth/logout", { method: "POST", headers: { origin: "https://evil.test" } })).status).toBe(403);
    expect((await b.go(routes.logout, "/api/auth/logout", { method: "POST" })).status).toBe(403);
    expect((await b.go(routes.logout, "/api/auth/logout")).status).toBe(405);
    expect((await b.me()).signed_in).toBe(true);
  });

  it("uses the standard OpenID sign-out when Auth0 offers it", async () => {
    const rp = await startMockOidc({ callbackUrl: `${SITE}/api/auth/callback`, endSession: true });
    try {
      const r = makeRoutes(rp);
      const res = await new Browser().go(r.logout, "/api/auth/logout", { method: "POST", headers: { origin: SITE } });
      const to = new URL(res.headers.get("location")!);
      expect(`${to.origin}${to.pathname}`).toBe(`${rp.issuer}oidc/logout`);
      expect(to.searchParams.get("post_logout_redirect_uri")).toBe(`${SITE}/`);
    } finally {
      await rp.close();
    }
  });
});

describe("what the log keeps", () => {
  it("no email address, code, state or token reaches the log", async () => {
    const b = new Browser();
    const user = google();
    const location = await startSignIn(b);
    const callback = idp.authorize(location, user);
    await b.go(routes.callback, callback);
    const cb = new URL(callback);
    const secrets = [user.email!, cb.searchParams.get("code")!, cb.searchParams.get("state")!, b.jar.get(SESSION_COOKIE)!, new URL(location).searchParams.get("nonce")!];
    const text = logLines.join("\n");
    expect(logLines.length).toBeGreaterThan(0);
    for (const s of secrets) expect(text.includes(s), s.slice(0, 6)).toBe(false);
  });
});

describe("settings", () => {
  it("names every missing setting, and never prints a value", () => {
    expect(() => loadAuthConfig({ LESSUSAGE_AUTH0_CLIENT_SECRET: "topsecret" })).toThrow(
      /LESSUSAGE_SITE_URL, LESSUSAGE_AUTH0_DOMAIN, LESSUSAGE_AUTH0_CLIENT_ID, LESSUSAGE_SESSION_SECRET$/,
    );
    let message = "";
    try {
      loadAuthConfig({ LESSUSAGE_AUTH0_CLIENT_SECRET: "topsecret", LESSUSAGE_SESSION_SECRET: "c0ffee" });
    } catch (err) {
      message = String(err);
    }
    expect(message).toMatch(/LESSUSAGE_SESSION_SECRET \(at least 32 random bytes, as hex\)/);
    expect(message).not.toContain("topsecret");
    expect(message).not.toContain("c0ffee");
  });

  it("a bare Auth0 domain becomes its https issuer", () => {
    const c = loadAuthConfig({
      LESSUSAGE_SITE_URL: "https://lessusage.test/some/path",
      LESSUSAGE_AUTH0_DOMAIN: "tenant.us.auth0.com",
      LESSUSAGE_AUTH0_CLIENT_ID: "id",
      LESSUSAGE_AUTH0_CLIENT_SECRET: "secret",
      LESSUSAGE_SESSION_SECRET: "ab".repeat(32),
    });
    expect(c.oidc.issuer).toBe("https://tenant.us.auth0.com/");
    expect(c.oidc.redirectUri).toBe("https://lessusage.test/api/auth/callback");
    expect(c.trialDays).toBe(90);
  });
});
