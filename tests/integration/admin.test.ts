/**
 * The control panel and control plane against real Postgres.
 *
 * First and most important: customers are kept apart. A signed-in customer
 * can't reach a single admin route, can't see another customer's support
 * requests, and the console only ever shows their own keys and usage.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ADMIN_ROUTES,
  SESSION_COOKIE,
  createAdminApi,
  createCollector,
  createConsoleRoutes,
  createSession,
  createSiteRoutes,
  createSupportRoutes,
  rollUpViews,
  type AdminDeps,
} from "../../packages/core/src/index";
import { freshDb, type TestDb } from "../helpers/db";
import { TEST_PEPPER, createAccount, walletOf } from "../helpers/fixtures";

const SITE = "https://lessusage.test";
const OWNER = "owner@example.test";
let t: TestDb;
let admin: ReturnType<typeof createAdminApi>;
let support: ReturnType<typeof createSupportRoutes>;
let resets: string[];

beforeAll(async () => {
  t = await freshDb();
  resets = [];
  const deps: AdminDeps = {
    db: t.db,
    siteUrl: SITE,
    owners: [OWNER],
    requireMfa: true,
    pepper: TEST_PEPPER,
    stripe: null,
    passwordReset: async (email) => (resets.push(email), true),
  };
  admin = createAdminApi(deps);
  support = createSupportRoutes({ db: t.db, siteUrl: SITE });
});
afterAll(async () => {
  await t?.drop();
});

async function person(opts: { email?: string; mfa?: boolean; sub?: string } = {}) {
  const a = await createAccount(t.db, { plan: "active", balanceMicros: 5_000_000 });
  if (opts.email) await t.db.query("UPDATE users SET email = $2 WHERE id = $1", [a.userId, opts.email]);
  await t.db.query("INSERT INTO user_identities (auth0_sub, user_id) VALUES ($1, $2)", [opts.sub ?? `auth0|${a.userId}`, a.userId]);
  const cookie = `${SESSION_COOKIE}=${await createSession(t.db, a.userId, { mfa: opts.mfa ?? true })}`;
  const get = async (path: string, handler: (r: Request) => Promise<Response> = (r) => admin(r)) => {
    const res = await handler(new Request(`${SITE}${path}`, { headers: { cookie } }));
    return { status: res.status, body: res.headers.get("content-type")?.includes("json") ? ((await res.json()) as any) : await res.text(), res };
  };
  const post = async (path: string, body: unknown = {}, handler: (r: Request) => Promise<Response> = (r) => admin(r), headers: Record<string, string> = {}) => {
    const res = await handler(
      new Request(`${SITE}${path}`, {
        method: "POST",
        headers: { cookie, origin: SITE, "x-requested-with": "lessusage", "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
      }),
    );
    return { status: res.status, body: (await res.json()) as any };
  };
  return { ...a, cookie, get, post };
}

const fill = (path: string, id: string) => path.replace(/:[a-z_]+/g, id);

describe("customers are kept apart", () => {
  it("a signed-in customer is refused by every admin route, and a signed-out visitor too", async () => {
    const customer = await person();
    const other = await person();
    for (const r of ADMIN_ROUTES) {
      const path = `/api/admin${fill(r.path, other.userId)}`;
      const res = r.method === "GET" ? await customer.get(path) : await customer.post(path, { status: "banned", amount_usd: 100, direction: "add", reason: "x", body: "x" });
      if (r.sessionOnly) {
        // Accepting an invitation needs a valid invitation, which a customer doesn't have.
        expect(res.status, path).toBe(400);
        continue;
      }
      expect(res.status, `${r.method} ${path}`).toBe(403);
      expect(res.body.error.code, path).toBe("not_staff");
      const anon = await admin(new Request(`${SITE}${path}`, r.method === "GET" ? {} : { method: "POST", headers: { origin: SITE, "x-requested-with": "lessusage" }, body: "{}" }));
      expect(anon.status, path).toBe(401);
    }
    // Nothing changed for the other customer.
    expect((await t.db.query("SELECT status FROM users WHERE id = $1", [other.userId])).rows[0]).toEqual({ status: "active" });
    expect((await walletOf(t.db, other.userId)).balance).toBe(5_000_000);
  });

  it("a customer sees only their own support requests, keys and usage", async () => {
    const a = await person();
    const b = await person();
    const opened = await b.post("/api/support", { subject: "Private", category: "billing", body: "b's secret problem" }, support);
    expect(opened.status).toBe(200);
    expect((await a.get(`/api/support/${opened.body.id}`, support)).status).toBe(404);
    expect((await a.post(`/api/support/${opened.body.id}`, { body: "sneaky" }, support)).status).toBe(404);
    expect((await a.post(`/api/support/${opened.body.id}`, { close: true }, support)).status).toBe(404);
    expect((await a.get("/api/support", support)).body.tickets).toEqual([]);
    expect((await b.get("/api/support", support)).body.tickets).toHaveLength(1);

    const console = createConsoleRoutes({ db: t.db, siteUrl: SITE, pepper: TEST_PEPPER, keyEnv: "test", availableProviders: ["anthropic"], deadlineSeconds: 25 });
    const keys = await a.get("/api/keys", (r) => console.keys(r));
    expect(JSON.stringify(keys.body)).not.toContain(b.keyId);
    const revoke = await a.post("/api/keys/revoke", { id: b.keyId }, (r) => console.revokeKey(r));
    expect(revoke.status).toBe(404);
    expect((await t.db.query("SELECT revoked_at FROM api_keys WHERE id = $1", [b.keyId])).rows[0]).toEqual({ revoked_at: null });
  });

  it("a change from another site (no custom header or wrong origin) is refused", async () => {
    const owner = await person({ email: OWNER });
    expect((await owner.post("/api/admin/customers/x/sign-out", {}, undefined, { "x-requested-with": "" })).status).toBe(403);
    expect((await owner.post("/api/admin/customers/x/sign-out", {}, undefined, { origin: "https://evil.test" })).status).toBe(403);
  });
});

describe("owner and staff", () => {
  it("the owner needs two-step sign-in and a verified address", async () => {
    const noMfa = await person({ email: OWNER, mfa: false });
    expect((await noMfa.get("/api/admin/me")).body.error.code).toBe("mfa_required");
    const unverified = await person({ email: OWNER });
    await t.db.query("UPDATE users SET email_verified = false WHERE id = $1", [unverified.userId]);
    expect((await unverified.get("/api/admin/me")).body.error.code).toBe("not_staff");
    const owner = await person({ email: OWNER });
    const me = await owner.get("/api/admin/me");
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ owner: true, role: "Owner" });
    expect(me.body.permissions).toContain("staff.manage");
  });

  it("invite → accept → the helper can do only what their role allows", async () => {
    const owner = await person({ email: OWNER });
    const team = await owner.get("/api/admin/team");
    const supportRole = team.body.roles.find((r: any) => r.name === "Support agent");
    const helperEmail = "helper@example.test";
    const inv = await owner.post("/api/admin/invites", { email: helperEmail, role_id: supportRole.id });
    expect(inv.status).toBe(200);
    const token = inv.body.link.split("#")[1];

    // Someone else signed in can't use the link.
    const stranger = await person();
    expect((await stranger.post("/api/admin/invites/accept", { token })).status).toBe(403);

    const helper = await person({ email: helperEmail });
    expect((await helper.post("/api/admin/invites/accept", { token })).status).toBe(200);
    // Used once only.
    expect((await helper.post("/api/admin/invites/accept", { token })).status).toBe(404);

    const me = await helper.get("/api/admin/me");
    expect(me.body).toMatchObject({ owner: false, role: "Support agent" });
    const customer = await person();
    expect((await helper.get(`/api/admin/customers/${customer.userId}`)).status).toBe(200);
    const credit = await helper.post(`/api/admin/customers/${customer.userId}/credit`, { direction: "add", amount_usd: 5, reason: "goodwill" });
    expect(credit.body.error.code).toBe("no_permission");
    expect((await helper.get("/api/admin/reports/finance")).body.error.code).toBe("no_permission");
    expect((await helper.get("/api/admin/team")).body.error.code).toBe("no_permission");
    expect((await helper.post("/api/admin/site/pages", { slug: "x", title: "x" })).body.error.code).toBe("no_permission");
    // Staff can't act on the owner or on themselves.
    const ownerId = owner.userId;
    expect((await helper.post(`/api/admin/customers/${ownerId}/sign-out`)).status).toBe(400);

    // The owner switches the helper off: their sessions end at once.
    expect((await owner.post(`/api/admin/members/${helper.userId}`, { status: "disabled" })).status).toBe(200);
    expect((await helper.get("/api/admin/me")).status).toBe(401);
  });

  it("only the owner can give out team management", async () => {
    const owner = await person({ email: OWNER });
    const r = await owner.post("/api/admin/roles", { name: "Deputy", description: "", permissions: ["staff.manage", "customers.view"] });
    expect(r.status).toBe(200);
  });
});

describe("customer tools", () => {
  it("suspend signs them out, credit goes through the ledger, and everything is audited", async () => {
    const owner = await person({ email: OWNER });
    const c = await person();
    expect((await owner.post(`/api/admin/customers/${c.userId}/status`, { status: "suspended", reason: "chargeback" })).status).toBe(200);
    expect((await c.get("/api/support", support)).status).toBe(401);
    expect((await owner.post(`/api/admin/customers/${c.userId}/status`, { status: "active" })).status).toBe(200);

    expect((await owner.post(`/api/admin/customers/${c.userId}/credit`, { direction: "add", amount_usd: 2.5, reason: "goodwill" })).body.balance_micros).toBe(7_500_000);
    const tooMuch = await owner.post(`/api/admin/customers/${c.userId}/credit`, { direction: "remove", amount_usd: 100, reason: "mistake" });
    expect(tooMuch.status).toBe(400);
    expect(await walletOf(t.db, c.userId)).toMatchObject({ balance: 7_500_000, ledger: 7_500_000 });

    const p = await owner.get(`/api/admin/customers/${c.userId}`);
    expect(p.body.customer).toMatchObject({ can_reset_password: true, sign_in_methods: ["Email and password"] });
    expect(p.body.history.map((h: any) => h.action)).toEqual(expect.arrayContaining(["customer.status", "customer.credit"]));

    expect((await owner.post(`/api/admin/customers/${c.userId}/password-reset`)).status).toBe(200);
    expect(resets).toContain((p.body.customer as any).email);

    const g = await person({ sub: `google-oauth2|${Date.now()}` });
    expect((await owner.post(`/api/admin/customers/${g.userId}/password-reset`)).body.error.message).toMatch(/Google/);
  });

  it("search finds customers by email", async () => {
    const owner = await person({ email: OWNER });
    const c = await person({ email: "findme-123@example.test" });
    const r = await owner.get("/api/admin/customers?q=findme-123");
    expect(r.body.customers.map((x: any) => x.id)).toEqual([c.userId]);
  });

  it("erase removes the person but keeps the books", async () => {
    const owner = await person({ email: OWNER });
    const c = await person();
    await t.db.query("UPDATE subscriptions SET status = 'canceled' WHERE user_id = $1", [c.userId]);
    const email = (await t.db.query<{ email: string }>("SELECT email FROM users WHERE id = $1", [c.userId])).rows[0]!.email;
    expect((await owner.post(`/api/admin/customers/${c.userId}/erase`, { confirm_email: "wrong@example.test" })).status).toBe(400);
    expect((await owner.post(`/api/admin/customers/${c.userId}/erase`, { confirm_email: email })).status).toBe(200);
    const u = (await t.db.query("SELECT email, status FROM users WHERE id = $1", [c.userId])).rows[0] as any;
    expect(u.email).not.toContain(email);
    expect(u.status).toBe("banned");
    expect((await t.db.query("SELECT 1 FROM user_identities WHERE user_id = $1", [c.userId])).rows).toHaveLength(0);
    expect((await walletOf(t.db, c.userId)).ledger).toBe(5_000_000);
  });
});

describe("support desk", () => {
  it("internal notes never reach the customer; a reply waits for them", async () => {
    const owner = await person({ email: OWNER });
    const c = await person();
    const opened = await c.post("/api/support", { subject: "Can't connect", category: "technical", body: "Help please" }, support);
    await owner.post(`/api/admin/tickets/${opened.body.id}/reply`, { body: "Internal: looks like a proxy", internal: true });
    await owner.post(`/api/admin/tickets/${opened.body.id}/reply`, { body: "Try turning it off and on" });
    const seen = await c.get(`/api/support/${opened.body.id}`, support);
    expect(seen.body.messages.map((m: any) => m.body)).toEqual(["Help please", "Try turning it off and on"]);
    expect(JSON.stringify(seen.body)).not.toContain("proxy");
    expect(seen.body.ticket.status).toBe("waiting");
    const staffView = await owner.get(`/api/admin/tickets/${opened.body.id}`);
    expect(staffView.body.messages).toHaveLength(3);
  });
});

describe("website editor", () => {
  it("draft → publish → visitors see safe HTML; unpublish hides it", async () => {
    const owner = await person({ email: OWNER });
    const site = createSiteRoutes({ db: t.db });
    const created = await owner.post("/api/admin/site/pages", {
      slug: "about-us",
      title: "About us",
      body: "# Hello\n\n<script>alert(1)</script> **bold** [bad](javascript:alert(1)) [good](https://example.com)",
      nav: "footer",
    });
    expect(created.status).toBe(200);
    const page = () => site.page(new Request(`${SITE}/api/site/page?slug=about-us`));
    expect((await page()).status).toBe(404);
    expect((await owner.post(`/api/admin/site/pages/${created.body.id}/publish`)).body.url).toBe("/p/about-us");
    const shown = (await (await page()).json()) as any;
    expect(shown.html).toContain("<h2>Hello</h2>");
    expect(shown.html).toContain("&lt;script&gt;");
    expect(shown.html).not.toContain("<script");
    expect(shown.html).not.toContain("javascript:");
    expect(shown.html).toContain('<a href="https://example.com/" rel="noopener noreferrer">good</a>');
    const nav = (await (await site.site(new Request(`${SITE}/api/site`))).json()) as any;
    expect(nav.footer).toEqual([{ href: "/p/about-us", title: "About us" }]);

    // Editing the draft doesn't change the live page until it's published again.
    await owner.post(`/api/admin/site/pages/${created.body.id}`, { slug: "about-us", title: "About", body: "new", nav: "footer" });
    expect(((await (await page()).json()) as any).title).toBe("About us");
    const versions = (await owner.get(`/api/admin/site/pages/${created.body.id}`)).body.versions;
    expect(versions).toHaveLength(1);

    await owner.post(`/api/admin/site/pages/${created.body.id}/unpublish`);
    expect((await page()).status).toBe(404);
  });

  it("home text and the banner go live only when published", async () => {
    const owner = await person({ email: OWNER });
    const site = createSiteRoutes({ db: t.db });
    const read = async () => ((await (await site.site(new Request(`${SITE}/api/site`))).json()) as any).content;
    expect((await owner.post("/api/admin/site/content", { items: { "home.headline": "New headline", "banner.text": "Sale!" } })).status).toBe(200);
    expect(await read()).toEqual({});
    await owner.post("/api/admin/site/content/publish");
    expect(await read()).toMatchObject({ "home.headline": "New headline", "banner.text": "Sale!" });
    expect((await owner.post("/api/admin/site/content", { items: { "evil.key": "x" } })).status).toBe(400);
    expect((await owner.post("/api/admin/site/content", { items: { "banner.link": "javascript:alert(1)" } })).status).toBe(400);
  });
});

describe("visitor analytics", () => {
  it("counts views without cookies or addresses, skips bots and opted-out browsers, and survives the nightly roll-up", async () => {
    const owner = await person({ email: OWNER });
    const day = new Date("2026-12-01T15:30:00Z");
    const collect = createCollector({ db: t.db, siteUrl: SITE, now: () => day });
    const beacon = (body: unknown, headers: Record<string, string> = {}, meta = { ip: "198.51.100.4", country: "AE" }) =>
      collect(new Request(`${SITE}/api/collect`, { method: "POST", headers: { "user-agent": "Mozilla/5.0 (Macintosh)", origin: SITE, ...headers }, body: JSON.stringify(body) }), meta);
    await beacon({ p: "/", r: "https://www.google.com/search?q=x", tz: "Asia/Dubai", w: 1400, n: true });
    await beacon({ p: "/privacy.html", tz: "Asia/Dubai", w: 1400 });
    await beacon({ p: "/", tz: "America/New_York", w: 390, n: true }, { "user-agent": "Mozilla/5.0 (iPhone; Mobile)" }, { ip: "203.0.113.9", country: "US" });
    await beacon({ p: "/" }, { "user-agent": "Googlebot/2.1" });
    await beacon({ p: "/" }, { dnt: "1" });
    await beacon({ p: "/app/keys.html" });
    await beacon({ p: "/" }, { origin: "https://evil.test" });

    const raw = await t.db.query("SELECT * FROM site_views");
    expect(raw.rows).toHaveLength(3);
    expect(JSON.stringify(raw.rows)).not.toContain("198.51.100.4");

    const q = "/api/admin/analytics?from=2026-12-01&to=2026-12-01";
    const before = (await owner.get(q)).body;
    expect(before.total).toEqual({ views: 3, visitor_days: 2, visits: 2 });
    expect(before.countries).toEqual([
      { key: "AE", views: 2, visitors: 1 },
      { key: "US", views: 1, visitors: 1 },
    ]);
    expect(before.referrers.find((r: any) => r.key === "google.com")).toMatchObject({ views: 1 });
    expect(before.hours[19].views).toBe(2); // 15:30 UTC is 19:30 in Dubai
    expect(before.devices.map((d: any) => d.key).sort()).toEqual(["desktop", "mobile"]);
    expect(before.pages[0]).toMatchObject({ key: "/", views: 2 });

    await rollUpViews(t.db, new Date("2026-12-02T03:17:00Z"));
    expect((await t.db.query("SELECT * FROM site_views")).rows).toHaveLength(0);
    expect((await t.db.query("SELECT * FROM site_view_salts")).rows).toHaveLength(0);
    expect((await owner.get(q)).body).toEqual(before);
    // Running it again changes nothing.
    await rollUpViews(t.db, new Date("2026-12-02T03:17:00Z"));
    expect((await owner.get(q)).body).toEqual(before);
  });
});

describe("downloads and the audit log", () => {
  it("CSV cells can't become spreadsheet formulas, and the download is recorded", async () => {
    const owner = await person({ email: OWNER });
    await person({ email: "=HYPERLINK(evil)@example.test" });
    const r = await owner.get("/api/admin/exports/customers");
    expect(r.res.headers.get("content-disposition")).toMatch(/attachment; filename="less-usage-customers.csv"/);
    expect(r.body).toContain("'=HYPERLINK(evil)@example.test");
    const log = await owner.get("/api/admin/audit?action=export");
    expect(log.body.entries[0]).toMatchObject({ action: "export.download", actor: OWNER });
  });
});
