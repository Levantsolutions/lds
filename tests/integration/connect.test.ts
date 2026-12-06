/**
 * One-click connect against real Postgres: an app asks, the signed-in customer
 * allows it on our page, and the app collects its own key, exactly once.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MAX_ACTIVE_KEYS, SESSION_COOKIE, createApiKey, createConnectRoutes, createSession, dbAuthenticator } from "../../packages/core/src/index";
import { freshDb, type TestDb } from "../helpers/db";
import { TEST_PEPPER, createAccount } from "../helpers/fixtures";

const SITE = "https://lessusage.test";
let t: TestDb;
let routes: ReturnType<typeof createConnectRoutes>;
beforeAll(async () => {
  t = await freshDb();
  routes = createConnectRoutes({ db: t.db, siteUrl: SITE, pepper: TEST_PEPPER, keyEnv: "test" });
});
afterAll(async () => {
  await t?.drop();
});

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`${SITE}${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

async function start(app = "claude_desktop", platform = "mac", ip = "203.0.113.7", extra: Record<string, unknown> = {}) {
  const res = await routes.start(post("/api/connect/start", { app, platform, ...extra }), { ip });
  return { status: res.status, body: (await res.json()) as any };
}

async function poll(deviceCode: string) {
  const res = await routes.poll(post("/api/connect/poll", { device_code: deviceCode }));
  return { status: res.status, body: (await res.json()) as any };
}

async function customer() {
  const a = await createAccount(t.db, { plan: "active" });
  const cookie = `${SESSION_COOKIE}=${await createSession(t.db, a.userId, { mfa: false })}`;
  const info = async (code: string, ip = "203.0.113.7") => {
    const res = await routes.info(new Request(`${SITE}/api/connect/info?code=${code}`, { headers: { cookie } }), { ip });
    return { status: res.status, body: (await res.json()) as any };
  };
  const decide = async (code: string, allow: boolean, headers: Record<string, string> = {}, extra: Record<string, unknown> = {}) => {
    const res = await routes.decide(post("/api/connect/decide", { code, allow, ...extra }, { cookie, origin: SITE, "x-requested-with": "lessusage", ...headers }));
    return { status: res.status, body: (await res.json()) as any };
  };
  return { ...a, info, decide };
}

describe("one-click connect", () => {
  it("start → Allow → the app collects a working key once, named after the app", async () => {
    const s = await start();
    expect(s.status).toBe(201);
    expect(s.body.device_code).toMatch(/^lu_dc_[A-Za-z0-9_-]{43}$/);
    expect(s.body.user_code).toMatch(/^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/);
    expect(s.body.verification_url).toBe(`${SITE}/app/connect.html?code=${s.body.user_code}`);
    expect(s.body.expires_in).toBe(600);

    expect((await poll(s.body.device_code)).body).toEqual({ status: "pending" });

    const c = await customer();
    const info = await c.info(s.body.user_code);
    expect(info.status).toBe(200);
    expect(info.body).toMatchObject({ app_label: "Claude desktop", platform_label: "Mac", key_name: "Claude desktop (Mac)", different_network: false });

    expect((await c.decide(s.body.user_code, true)).body).toEqual({ allowed: true, app_label: "Claude desktop", also: [] });

    const got = await poll(s.body.device_code);
    expect(got.body).toMatchObject({ status: "approved", name: "Claude desktop (Mac)", endpoint: SITE });
    expect(got.body.key).toMatch(/^lu_test_[A-Za-z0-9]{40}$/);
    // Handed out once only.
    expect((await poll(s.body.device_code)).body).toEqual({ status: "claimed" });

    // The key works, belongs to the customer, and isn't stored anywhere in the clear.
    const auth = await dbAuthenticator(t.db, TEST_PEPPER)(new Request("https://relay.test", { headers: { authorization: `Bearer ${got.body.key}` } }));
    expect(auth?.userId).toBe(c.userId);
    const { rows } = await t.db.query("SELECT * FROM connect_codes WHERE user_code = $1", [s.body.user_code]);
    expect(JSON.stringify(rows)).not.toContain(got.body.key.slice(8));
    expect(rows[0]).toMatchObject({ decided_by: c.userId, allowed: true });

    const audit = await t.db.query<{ action: string; details: any }>("SELECT action, details FROM audit_log WHERE target_user_id = $1 ORDER BY id", [c.userId]);
    expect(audit.rows.map((r) => r.action)).toEqual(["connect.allowed", "key.created"]);
    expect(audit.rows[1]!.details).toMatchObject({ via: "connect", app: "claude_desktop", platform: "mac" });
  });

  it("Don't allow: the app is told no, and no key is made", async () => {
    const s = await start("vscode", "windows");
    const c = await customer();
    expect((await c.decide(s.body.user_code, false)).status).toBe(200);
    expect((await poll(s.body.device_code)).body).toEqual({ status: "denied" });
    const { rows } = await t.db.query("SELECT count(*)::int AS n FROM api_keys WHERE user_id = $1", [c.userId]);
    expect(rows[0]).toEqual({ n: 2 - 1 }); // only the fixture's own key
  });

  it("a decided or expired link can't be used again", async () => {
    const s = await start();
    const c = await customer();
    await c.decide(s.body.user_code, true);
    expect((await c.decide(s.body.user_code, true)).status).toBe(404);
    expect((await c.info(s.body.user_code)).status).toBe(404);

    const late = await start();
    await t.db.query("UPDATE connect_codes SET expires_at = now() - interval '1 second' WHERE user_code = $1", [late.body.user_code]);
    const info = await c.info(late.body.user_code);
    expect(info.status).toBe(404);
    expect(info.body.error.message).toMatch(/expired/);
    expect((await poll(late.body.device_code)).body).toEqual({ status: "expired" });
  });

  it("warns when the request came from a different network", async () => {
    const s = await start("claude_desktop", "mac", "198.51.100.1");
    const c = await customer();
    expect((await c.info(s.body.user_code, "203.0.113.99")).body.different_network).toBe(true);
  });

  it("refuses when the account already has the most keys", async () => {
    const s = await start();
    const c = await customer();
    for (let i = 1; i < MAX_ACTIVE_KEYS; i++) await createApiKey(t.db, c.userId, { name: `k${i}`, env: "test", pepper: TEST_PEPPER });
    const r = await c.decide(s.body.user_code, true);
    expect(r.status).toBe(409);
    expect(r.body.error.message).toMatch(/Access keys page/);
  });

  it("Allow only works from our own page, signed in", async () => {
    const s = await start();
    const c = await customer();
    expect((await c.decide(s.body.user_code, true, { origin: "https://evil.test" })).status).toBe(403);
    expect((await c.decide(s.body.user_code, true, { "x-requested-with": "" })).status).toBe(403);
    const signedOut = await routes.decide(post("/api/connect/decide", { code: s.body.user_code, allow: true }, { origin: SITE, "x-requested-with": "lessusage" }));
    expect(signedOut.status).toBe(401);
    expect((await poll(s.body.device_code)).body).toEqual({ status: "pending" });
  });

  it("offers other apps on the page; only the ones the customer kept ticked go back to the app", async () => {
    const s = await start("claude_desktop", "mac", "203.0.113.7", { offer: ["claude_code", "codex"] });
    const c = await customer();
    const info = await c.info(s.body.user_code);
    expect(info.body.also_offered).toEqual([
      { id: "claude_code", label: "Claude Code (the Code tab in Claude desktop, and the terminal)" },
      { id: "codex", label: "Codex" },
    ]);
    // Only what was offered can be chosen.
    expect((await c.decide(s.body.user_code, true, {}, { also: ["gemini_cli"] })).status).toBe(400);
    expect((await c.decide(s.body.user_code, true, {}, { also: ["claude_code"] })).body).toMatchObject({ allowed: true, also: ["claude_code"] });
    expect((await poll(s.body.device_code)).body).toMatchObject({ status: "approved", also: ["claude_code"] });
    const audit = await t.db.query<{ details: any }>("SELECT details FROM audit_log WHERE target_user_id = $1 AND action = 'connect.allowed'", [c.userId]);
    expect(audit.rows[0]!.details.also).toEqual(["claude_code"]);

    // Nothing offered, nothing chosen; unknown apps can't be offered.
    const plain = await start();
    expect((await c.info(plain.body.user_code)).body.also_offered).toEqual([]);
    expect((await start("claude_desktop", "mac", "203.0.113.7", { offer: ["notepad"] })).status).toBe(400);
    expect((await start("claude_desktop", "mac", "203.0.113.7", { offer: "claude_code" })).status).toBe(400);
  });

  it("the newer coding agents connect themselves and can be offered by another app", async () => {
    const c = await customer();
    for (const [app, label] of [["copilot_cli", "GitHub Copilot CLI"], ["cline", "Cline"], ["kiro", "Kiro"], ["antigravity", "Antigravity"]] as const) {
      const s = await start(app, "linux");
      expect(s.status, app).toBe(201);
      expect((await c.info(s.body.user_code)).body).toMatchObject({ app_label: label, key_name: `${label} (Linux)` });
      expect((await c.decide(s.body.user_code, true)).body.allowed).toBe(true);
      expect((await poll(s.body.device_code)).body).toMatchObject({ status: "approved", name: `${label} (Linux)` });
    }
    const offer = ["copilot_cli", "cline", "kiro", "antigravity"];
    const s = await start("claude_desktop", "mac", "203.0.113.7", { offer });
    expect((await c.info(s.body.user_code)).body.also_offered.map((o: any) => o.id)).toEqual(offer);
    expect((await c.decide(s.body.user_code, true, {}, { also: ["kiro"] })).body).toMatchObject({ allowed: true, also: ["kiro"] });
  });

  it("rejects unknown apps, platforms and malformed codes", async () => {
    expect((await start("notepad", "mac")).status).toBe(400);
    expect((await start("claude_desktop", "amiga")).status).toBe(400);
    expect((await poll("lu_dc_short")).status).toBe(400);
    expect((await poll(`lu_dc_${"A".repeat(43)}`)).body).toEqual({ status: "expired" });
    const c = await customer();
    expect((await c.info("not-a-code")).status).toBe(404);
  });
});
