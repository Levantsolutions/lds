/**
 * The owner's hidden sign-in page against real Postgres: a username and
 * password set in the environment; only its sessions open the admin area as
 * owner while they're set; ten wrong tries lock it.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SESSION_COOKIE, createAdminApi, createOwnerSignin, createSession } from "../../packages/core/src/index";
import { freshDb, type TestDb } from "../helpers/db";
import { TEST_PEPPER, createAccount } from "../helpers/fixtures";

const SITE = "https://lessusage.test";
const OWNER = "owner@example.test";
const USER = "boss";
const PASSWORD = "correct horse battery staple";
let t: TestDb;
let ownerId: string;

beforeAll(async () => {
  t = await freshDb();
  const owner = await createAccount(t.db, { plan: "active" });
  ownerId = owner.userId;
  await t.db.query("UPDATE users SET email = $2, email_verified = true WHERE id = $1", [ownerId, OWNER]);
});
afterAll(async () => {
  await t?.drop();
});

const routes = (username: string | undefined = USER, password: string | undefined = PASSWORD) =>
  createOwnerSignin({ db: t.db, siteUrl: SITE, pepper: TEST_PEPPER, owners: [OWNER], username, password });
const admin = (ownerSignin = true) => createAdminApi({ db: t.db, siteUrl: SITE, owners: [OWNER], requireMfa: true, ownerSignin, pepper: TEST_PEPPER });

async function call(handler: (r: Request) => Promise<Response>, path: string, opts: { cookie?: string; body?: unknown; get?: boolean; origin?: string } = {}) {
  const headers: Record<string, string> = { origin: opts.origin ?? SITE, "x-requested-with": "lessusage", "content-type": "application/json" };
  if (opts.cookie) headers.cookie = opts.cookie;
  const res = await handler(new Request(`${SITE}${path}`, opts.get ? { headers } : { method: "POST", headers, body: JSON.stringify(opts.body ?? {}) }));
  const token = res.headers.get("set-cookie")?.match(new RegExp(`${SESSION_COOKIE}=([^;]+)`))?.[1];
  return { status: res.status, body: (await res.json()) as any, cookie: token ? `${SESSION_COOKIE}=${token}` : undefined };
}
const login = (body: unknown, r = routes()) => call((q) => r.login(q), "/api/owner/login", { body });
const resetGuard = () => t.db.query("UPDATE owner_signin_guard SET failed_count = 0, locked_until = NULL");

describe("owner sign-in", () => {
  it("signs in with the username and password, straight into the control panel as owner", async () => {
    const ok = await login({ username: " Boss", password: PASSWORD });
    expect(ok.status).toBe(200);
    expect(ok.body.go).toBe("/admin/");
    const me = await call((q) => admin()(q), "/api/admin/me", { get: true, cookie: ok.cookie });
    expect(me.status).toBe(200);
    const s = await t.db.query("SELECT method, expires_at - created_at AS ttl FROM sessions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1", [ownerId]);
    expect(s.rows[0]?.method).toBe("owner_password");
    expect((await t.db.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'owner.signed_in'")).rows[0]?.n).toBe(1);
  });

  it("refuses wrong details without saying which part was wrong", async () => {
    for (const body of [{ username: USER, password: "wrong password!!" }, { username: "someone", password: PASSWORD }, {}]) {
      const r = await login(body);
      expect(r.status).toBe(401);
      expect(r.body.error.message).toBe("Those details don’t match.");
    }
    await resetGuard();
  });

  it("doesn't work until a username and a password of 12+ characters are set", async () => {
    expect((await login({ username: "", password: "" }, routes(undefined, undefined))).status).toBe(401);
    expect((await login({ username: USER, password: "short" }, routes(USER, "short"))).status).toBe(401);
    await resetGuard();
  });

  it("while set, the usual sign-in opens the console but not the control panel as owner", async () => {
    const cookie = `${SESSION_COOKIE}=${await createSession(t.db, ownerId, { mfa: true })}`;
    const res = await call((q) => admin()(q), "/api/admin/me", { get: true, cookie });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("not_staff");
    // With no username and password set, the usual sign-in works as before.
    expect((await call((q) => admin(false)(q), "/api/admin/me", { get: true, cookie })).status).toBe(200);
  });

  it("ten wrong tries lock it for 15 minutes, even with the right details", async () => {
    await resetGuard();
    for (let i = 0; i < 9; i++) expect((await login({ username: USER, password: `guess number ${i}` })).status).toBe(401);
    expect((await t.db.query("SELECT locked_until FROM owner_signin_guard")).rows[0]?.locked_until).toBeNull();
    expect((await login({ username: USER, password: "guess number 9" })).status).toBe(401);
    expect((await login({ username: USER, password: PASSWORD })).status).toBe(429);
    expect((await t.db.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'owner.signin_locked'")).rows[0]?.n).toBe(1);
    await t.db.query("UPDATE owner_signin_guard SET locked_until = now() - interval '1 second'");
    expect((await login({ username: USER, password: PASSWORD })).status).toBe(200);
  });

  it("refuses posts from other sites, and an owner address with no account", async () => {
    expect((await call((q) => routes().login(q), "/api/owner/login", { origin: "https://evil.test", body: { username: USER, password: PASSWORD } })).status).toBe(403);
    const other = createOwnerSignin({ db: t.db, siteUrl: SITE, pepper: TEST_PEPPER, owners: ["nobody@example.test"], username: USER, password: PASSWORD });
    expect((await login({ username: USER, password: PASSWORD }, other)).status).toBe(401);
  });
});
