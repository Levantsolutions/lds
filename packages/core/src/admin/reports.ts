/**
 * Reports, financials, spreadsheet downloads, safety (abuse flags and blocked
 * addresses) and the audit log.
 *
 * Money is stored in micro-dollars (1,000,000 = $1). Revenue here is what was
 * recorded from Stripe (plan invoices and prepaid top-ups) and what customers
 * were charged for use; provider cost is what the model providers charge us.
 */
import { download, json } from "../http";
import { hashIp } from "../signin";
import { BadInput, bad, isUuid, notFound, ok, paging, str, type Ctx, type Route } from "./router";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 366;

/** The date range from ?from=&to= (inclusive, UTC), defaulting to the last 30 days. */
export function range(q: URLSearchParams, now = new Date()): { from: string; to: string } {
  let to = q.get("to") ?? "";
  let from = q.get("from") ?? "";
  if (!DAY.test(to)) to = now.toISOString().slice(0, 10);
  if (!DAY.test(from)) {
    const d = new Date(`${to}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 29);
    from = d.toISOString().slice(0, 10);
  }
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
  if (!(days >= 0 && days < MAX_DAYS)) throw new BadInput("Choose a date range of up to a year, with the start before the end.");
  return { from, to };
}

const IN_RANGE = (col: string) => `${col} >= $1::date AND ${col} < $2::date + 1`;

async function overview(c: Ctx): Promise<Response> {
  const { from, to } = range(c.query);
  const r = [from, to];
  const [signups, activity, plans, totals, tickets] = await Promise.all([
    c.db.query(`SELECT to_char(created_at, 'YYYY-MM-DD') AS day, count(*)::int AS n FROM users WHERE ${IN_RANGE("created_at")} AND auth0_sub NOT LIKE 'erased|%' GROUP BY 1 ORDER BY 1`, r),
    c.db.query(
      `SELECT to_char(ts, 'YYYY-MM-DD') AS day, count(*)::int AS requests, count(*) FILTER (WHERE status >= 400)::int AS failed,
              count(DISTINCT user_id)::int AS customers, coalesce(sum(input_units), 0)::bigint AS input_units, coalesce(sum(output_units), 0)::bigint AS output_units
         FROM usage_events WHERE ${IN_RANGE("ts")} GROUP BY 1 ORDER BY 1`,
      r,
    ),
    c.db.query(
      `SELECT s.status, count(*)::int AS n FROM users u
         JOIN LATERAL (SELECT status FROM subscriptions s WHERE s.user_id = u.id ORDER BY created_at DESC LIMIT 1) s ON true
        WHERE u.status = 'active' GROUP BY 1 ORDER BY 2 DESC`,
    ),
    c.db.query(
      `SELECT (SELECT count(*)::int FROM users WHERE auth0_sub NOT LIKE 'erased|%') AS customers,
              (SELECT count(*)::int FROM users WHERE status <> 'active' AND auth0_sub NOT LIKE 'erased|%') AS not_active,
              (SELECT count(DISTINCT user_id)::int FROM usage_events WHERE ts > now() - interval '30 days') AS active_30d,
              (SELECT count(DISTINCT user_id)::int FROM usage_events WHERE ts > now() - interval '1 day') AS active_1d`,
    ),
    c.db.query("SELECT status, count(*)::int AS n FROM support_tickets GROUP BY 1"),
  ]);
  const byModel = await c.db.query(
    `SELECT provider, coalesce(model, '') AS model, count(*)::int AS requests, count(*) FILTER (WHERE status >= 400)::int AS failed
       FROM usage_events WHERE ${IN_RANGE("ts")} GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 30`,
    r,
  );
  return json(200, { from, to, signups: signups.rows, activity: activity.rows, plans: plans.rows, totals: totals.rows[0], tickets: tickets.rows, by_model: byModel.rows });
}

async function finance(c: Ctx): Promise<Response> {
  const { from, to } = range(c.query);
  const r = [from, to];
  const [daily, invoices, credits, byProvider, top, refunds] = await Promise.all([
    c.db.query(
      `SELECT to_char(ts, 'YYYY-MM-DD') AS day, coalesce(sum(cost_micros) FILTER (WHERE funding = 'wallet'), 0)::bigint AS usage_revenue_micros,
              coalesce(sum(cost_micros) FILTER (WHERE funding = 'trial'), 0)::bigint AS trial_usage_micros,
              coalesce(sum(provider_cost_micros), 0)::bigint AS provider_cost_micros,
              coalesce(sum(provider_cost_micros) FILTER (WHERE funding = 'wallet'), 0)::bigint AS paid_provider_cost_micros
         FROM usage_events WHERE ${IN_RANGE("ts")} GROUP BY 1 ORDER BY 1`,
      r,
    ),
    c.db.query(
      `SELECT to_char(paid_at, 'YYYY-MM-DD') AS day, count(*)::int AS n, coalesce(sum(amount_micros), 0)::bigint AS amount_micros
         FROM invoices WHERE ${IN_RANGE("paid_at")} GROUP BY 1 ORDER BY 1`,
      r,
    ),
    c.db.query(
      `SELECT kind, count(*)::int AS n, coalesce(sum(delta_micros), 0)::bigint AS micros
         FROM credits WHERE kind <> 'usage' AND ${IN_RANGE("ts")} GROUP BY 1 ORDER BY 1`,
      r,
    ),
    c.db.query(
      `SELECT provider, coalesce(model, '') AS model, count(*)::int AS requests,
              coalesce(sum(cost_micros), 0)::bigint AS charged_micros, coalesce(sum(provider_cost_micros), 0)::bigint AS provider_cost_micros
         FROM usage_events WHERE ${IN_RANGE("ts")} GROUP BY 1, 2 ORDER BY 5 DESC LIMIT 30`,
      r,
    ),
    c.db.query(
      `SELECT u.id, u.email, coalesce(sum(e.cost_micros), 0)::bigint AS charged_micros, coalesce(sum(e.provider_cost_micros), 0)::bigint AS provider_cost_micros, count(*)::int AS requests
         FROM usage_events e JOIN users u ON u.id = e.user_id WHERE ${IN_RANGE("e.ts")}
        GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 20`,
      r,
    ),
    c.db.query(
      `SELECT r.id, r.created_at, r.purpose, r.amount_micros, r.credit_removed_micros, r.reason, u.id AS customer_id, u.email, a.email AS actor
         FROM refunds r JOIN users u ON u.id = r.user_id LEFT JOIN users a ON a.id = r.actor_user_id
        WHERE ${IN_RANGE("r.created_at")} ORDER BY r.created_at DESC LIMIT 200`,
      r,
    ),
  ]);
  const sum = (rows: Record<string, unknown>[], k: string) => rows.reduce((a, x) => a + Number(x[k] ?? 0), 0);
  const plansMicros = sum(invoices.rows, "amount_micros");
  const topups = Number((credits.rows.find((x) => x.kind === "topup") as { micros?: string } | undefined)?.micros ?? 0);
  const refunded = refunds.rows.reduce((a, x) => a + Number((x as { amount_micros: string }).amount_micros), 0);
  const usageRevenue = sum(daily.rows, "usage_revenue_micros");
  const providerCost = sum(daily.rows, "provider_cost_micros");
  const paidProviderCost = sum(daily.rows, "paid_provider_cost_micros");
  return json(200, {
    from,
    to,
    totals: {
      plan_payments_micros: plansMicros,
      topups_micros: topups,
      refunds_micros: refunded,
      cash_in_micros: plansMicros + topups - refunded,
      usage_revenue_micros: usageRevenue,
      trial_usage_micros: sum(daily.rows, "trial_usage_micros"),
      provider_cost_micros: providerCost,
      // Free-trial use costs us but earns nothing; it's shown apart so the margin on paid use is honest.
      trial_provider_cost_micros: providerCost - paidProviderCost,
      usage_margin_micros: usageRevenue - paidProviderCost,
    },
    daily: daily.rows,
    invoices: invoices.rows,
    credits: credits.rows,
    by_provider: byProvider.rows,
    top_customers: top.rows,
    refunds: refunds.rows,
  });
}

/** A CSV cell. Cells that a spreadsheet would run as a formula start with a quote mark. */
export function csvCell(v: unknown): string {
  if (v === null || v === undefined) return "";
  let s = v instanceof Date ? v.toISOString() : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: Record<string, unknown>[], columns: string[]): string {
  return [columns.join(","), ...rows.map((r) => columns.map((k) => csvCell(r[k])).join(","))].join("\r\n") + "\r\n";
}

const EXPORTS: Record<string, { perm: "customers.view" | "reports.view" | "finance.view"; columns: string[]; sql: string; dated: boolean }> = {
  customers: {
    perm: "customers.view",
    columns: ["id", "email", "status", "plan_status", "signed_up", "balance_usd"],
    dated: false,
    sql: `SELECT u.id, u.email, u.status, s.status AS plan_status, to_char(u.created_at, 'YYYY-MM-DD') AS signed_up,
                 round(coalesce(w.balance_micros, 0) / 1e6, 2) AS balance_usd
            FROM users u LEFT JOIN LATERAL (SELECT status FROM subscriptions s WHERE s.user_id = u.id ORDER BY created_at DESC LIMIT 1) s ON true
            LEFT JOIN wallets w ON w.user_id = u.id
           WHERE u.auth0_sub NOT LIKE 'erased|%' ORDER BY u.created_at LIMIT 50000`,
  },
  usage: {
    perm: "reports.view",
    columns: ["day", "provider", "model", "requests", "failed", "input_units", "output_units"],
    dated: true,
    sql: `SELECT to_char(ts, 'YYYY-MM-DD') AS day, provider, model, count(*) AS requests, count(*) FILTER (WHERE status >= 400) AS failed,
                 sum(input_units) AS input_units, sum(output_units) AS output_units
            FROM usage_events WHERE ${IN_RANGE("ts")} GROUP BY 1, 2, 3 ORDER BY 1, 2, 3`,
  },
  finance: {
    perm: "finance.view",
    columns: ["day", "provider", "model", "requests", "charged_usd", "provider_cost_usd", "margin_usd"],
    dated: true,
    sql: `SELECT to_char(ts, 'YYYY-MM-DD') AS day, provider, model, count(*) AS requests,
                 round(sum(cost_micros) / 1e6, 4) AS charged_usd, round(sum(provider_cost_micros) / 1e6, 4) AS provider_cost_usd,
                 round((sum(cost_micros) - sum(provider_cost_micros)) / 1e6, 4) AS margin_usd
            FROM usage_events WHERE ${IN_RANGE("ts")} GROUP BY 1, 2, 3 ORDER BY 1, 2, 3`,
  },
  payments: {
    perm: "finance.view",
    columns: ["date", "type", "customer", "amount_usd", "reference"],
    dated: true,
    sql: `SELECT to_char(i.paid_at, 'YYYY-MM-DD') AS date, 'plan' AS type, u.email AS customer, round(i.amount_micros / 1e6, 2) AS amount_usd, i.id AS reference
            FROM invoices i JOIN users u ON u.id = i.user_id WHERE ${IN_RANGE("i.paid_at")}
          UNION ALL
          SELECT to_char(c.ts, 'YYYY-MM-DD'), c.kind, u.email, round(c.delta_micros / 1e6, 2), c.ref
            FROM credits c JOIN users u ON u.id = c.user_id WHERE c.kind NOT IN ('usage', 'refund') AND ${IN_RANGE("c.ts")}
          UNION ALL
          SELECT to_char(f.created_at, 'YYYY-MM-DD'), 'refund', u.email, -round(f.amount_micros / 1e6, 2), f.id
            FROM refunds f JOIN users u ON u.id = f.user_id WHERE ${IN_RANGE("f.created_at")}
          ORDER BY 1`,
  },
};

async function exportCsv(c: Ctx): Promise<Response> {
  const kind = c.params.kind!;
  const spec = EXPORTS[kind];
  if (!spec) return notFound("That download");
  if (!c.can(spec.perm)) return bad("Your role can't download this. Ask the owner if you need it.");
  const r = spec.dated ? range(c.query) : null;
  const { rows } = await c.db.query(spec.sql, r ? [r.from, r.to] : []);
  await c.audit("export.download", null, { kind, rows: rows.length, ...(r ?? {}) });
  return download(toCsv(rows, spec.columns), `less-usage-${kind}${r ? `-${r.from}-to-${r.to}` : ""}.csv`);
}

// Safety -------------------------------------------------------------------------

async function abuse(c: Ctx): Promise<Response> {
  const [flags, blocked] = await Promise.all([
    c.db.query(
      `SELECT f.id, f.kind, f.created_at, f.resolved_at, u.id AS customer_id, u.email
         FROM abuse_flags f JOIN users u ON u.id = f.user_id
        ORDER BY f.resolved_at NULLS FIRST, f.created_at DESC LIMIT 200`,
    ),
    c.db.query("SELECT encode(ip_hash, 'hex') AS id, reason, created_at FROM ip_blocklist ORDER BY created_at DESC LIMIT 500"),
  ]);
  return json(200, { flags: flags.rows, blocked: blocked.rows.map((b) => ({ ...b, label: `Address ${String(b.id).slice(0, 8)}…` })) });
}

async function flag(c: Ctx): Promise<Response> {
  if (!isUuid(c.params.id)) return notFound("That customer");
  const kind = str(c.body, "kind", { max: 100, label: "What happened" });
  const { rows } = await c.db.query("INSERT INTO abuse_flags (user_id, kind) SELECT id, $2 FROM users WHERE id = $1 RETURNING id", [c.params.id, kind]);
  if (!rows.length) return notFound("That customer");
  await c.audit("abuse.flag", c.params.id, { kind });
  return ok();
}

async function resolveFlag(c: Ctx): Promise<Response> {
  if (!/^\d{1,18}$/.test(c.params.id ?? "")) return notFound("That flag");
  const { rows } = await c.db.query<{ user_id: string }>("UPDATE abuse_flags SET resolved_at = now() WHERE id = $1 AND resolved_at IS NULL RETURNING user_id", [c.params.id]);
  if (!rows.length) return notFound("That flag");
  await c.audit("abuse.resolve", rows[0]!.user_id, { flag: c.params.id });
  return ok();
}

/** Blocks new sign-ups from an address. Only a keyed hash of it is stored. */
async function block(c: Ctx): Promise<Response> {
  const ip = str(c.body, "ip", { max: 45, label: "The internet address" });
  if (!/^[0-9a-fA-F:.]+$/.test(ip) || !(/^\d{1,3}(\.\d{1,3}){3}$/.test(ip) || ip.includes(":"))) throw new BadInput("That doesn't look like an internet (IP) address.");
  const reason = str(c.body, "reason", { min: 3, max: 200, label: "A reason" });
  const hash = hashIp(ip, c.deps.pepper);
  await c.db.query("INSERT INTO ip_blocklist (ip_hash, reason) VALUES ($1, $2) ON CONFLICT (ip_hash) DO UPDATE SET reason = EXCLUDED.reason", [hash, reason]);
  await c.audit("abuse.block", null, { id: hash.toString("hex").slice(0, 8), reason });
  return ok();
}

async function unblock(c: Ctx): Promise<Response> {
  if (!/^[0-9a-f]{64}$/.test(c.params.id ?? "")) return notFound("That address");
  const { rowCount } = await c.db.query("DELETE FROM ip_blocklist WHERE ip_hash = decode($1, 'hex')", [c.params.id]);
  if (!rowCount) return notFound("That address");
  await c.audit("abuse.unblock", null, { id: c.params.id!.slice(0, 8) });
  return ok();
}

// Audit log ----------------------------------------------------------------------

async function audit(c: Ctx): Promise<Response> {
  const { limit, offset } = paging(c.query, 200);
  const where: string[] = [];
  const args: unknown[] = [];
  const action = c.query.get("action");
  if (action && /^[a-z_.]{1,60}$/.test(action)) {
    args.push(`${action}%`);
    where.push(`l.action LIKE $${args.length}`);
  }
  const actor = (c.query.get("actor") ?? "").trim();
  if (actor) {
    args.push(`%${actor.slice(0, 200).replace(/[\\%_]/g, (m) => `\\${m}`)}%`);
    where.push(`a.email ILIKE $${args.length}`);
  }
  if (isUuid(c.query.get("customer"))) {
    args.push(c.query.get("customer"));
    where.push(`l.target_user_id = $${args.length}`);
  }
  args.push(limit, offset);
  const { rows } = await c.db.query(
    `SELECT l.id, l.ts, l.action, l.details, a.email AS actor, t.email AS target, l.target_user_id
       FROM audit_log l LEFT JOIN users a ON a.id = l.actor_user_id LEFT JOIN users t ON t.id = l.target_user_id
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY l.id DESC LIMIT $${args.length - 1} OFFSET $${args.length}`,
    args,
  );
  return json(200, { entries: rows, limit, offset });
}

export const reportRoutes: Route[] = [
  { method: "GET", path: "/reports/overview", perm: "reports.view", handler: overview },
  { method: "GET", path: "/reports/finance", perm: "finance.view", handler: finance },
  { method: "GET", path: "/exports/:kind", perm: "exports.download", handler: exportCsv },
  { method: "GET", path: "/abuse", perm: "abuse.view", handler: abuse },
  { method: "POST", path: "/abuse/flag/:id", perm: "abuse.manage", handler: flag },
  { method: "POST", path: "/abuse/flags/:id/resolve", perm: "abuse.manage", handler: resolveFlag },
  { method: "POST", path: "/abuse/block", perm: "abuse.manage", handler: block },
  { method: "POST", path: "/abuse/blocked/:id/delete", perm: "abuse.manage", handler: unblock },
  { method: "GET", path: "/audit", perm: "audit.view", handler: audit },
];
