/**
 * Self-host (PLAN §11): signed licences, GET /api/license, the Self-host
 * checkout, and the add-on's self-host mode end to end, where files go from
 * the computer straight to the customer's own AI provider and never to Less
 * Usage. Real Postgres; the provider and Stripe are stand-ins.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  GRACE_DAYS,
  SESSION_COOKIE,
  createAuthRoutes,
  createBillingRoutes,
  createLicenseRoutes,
  createLogger,
  createSession,
  licenseKeysFrom,
  loadLicenseKeys,
  signLicense,
  verifyLicense,
} from "../../packages/core/src/index";
import { Connector } from "../../client/node/src/connect";
import { Folders } from "../../client/node/src/files";
import { providerForKey, readLicense } from "../../client/node/src/selfhost";
import { askAboutFiles, type ToolContext } from "../../client/node/src/tools";
import { canary } from "../helpers/canary";
import { freshDb, type TestDb } from "../helpers/db";
import { TEST_PEPPER, createAccount } from "../helpers/fixtures";
import { FakeGateway, signedEvent, subscriptionObject } from "../support/fake-billing";

const SITE = "https://lessusage.test";
const SECRET = "ab".repeat(32);
const OTHER = "cd".repeat(32);
const DAY = 86_400_000;
let t: TestDb;
const lines: string[] = [];
const logger = createLogger({ write: (l) => lines.push(l) });

beforeAll(async () => {
  t = await freshDb();
});
afterAll(async () => {
  await t?.drop();
});

async function selfHostPlan(userId: string, status = "active", periodEnd = new Date(Date.now() + 20 * DAY)) {
  await t.db.query("INSERT INTO subscriptions (user_id, plan, status, current_period_end, stripe_subscription_id) VALUES ($1, 'self_host', $2, $3, $4)", [
    userId,
    status,
    periodEnd,
    `sub_sh_${userId.slice(0, 8)}`,
  ]);
}

const get = (key: string | null) => new Request(`${SITE}/api/license`, { headers: key ? { authorization: `Bearer ${key}` } : {} });
const meta = { requestId: "lic-1" };

describe("licences", () => {
  it("are signed with a key derived from the server secret, and anything changed fails", () => {
    const keys = licenseKeysFrom(SECRET);
    expect(licenseKeysFrom(SECRET).publicJwk).toEqual(keys.publicJwk); // the same secret, the same key
    expect(licenseKeysFrom(OTHER).publicJwk).not.toEqual(keys.publicJwk);
    const now = new Date();
    const { token, payload } = signLicense(keys, { sub: "user-1", exp: new Date(now.getTime() + DAY), now });
    expect(verifyLicense(keys.publicJwk, token, now)).toEqual(payload);
    expect(payload).toMatchObject({ v: 1, sub: "user-1", plan: "self_host" });

    const [body, sig] = token.split(".") as [string, string];
    const forged = Buffer.from(JSON.stringify({ ...payload, exp: payload.exp + 365 * 86_400 })).toString("base64url");
    expect(verifyLicense(keys.publicJwk, `${forged}.${sig}`, now)).toBeNull();
    const tampered = `${sig.slice(0, -2)}${sig.endsWith("AA") ? "BB" : "AA"}`; // always differs from the real signature
    expect(verifyLicense(keys.publicJwk, `${body}.${tampered}`, now)).toBeNull();
    expect(verifyLicense(licenseKeysFrom(OTHER).publicJwk, token, now)).toBeNull();
    expect(verifyLicense(keys.publicJwk, token, new Date(now.getTime() + 2 * DAY))).toBeNull(); // expired
    expect(verifyLicense(keys.publicJwk, "nonsense", now)).toBeNull();
  });

  it("need a proper secret", () => {
    expect(() => licenseKeysFrom("short")).toThrow();
    expect(loadLicenseKeys({})).toBeNull();
    expect(loadLicenseKeys({ LESSUSAGE_SESSION_SECRET: SECRET })?.publicJwk).toEqual(licenseKeysFrom(SECRET).publicJwk);
    expect(loadLicenseKeys({ LESSUSAGE_SESSION_SECRET: SECRET, LESSUSAGE_LICENSE_SECRET: OTHER })?.publicJwk).toEqual(licenseKeysFrom(OTHER).publicJwk);
  });
});

describe("GET /api/license", () => {
  const routes = () => createLicenseRoutes({ db: t.db, pepper: TEST_PEPPER, keys: licenseKeysFrom(SECRET), logger });

  it("using your own key is part of the plan: any live plan gets a licence, good until the paid period ends plus grace", async () => {
    const ended = await createAccount(t.db, { plan: "canceled" });
    const none = await routes().issue(get(ended.key), meta);
    expect(none.status).toBe(402);
    expect(((await none.json()) as any).error.message).toMatch(/plan has ended/);

    const trial = await createAccount(t.db, { plan: "trialing", trialDays: 30 });
    const tr = (await (await routes().issue(get(trial.key), meta)).json()) as any;
    expect(Math.abs(verifyLicense(tr.public_key, tr.license)!.exp * 1000 - (Date.now() + (30 + GRACE_DAYS) * DAY))).toBeLessThan(5000);

    const a = await createAccount(t.db, { plan: null });
    const periodEnd = new Date(Date.now() + 20 * DAY);
    await selfHostPlan(a.userId, "active", periodEnd);
    lines.length = 0;
    const res = await routes().issue(get(a.key), meta);
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    const p = verifyLicense(body.public_key, body.license)!;
    expect(p.sub).toBe(a.userId);
    expect(Math.abs(p.exp * 1000 - (periodEnd.getTime() + GRACE_DAYS * DAY))).toBeLessThan(2000);
    const { rows } = await t.db.query("SELECT id, signed_license FROM self_host_licenses WHERE user_id = $1", [a.userId]);
    expect(rows).toEqual([{ id: p.lic, signed_license: body.license }]);
    // The log line is metadata only: no licence, no key.
    expect(lines.join("\n")).not.toContain(body.license.slice(0, 30));
    expect(lines.join("\n")).not.toContain(a.key);
  });

  it("refuses a wrong key, a paused account, an ended plan, and says so when it isn't set up", async () => {
    expect((await routes().issue(get(null), meta)).status).toBe(401);
    expect((await routes().issue(get(`lu_test_${"x".repeat(40)}`), meta)).status).toBe(401);
    const paused = await createAccount(t.db, { status: "suspended" });
    await selfHostPlan(paused.userId);
    expect((await routes().issue(get(paused.key), meta)).status).toBe(403);
    const ended = await createAccount(t.db, { plan: "canceled" });
    expect((await routes().issue(get(ended.key), meta)).status).toBe(402);
    const off = createLicenseRoutes({ db: t.db, pepper: TEST_PEPPER, keys: null, logger });
    expect((await off.issue(get(ended.key), meta)).status).toBe(503);
  });

  it("shows on /api/me", async () => {
    const a = await createAccount(t.db);
    await selfHostPlan(a.userId);
    await routes().issue(get(a.key), meta);
    const auth = createAuthRoutes({ db: t.db, oidc: {} as never, config: { siteUrl: SITE } as never, logger, pepper: TEST_PEPPER });
    const token = await createSession(t.db, a.userId, { mfa: false });
    const me = (await (await auth.me(new Request(`${SITE}/api/me`, { headers: { cookie: `${SESSION_COOKIE}=${token}` } }))).json()) as any;
    expect(me.self_host).toMatchObject({ status: "active", cancel_at_period_end: false });
    expect(Date.parse(me.self_host.license_until)).toBeGreaterThan(Date.now());
  });
});

describe("the Self-host checkout", () => {
  it("starts a $3 Self-host subscription, separate from the hosted plan, and Stripe's events create its row", async () => {
    const gateway = new FakeGateway();
    const billing = createBillingRoutes({ db: t.db, gateway, siteUrl: SITE, logger, publishableKey: "pk_test_public" });
    const a = await createAccount(t.db, { plan: "active" });
    const token = await createSession(t.db, a.userId, { mfa: false });
    const post = (body: unknown) =>
      new Request(`${SITE}/api/billing/checkout`, {
        method: "POST",
        headers: { cookie: `${SESSION_COOKIE}=${token}`, origin: SITE, "x-requested-with": "lessusage", "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    expect((await billing.checkout(post({ purpose: "selfhost", acknowledged: true }), meta)).status).toBe(200);
    expect(gateway.checkouts.at(-1)).toMatchObject({ purpose: "selfhost", userId: a.userId, returnUrl: `${SITE}/app/selfhost.html?checkout={CHECKOUT_SESSION_ID}` });

    const sub = { ...subscriptionObject({ id: "sub_selfhost1", customer: "cus_sh", status: "active", userId: a.userId }), metadata: { user_id: a.userId, plan: "self_host" } };
    expect((await billing.webhook(signedEvent("customer.subscription.created", sub), meta)).status).toBe(200);
    const { rows } = await t.db.query<{ plan: string; status: string }>("SELECT plan, status FROM subscriptions WHERE user_id = $1 ORDER BY plan", [a.userId]);
    expect(rows).toEqual([
      { plan: "hosted", status: "active" },
      { plan: "self_host", status: "active" },
    ]);
    const again = await billing.checkout(post({ purpose: "selfhost", acknowledged: true }), meta);
    expect(again.status).toBe(409);
  });
});

describe("the add-on in self-host mode", () => {
  const OWN_KEY = `sk-proj-${"Q".repeat(40)}`;
  const SECRET_IN_FILE = canary("SELFHOSTFILE");
  let tmp: string;
  let env: Record<string, string | undefined>;

  beforeAll(() => {
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lu-selfhost-")));
    fs.mkdirSync(path.join(tmp, "proj"));
    fs.writeFileSync(path.join(tmp, "proj", "cart.ts"), `export const note = "${SECRET_IN_FILE}";\nexport const total = 1;\n`);
    env = { ...process.env };
    process.env.XDG_CONFIG_HOME = path.join(tmp, "config");
  });
  afterAll(() => {
    process.env = env;
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("knows providers by their key's shape", () => {
    expect(providerForKey(`sk-ant-api03-${"a".repeat(30)}`)).toBe("anthropic");
    expect(providerForKey(OWN_KEY)).toBe("openai");
    expect(providerForKey(`AIza${"b".repeat(35)}`)).toBe("google");
    expect(providerForKey("hello")).toBeNull();
  });

  it("sends files only to the customer's provider, works offline on its licence, and stops when the plan ends", async () => {
    const a = await createAccount(t.db, { plan: null });
    await selfHostPlan(a.userId);
    const license = createLicenseRoutes({ db: t.db, pepper: TEST_PEPPER, keys: licenseKeysFrom(SECRET), logger });
    const seen: { url: string; body: string; auth: string | null }[] = [];
    let offline = false;
    const fetchImpl = async (url: string, init: RequestInit): Promise<Response> => {
      const headers = new Headers(init.headers);
      seen.push({ url, body: String(init.body ?? ""), auth: headers.get("authorization") });
      if (url.startsWith(SITE)) {
        if (offline) throw new TypeError("fetch failed");
        return license.issue(new Request(url, { headers }), meta);
      }
      if (url === "https://api.openai.com/v1/responses") {
        return Response.json({
          status: "completed",
          model: "gpt-6-luna",
          output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "- `total` is 1 (cart.ts:2)." }] }],
          usage: { input_tokens: 4000, output_tokens: 20 },
        });
      }
      throw new Error(`unexpected request to ${url}`);
    };
    const ctx: ToolContext = {
      folders: new Folders([path.join(tmp, "proj")]),
      endpoint: SITE,
      userAgent: "test",
      connector: new Connector({ endpoint: SITE, app: "claude-desktop" as never, userAgent: "test", fetch: fetchImpl }),
      connectWaitMs: 0,
      readConfig: () => ({ apiKey: a.key, providerKey: OWN_KEY }),
      forgetKey: () => {},
      fetch: fetchImpl,
    };

    const r = await askAboutFiles(ctx, { question: "What is total?", paths: ["cart.ts"] });
    expect(r.isError).toBeFalsy();
    expect(r.text).toContain("`total` is 1");
    expect(r.text).toMatch(/billed by your own AI provider/);
    // The file went to OpenAI with the customer's key; Less Usage got only the licence check, with no file in it.
    const toProvider = seen.filter((s) => s.url.startsWith("https://api.openai.com"));
    expect(toProvider.length).toBeGreaterThan(0);
    expect(toProvider.every((s) => s.auth === `Bearer ${OWN_KEY}`)).toBe(true);
    const toUs = seen.filter((s) => s.url.startsWith(SITE));
    expect(toUs.map((s) => s.url)).toEqual([`${SITE}/api/license`]);
    expect(JSON.stringify(toUs)).not.toContain(SECRET_IN_FILE);
    expect(JSON.stringify(toUs)).not.toContain(OWN_KEY);
    expect(readLicense()?.license).toBeTruthy();
    expect(fs.statSync(path.join(tmp, "config", "lessusage", "license.json")).mode & 0o777).toBe(0o600);

    // Offline, the saved licence keeps it working (and it isn't refetched within the day anyway).
    offline = true;
    seen.length = 0;
    const r2 = await askAboutFiles(ctx, { question: "What is total?", paths: ["cart.ts"] });
    expect(r2.isError).toBeFalsy();
    expect(seen.filter((s) => s.url.startsWith(SITE))).toHaveLength(0);

    // The plan ends: the next check says no, the licence is dropped, and nothing is sent anywhere.
    offline = false;
    await t.db.query("UPDATE subscriptions SET status = 'canceled' WHERE user_id = $1", [a.userId]);
    const saved = readLicense()!;
    fs.writeFileSync(path.join(tmp, "config", "lessusage", "license.json"), JSON.stringify({ ...saved, checked_at: new Date(Date.now() - 2 * DAY).toISOString() }));
    seen.length = 0;
    const r3 = await askAboutFiles(ctx, { question: "What is total?", paths: ["cart.ts"] });
    expect(r3.isError).toBe(true);
    expect(r3.text).toMatch(/plan has ended/);
    expect(r3.text).toMatch(/Nothing was sent anywhere/);
    expect(seen.filter((s) => s.url.startsWith("https://api.openai.com"))).toHaveLength(0);
    expect(readLicense()).toBeNull();
  });
});
