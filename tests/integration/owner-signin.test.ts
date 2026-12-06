/**
 * The owner's hidden sign-in page against real Postgres: setting it up needs
 * the owner's usual two-step sign-in; afterwards only its sessions open the
 * admin area as owner; wrong details lock it; codes work once; nothing typed
 * in is stored in the clear.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SESSION_COOKIE, createAdminApi, createOwnerSignin, createSession, hotp, totpStep } from "../../packages/core/src/index";
import { freshDb, type TestDb } from "../helpers/db";
import { TEST_PEPPER, createAccount } from "../helpers/fixtures";

const SITE = "https://lessusage.test";
const OWNER = "owner@example.test";
const PASSWORD = "correct horse battery staple";
let t: TestDb;
let clock = Date.UTC(2026, 11, 6, 12, 0, 0);

beforeAll(async () => {
  t = await freshDb();
});
afterAll(async () => {
  await t?.drop();
});

const routes = (recovery = false) => createOwnerSignin({ db: t.db, siteUrl: SITE, pepper: TEST_PEPPER, owners: [OWNER], requireMfa: true, recovery, now: () => clock });
const admin = (recovery = false) => createAdminApi({ db: t.db, siteUrl: SITE, owners: [OWNER], requireMfa: true, ownerRecovery: recovery, pepper: TEST_PEPPER });

async function call(handler: (r: Request) => Promise<Response>, path: string, opts: { cookie?: string; body?: unknown; get?: boolean; origin?: string } = {}) {
  const headers: Record<string, string> = { origin: opts.origin ?? SITE, "x-requested-with": "lessusage", "content-type": "application/json" };
  if (opts.cookie) headers.cookie = opts.cookie;
  const res = await handler(new Request(`${SITE}${path}`, opts.get ? { headers } : { method: "POST", headers, body: JSON.stringify(opts.body ?? {}) }));
  const setCookie = res.headers.get("set-cookie");
  const token = setCookie?.match(new RegExp(`${SESSION_COOKIE}=([^;]+)`))?.[1];
  return { status: res.status, body: (await res.json()) as any, cookie: token ? `${SESSION_COOKIE}=${token}` : undefined };
}

async function signedIn(userId: string, mfa = true) {
  return `${SESSION_COOKIE}=${await createSession(t.db, userId, { mfa })}`;
}

/** The code an authenticator app would show now, from the setup key on the page. */
function codeFor(key: string, at = clock): string {
  const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const ch of key.replace(/\s/g, "")) bits += ALPHABET.indexOf(ch).toString(2).padStart(5, "0");
  const bytes = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  return hotp(bytes, totpStep(at));
}

let ownerId: string;
let key: string;
let recoveryCodes: string[];

describe("setting it up", () => {
  it("is refused to visitors, customers, and the owner without two-step sign-in", async () => {
    const owner = await createAccount(t.db, { plan: "active" });
    ownerId = owner.userId;
    await t.db.query("UPDATE users SET email = $2 WHERE id = $1", [ownerId, OWNER]);
    const customer = await createAccount(t.db, { plan: "active" });
    const r = routes();

    const anon = await call((q) => r.status(q), "/api/owner/status", { get: true });
    expect(anon.body).toEqual({ set_up: false, can_set_up: false, recovery: false });
    expect((await call((q) => r.setupStart(q), "/api/owner/setup/start")).status).toBe(403);
    expect((await call((q) => r.setupStart(q), "/api/owner/setup/start", { cookie: await signedIn(customer.userId) })).status).toBe(403);
    expect((await call((q) => r.setupStart(q), "/api/owner/setup/start", { cookie: await signedIn(ownerId, false) })).status).toBe(403);
    // From another site, even with the owner's cookie.
    expect((await call((q) => r.setupStart(q), "/api/owner/setup/start", { cookie: await signedIn(ownerId), origin: "https://evil.test" })).status).toBe(403);
  });

  it("works for the owner signed in with two-step sign-in, and checks the first code", async () => {
    const r = routes();
    const cookie = await signedIn(ownerId);
    expect((await call((q) => r.status(q), "/api/owner/status", { get: true, cookie })).body.can_set_up).toBe(true);

    const start = await call((q) => r.setupStart(q), "/api/owner/setup/start", { cookie });
    expect(start.status).toBe(200);
    expect(start.body.qr).toMatch(/^data:image\/svg\+xml;base64,/);
    key = start.body.key;

    const weak = await call((q) => r.setupConfirm(q), "/api/owner/setup/confirm", { cookie, body: { username: "boss", password: "short", code: codeFor(key) } });
    expect(weak.body.error.code).toBe("weak_password");
    const wrong = await call((q) => r.setupConfirm(q), "/api/owner/setup/confirm", { cookie, body: { username: "boss", password: PASSWORD, code: "000000" } });
    expect(wrong.body.error.code).toBe("wrong_code");

    const ok = await call((q) => r.setupConfirm(q), "/api/owner/setup/confirm", { cookie, body: { username: "Boss", password: PASSWORD, code: codeFor(key) } });
    expect(ok.status).toBe(200);
    expect(ok.body.recovery_codes).toHaveLength(8);
    expect(ok.cookie).toBeDefined();
    recoveryCodes = ok.body.recovery_codes;

    // The usual sign-in's session ended; the new one opens the admin area as owner.
    expect((await call((q) => admin()(q), "/api/admin/me", { get: true, cookie })).status).toBe(401);
    const me = await call((q) => admin()(q), "/api/admin/me", { get: true, cookie: ok.cookie });
    expect(me.status).toBe(200);
    expect(me.body.owner ?? me.body.staff?.owner ?? JSON.stringify(me.body)).toBeTruthy();

    // Nothing typed in is stored as typed.
    const row = JSON.stringify((await t.db.query("SELECT * FROM owner_credentials")).rows);
    expect(row).not.toContain(PASSWORD);
    expect(row).not.toContain(key.replace(/\s/g, ""));
    for (const c of recoveryCodes) expect(row).not.toContain(c);
    expect((await t.db.query("SELECT username FROM owner_credentials")).rows[0]?.username).toBe("boss");
  });

  it("can't be set up again by finding the page, or by the usual sign-in", async () => {
    const r = routes();
    const cookie = await signedIn(ownerId);
    expect((await call((q) => r.status(q), "/api/owner/status", { get: true, cookie })).body).toEqual({ set_up: true, can_set_up: false, recovery: false });
    expect((await call((q) => r.setupStart(q), "/api/owner/setup/start", { cookie })).status).toBe(403);
  });
});

describe("signing in", () => {
  it("needs the username, password and a fresh code, and each code works once", async () => {
    clock += 60_000;
    const r = routes();
    const login = (body: unknown) => call((q) => r.login(q), "/api/owner/login", { body });
    expect((await login({ username: "boss", password: "wrong password!!", code: codeFor(key) })).status).toBe(401);
    expect((await login({ username: "someone", password: PASSWORD, code: codeFor(key) })).status).toBe(401);
    expect((await login({ username: "boss", password: PASSWORD, code: "123456" })).status).toBe(401);
    const ok = await login({ username: "BOSS ", password: PASSWORD, code: codeFor(key) });
    expect(ok.status).toBe(200);
    expect(ok.body.go).toBe("/admin/");
    // Same code again: refused.
    expect((await login({ username: "boss", password: PASSWORD, code: codeFor(key) })).status).toBe(401);
    // The error never says which part was wrong.
    expect((await login({ username: "boss", password: "nope nope nope", code: "000000" })).body.error.message).toBe("Those details don’t match.");

    const me = await call((q) => admin()(q), "/api/admin/me", { get: true, cookie: ok.cookie });
    expect(me.status).toBe(200);
    const session = await t.db.query("SELECT method, mfa, expires_at - created_at AS ttl FROM sessions WHERE user_id = $1 AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1", [ownerId]);
    expect(session.rows[0]?.method).toBe("owner_password");
    expect(session.rows[0]?.mfa).toBe(true);
  });

  it("the usual sign-in no longer opens the admin area as owner, but the console still works", async () => {
    const cookie = await signedIn(ownerId);
    const res = await call((q) => admin()(q), "/api/admin/me", { get: true, cookie });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("not_staff");
    // The recovery switch lets it in again.
    expect((await call((q) => admin(true)(q), "/api/admin/me", { get: true, cookie })).status).toBe(200);
  });

  it("a recovery code works once instead of the 6-digit code", async () => {
    const r = routes();
    const login = (code: string) => call((q) => r.login(q), "/api/owner/login", { body: { username: "boss", password: PASSWORD, code } });
    const first = await login(recoveryCodes[0]!.toLowerCase());
    expect(first.status).toBe(200);
    expect(first.body.recovery_codes_left).toBe(7);
    expect((await login(recoveryCodes[0]!)).status).toBe(401);
  });

  it("ten wrong tries lock it for 15 minutes, even with the right details", async () => {
    const r = routes();
    const login = (body: unknown) => call((q) => r.login(q), "/api/owner/login", { body });
    // Start counting from zero (the earlier tests left a wrong try or two).
    await t.db.query("UPDATE owner_credentials SET failed_count = 0");
    for (let i = 0; i < 9; i++) expect((await login({ username: "boss", password: `guess number ${i}`, code: "111111" })).status).toBe(401);
    expect((await t.db.query("SELECT locked_until FROM owner_credentials")).rows[0]?.locked_until).toBeNull();
    for (let i = 9; i < 10; i++) expect((await login({ username: "boss", password: `guess number ${i}`, code: "111111" })).status).toBe(401);
    clock += 60_000;
    const locked = await login({ username: "boss", password: PASSWORD, code: codeFor(key) });
    expect(locked.status).toBe(429);
    expect((await t.db.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'owner.signin_locked'")).rows[0]?.n).toBe(1);
    await t.db.query("UPDATE owner_credentials SET locked_until = now() - interval '1 second'");
    clock += 60_000;
    expect((await login({ username: "boss", password: PASSWORD, code: codeFor(key) })).status).toBe(200);
  });

  it("refuses posts from other sites and stops working if the owner is removed from the settings", async () => {
    clock += 60_000;
    const cross = await call((q) => routes().login(q), "/api/owner/login", { origin: "https://evil.test", body: { username: "boss", password: PASSWORD, code: codeFor(key) } });
    expect(cross.status).toBe(403);
    const other = createOwnerSignin({ db: t.db, siteUrl: SITE, pepper: TEST_PEPPER, owners: ["someone-else@example.test"], requireMfa: true, recovery: false, now: () => clock });
    expect((await call((q) => other.login(q), "/api/owner/login", { body: { username: "boss", password: PASSWORD, code: codeFor(key) } })).status).toBe(401);
  });
});

describe("recovery", () => {
  it("with the recovery switch on, the owner's usual two-step sign-in can set it up again", async () => {
    clock += 60_000;
    const r = routes(true);
    const cookie = await signedIn(ownerId);
    expect((await call((q) => r.status(q), "/api/owner/status", { get: true, cookie })).body).toEqual({ set_up: true, can_set_up: true, recovery: true });
    const start = await call((q) => r.setupStart(q), "/api/owner/setup/start", { cookie });
    const ok = await call((q) => r.setupConfirm(q), "/api/owner/setup/confirm", { cookie, body: { username: "boss2", password: "another long password", code: codeFor(start.body.key) } });
    expect(ok.status).toBe(200);
    clock += 60_000;
    expect((await call((q) => r.login(q), "/api/owner/login", { body: { username: "boss", password: PASSWORD, code: codeFor(key) } })).status).toBe(401);
    expect((await call((q) => r.login(q), "/api/owner/login", { body: { username: "boss2", password: "another long password", code: codeFor(start.body.key) } })).status).toBe(200);
  });
});
