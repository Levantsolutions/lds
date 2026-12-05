/**
 * Case-by-case refunds and the EmailJS emails, against real Postgres with a
 * stand-in Stripe and a stand-in mailbox (nothing leaves this machine).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  EMAILJS_ENDPOINT,
  SESSION_COOKIE,
  createAdminApi,
  createEmailJsMailer,
  createSession,
  createSupportRoutes,
  loadEmailConfig,
  type AdminCharge,
  type AdminStripe,
  type EmailMessage,
  type Mailer,
} from "../../packages/core/src/index";
import { freshDb, type TestDb } from "../helpers/db";
import { TEST_PEPPER, createAccount, walletOf } from "../helpers/fixtures";

const SITE = "https://lessusage.test";
const OWNER = "owner@example.test";
let t: TestDb;
let admin: ReturnType<typeof createAdminApi>;
let support: ReturnType<typeof createSupportRoutes>;
const outbox: { to: string; msg: EmailMessage }[] = [];
const mailer: Mailer = { send: async (to, msg) => (outbox.push({ to, msg }), true) };

const charges: AdminCharge[] = [];
const refundCalls: { chargeId: string; cents: number; key: string }[] = [];
const fakeStripe: AdminStripe = {
  testMode: true,
  listInvoices: async () => [],
  setCancelAtPeriodEnd: async () => {},
  listCharges: async (customer) => charges.filter((c) => c.description === customer),
  refund: async (chargeId, cents, key) => {
    const seen = refundCalls.find((r) => r.key === key);
    if (!seen) {
      refundCalls.push({ chargeId, cents, key });
      const ch = charges.find((c) => c.id === chargeId)!;
      ch.amount_refunded += cents;
    }
    return { id: `re_${(seen ?? refundCalls[refundCalls.length - 1]!).key.slice(-12).replace(/-/g, "")}`, amount: cents, status: "succeeded" };
  },
};

beforeAll(async () => {
  t = await freshDb();
  admin = createAdminApi({ db: t.db, siteUrl: SITE, owners: [OWNER], requireMfa: true, pepper: TEST_PEPPER, stripe: fakeStripe, mailer });
  support = createSupportRoutes({ db: t.db, siteUrl: SITE, mailer, teamEmails: [OWNER] });
});
afterAll(async () => {
  await t?.drop();
});

async function person(email?: string) {
  const a = await createAccount(t.db, { plan: "active", balanceMicros: 20_000_000 });
  const addr = email ?? `c-${a.userId.slice(0, 8)}@example.test`;
  await t.db.query("UPDATE users SET email = $2, stripe_customer_id = $3 WHERE id = $1", [a.userId, addr, `cus_${a.userId.slice(0, 8)}`]);
  const cookie = `${SESSION_COOKIE}=${await createSession(t.db, a.userId, { mfa: true })}`;
  const post = async (path: string, body: unknown = {}, handler: (r: Request) => Promise<Response> = admin) => {
    const res = await handler(new Request(`${SITE}${path}`, { method: "POST", headers: { cookie, origin: SITE, "x-requested-with": "lessusage", "content-type": "application/json" }, body: JSON.stringify(body) }));
    return { status: res.status, body: (await res.json()) as any };
  };
  const get = async (path: string) => {
    const res = await admin(new Request(`${SITE}${path}`, { headers: { cookie } }));
    return { status: res.status, body: (await res.json()) as any };
  };
  return { ...a, email: addr, customer: `cus_${a.userId.slice(0, 8)}`, post, get };
}

function charge(customer: string, id: string, cents: number, purpose: AdminCharge["purpose"]): void {
  charges.push({ id, amount: cents, amount_refunded: 0, currency: "usd", created: new Date().toISOString(), status: "succeeded", paid: true, purpose, description: customer, receipt_url: null });
}

describe("refunds, case by case", () => {
  it("only someone with the refund permission can refund, only a payment of that customer, only what's left", async () => {
    const owner = await person(OWNER);
    const c = await person();
    const other = await person();
    charge(c.customer, "ch_topup000001", 1000, "topup");
    charge(other.customer, "ch_other000001", 500, "plan");

    // The Finance starting role doesn't include refunds.
    const finance = (await owner.get("/api/admin/team")).body.roles.find((r: any) => r.name === "Finance");
    expect(finance.permissions).not.toContain("billing.refund");

    const rid = crypto.randomUUID();
    expect((await owner.post(`/api/admin/customers/${c.userId}/refund`, { charge_id: "ch_other000001", request_id: rid, amount_usd: 5, reason: "goodwill" })).status).toBe(400);
    expect((await owner.post(`/api/admin/customers/${c.userId}/refund`, { charge_id: "ch_topup000001", request_id: rid, amount_usd: 11, reason: "goodwill" })).body.error.message).toMatch(/At most \$10\.00/);
    expect((await owner.post(`/api/admin/customers/${c.userId}/refund`, { charge_id: "ch_topup000001", request_id: rid, amount_usd: 4, reason: "x" })).status).toBe(400);

    const done = await owner.post(`/api/admin/customers/${c.userId}/refund`, { charge_id: "ch_topup000001", request_id: rid, amount_usd: 4, reason: "Service outage", remove_credit: true });
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({ ok: true, credit_removed_micros: 4_000_000, emailed: true });
    // A double click refunds once.
    const again = await owner.post(`/api/admin/customers/${c.userId}/refund`, { charge_id: "ch_topup000001", request_id: rid, amount_usd: 4, reason: "Service outage", remove_credit: true });
    expect(again.body.already).toBe(true);
    expect(refundCalls).toHaveLength(1);
    expect(await walletOf(t.db, c.userId)).toMatchObject({ balance: 16_000_000, ledger: 16_000_000 });

    const pays = await owner.get(`/api/admin/customers/${c.userId}/payments`);
    expect(pays.body.charges[0]).toMatchObject({ id: "ch_topup000001", amount_refunded: 400 });
    expect(pays.body.refunds).toHaveLength(1);
    const fin = await owner.get("/api/admin/reports/finance");
    expect(fin.body.totals.refunds_micros).toBe(4_000_000);
    expect(outbox.find((m) => m.to === c.email)?.msg.subject).toBe("Your Less Usage refund");
    const hist = await t.db.query("SELECT action, details FROM audit_log WHERE target_user_id = $1 AND action = 'customer.refund'", [c.userId]);
    expect(hist.rows[0]).toMatchObject({ details: { reason: "Service outage", delta_micros: 4_000_000 } });
  });
});

describe("emails", () => {
  it("invitations are emailed with the link", async () => {
    const owner = await person(OWNER);
    const role = (await owner.get("/api/admin/team")).body.roles[0];
    const r = await owner.post("/api/admin/invites", { email: "newhelper@example.test", role_id: role.id });
    expect(r.body.emailed).toBe(true);
    const mail = outbox.find((m) => m.to === "newhelper@example.test")!;
    expect(mail.msg.link).toBe(r.body.link);
  });

  it("the team hears about a new request; the customer hears there's a reply, without its text", async () => {
    const owner = await person(OWNER);
    const c = await person();
    outbox.length = 0;
    const opened = await c.post("/api/support", { subject: "Help", category: "other", body: "my secret details" }, support);
    expect(outbox.map((m) => m.to)).toEqual([OWNER]);
    expect(outbox[0]!.msg.link).toBe(`${SITE}/admin/ticket.html?id=${opened.body.id}`);
    expect(JSON.stringify(outbox)).not.toContain("secret details");

    outbox.length = 0;
    await owner.post(`/api/admin/tickets/${opened.body.id}/reply`, { body: "internal only", internal: true });
    expect(outbox).toHaveLength(0);
    await owner.post(`/api/admin/tickets/${opened.body.id}/reply`, { body: "The private answer" });
    expect(outbox.map((m) => m.to)).toEqual([c.email]);
    expect(JSON.stringify(outbox)).not.toContain("private answer");
  });

  it("sends the EmailJS request the way EmailJS expects, and only when all four settings are there", async () => {
    expect(loadEmailConfig({ EMAILJS_SERVICE_ID: "s", EMAILJS_TEMPLATE_ID: "t", EMAILJS_PUBLIC_KEY: "p" })).toBeNull();
    const cfg = loadEmailConfig({ EMAILJS_SERVICE_ID: "service_x", EMAILJS_TEMPLATE_ID: "template_y", EMAILJS_PUBLIC_KEY: "pub", EMAILJS_PRIVATE_KEY: "priv" })!;
    const seen: { url: string; body: any }[] = [];
    const m = createEmailJsMailer(cfg, { fetch: (async (url: string, init: RequestInit) => (seen.push({ url, body: JSON.parse(String(init.body)) }), new Response("OK", { status: 200 }))) as never });
    expect(await m.send("a@example.test", { subject: "Hi\nthere", heading: "H", message: "M", link: "https://x.test", linkText: "Go" })).toBe(true);
    expect(seen[0]!.url).toBe(EMAILJS_ENDPOINT);
    expect(seen[0]!.body).toEqual({
      service_id: "service_x",
      template_id: "template_y",
      user_id: "pub",
      accessToken: "priv",
      template_params: { to_email: "a@example.test", subject: "Hi there", heading: "H", message: "M", link: "https://x.test", link_text: "Go", site_name: "Less Usage" },
    });
    expect(await m.send("not an email", { subject: "x", heading: "x", message: "x" })).toBe(false);
    const failing = createEmailJsMailer(cfg, { fetch: (async () => new Response("bad", { status: 400 })) as never });
    expect(await failing.send("a@example.test", { subject: "x", heading: "x", message: "x" })).toBe(false);
  });
});
