/**
 * The console's data: usage summary (tiles, chart, recent activity), access
 * keys and the wallet ledger. Everything here is computed from stored
 * metadata (counts, sizes, costs, times); no content exists to read.
 *
 *   GET  /api/usage/summary?from=YYYY-MM-DD&to=YYYY-MM-DD&tz=Area/City&limit=25 (requests listed, up to 200)
 *   GET  /api/keys            POST /api/keys {name}      POST /api/keys/revoke {id}
 *   GET  /api/wallet
 */
import { listInputPrice, PRICES_AS_OF } from "../../providers/src/index";
import { apiError, requirePost } from "./api";
import type { Db } from "./db";
import { json, readBodyLimited } from "./http";
import { createApiKey, listApiKeys, revokeApiKey, type KeyEnv } from "./keys";
import { readSession, type Session } from "./sessions";

/** The model a customer's coding agent would otherwise have used to read the files; its list input price values the savings. */
export const DEFAULT_AGENT_MODEL = "claude-opus-5-5";
const MAX_DAYS = 366;
const MAX_KEYS = 10;
const MAX_LISTED = 200;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ConsoleDeps {
  db: Db;
  siteUrl: string;
  pepper: Buffer;
  keyEnv: KeyEnv;
}

function validTimeZone(tz: string | null): string {
  if (!tz || tz.length > 64) return "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return "UTC";
  }
}

/** Every calendar day from `from` to `to`, inclusive. */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  const d = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (d <= end && out.length <= MAX_DAYS) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

function todayIn(tz: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

export function createConsoleRoutes(deps: ConsoleDeps) {
  const { db } = deps;

  async function signedIn(req: Request): Promise<Session | Response> {
    if (req.method !== "GET") return apiError(405, "method_not_allowed", "Not available.");
    const s = await readSession(db, req);
    return s ?? apiError(401, "signed_out", "You've been signed out. Please sign in again.");
  }

  async function usageSummary(req: Request): Promise<Response> {
    const s = await signedIn(req);
    if (s instanceof Response) return s;
    const url = new URL(req.url);
    const tz = validTimeZone(url.searchParams.get("tz"));
    let to = url.searchParams.get("to") ?? "";
    let from = url.searchParams.get("from") ?? "";
    if (!DAY.test(to)) to = todayIn(tz);
    if (!DAY.test(from)) {
      // Default: the current billing period, or the last 30 days when there is none yet.
      const { rows } = await db.query<{ start: string | null }>(
        `SELECT to_char((current_period_end - interval '1 month') AT TIME ZONE $2, 'YYYY-MM-DD') AS start
           FROM subscriptions WHERE user_id = $1 AND plan = 'hosted' AND current_period_end > now() AND status <> 'trialing'`,
        [s.userId, tz],
      );
      const d = new Date(`${to}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() - 29);
      from = rows[0]?.start ?? d.toISOString().slice(0, 10);
    }
    const limitParam = Number(url.searchParams.get("limit") ?? 25);
    const limit = Number.isInteger(limitParam) ? Math.min(MAX_LISTED, Math.max(1, limitParam)) : 25;
    const days = daysBetween(from, to);
    if (days.length === 0 || days.length > MAX_DAYS) return apiError(400, "invalid_range", "Choose a date range of up to a year, with the start before the end.");

    // [from 00:00, to+1 00:00) in the person's time zone.
    const range = [s.userId, from, to, tz];
    const inRange = "ts >= ($2::date)::timestamp AT TIME ZONE $4 AND ts < (($3::date + 1))::timestamp AT TIME ZONE $4";
    const [totals, biggest, daily, recent, fees] = await Promise.all([
      db.query<{ spend: string; saved: string; requests: string; failed: string }>(
        `SELECT COALESCE(SUM(cost_micros) FILTER (WHERE funding = 'wallet'), 0) AS spend,
                COALESCE(SUM(GREATEST(input_units - output_units, 0)) FILTER (WHERE status = 200), 0) AS saved,
                COUNT(*) FILTER (WHERE status = 200) AS requests,
                COUNT(*) FILTER (WHERE status <> 200) AS failed
           FROM usage_events WHERE user_id = $1 AND ${inRange}`,
        range,
      ),
      db.query<{ saved: number; ts: Date; mode: string }>(
        `SELECT input_units - output_units AS saved, ts, mode FROM usage_events
          WHERE user_id = $1 AND status = 200 AND input_units > output_units AND ${inRange}
          ORDER BY input_units - output_units DESC, ts DESC LIMIT 1`,
        range,
      ),
      db.query<{ day: string; used: string; without: string }>(
        `SELECT to_char(ts AT TIME ZONE $4, 'YYYY-MM-DD') AS day, SUM(output_units) AS used, SUM(input_units) AS without
           FROM usage_events WHERE user_id = $1 AND status = 200 AND ${inRange} GROUP BY 1 ORDER BY 1`,
        range,
      ),
      db.query<{ ts: Date; mode: string; model: string | null; status: number; error_code: string | null; input_units: number; output_units: number; cost_micros: string; funding: string | null }>(
        `SELECT ts, mode, model, status, error_code, input_units, output_units, cost_micros, funding
           FROM usage_events WHERE user_id = $1 AND ${inRange} ORDER BY ts DESC LIMIT $5`,
        [...range, limit],
      ),
      db.query<{ fees: string }>(
        `SELECT COALESCE(SUM(amount_micros), 0) AS fees FROM invoices
          WHERE user_id = $1 AND paid_at >= ($2::date)::timestamp AT TIME ZONE $4 AND paid_at < (($3::date + 1))::timestamp AT TIME ZONE $4`,
        range,
      ),
    ]);

    const t = totals.rows[0]!;
    const saved = Number(t.saved);
    const priceModel = DEFAULT_AGENT_MODEL;
    const pricePerMTok = listInputPrice(priceModel);
    const byDay = new Map(daily.rows.map((r) => [r.day, r]));
    const b = biggest.rows[0];
    return json(200, {
      range: { from, to, tz, days: days.length },
      tiles: {
        spend: {
          micros: Number(t.spend) + Number(fees.rows[0]!.fees),
          usage_micros: Number(t.spend),
          subscription_micros: Number(fees.rows[0]!.fees),
        },
        tokens_saved: { estimated: true, tokens: saved },
        dollars_saved: { estimated: true, micros: Math.round(saved * pricePerMTok), basis: { model: priceModel, usd_per_mtok: pricePerMTok, as_of: PRICES_AS_OF } },
        biggest_save: b ? { estimated: true, tokens: Number(b.saved), at: b.ts.toISOString(), mode: b.mode } : null,
        requests: Number(t.requests),
        stepped_aside: Number(t.failed),
      },
      chart: days.map((day) => ({ day, used: Number(byDay.get(day)?.used ?? 0), without_estimated: Number(byDay.get(day)?.without ?? 0) })),
      recent: recent.rows.map((r) => ({
        at: r.ts.toISOString(),
        mode: r.mode,
        model: r.model,
        ok: r.status === 200,
        error_code: r.error_code,
        input_units: r.input_units,
        output_units: r.output_units,
        cost_micros: Number(r.cost_micros),
        funding: r.funding,
      })),
    });
  }

  async function keys(req: Request): Promise<Response> {
    if (req.method === "GET") {
      const s = await signedIn(req);
      if (s instanceof Response) return s;
      return json(200, { keys: await listApiKeys(db, s.userId) });
    }
    const s = await requirePost(db, req, deps.siteUrl);
    if (s instanceof Response) return s;
    let name = "";
    try {
      const body = JSON.parse((await readBodyLimited(req, 2_048)) || "{}") as { name?: unknown };
      if (typeof body.name === "string") name = body.name.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 60);
    } catch {
      return apiError(400, "invalid_request", "Something was wrong with that request. Please reload the page and try again.");
    }
    const active = await listApiKeys(db, s.userId);
    if (active.length >= MAX_KEYS) return apiError(409, "too_many_keys", `You can have up to ${MAX_KEYS} keys. Revoke one you no longer use first.`);
    const created = await createApiKey(db, s.userId, { name: name || `Key ${active.length + 1}`, env: deps.keyEnv, pepper: deps.pepper });
    await db.query("INSERT INTO audit_log (actor_user_id, action, target_user_id, details) VALUES ($1, 'key.created', $1, $2)", [s.userId, JSON.stringify({ key_id: created.id, prefix: created.prefix })]);
    return json(201, { key: created.key, id: created.id, name: created.name, prefix: created.prefix, created_at: created.createdAt });
  }

  async function revokeKey(req: Request): Promise<Response> {
    const s = await requirePost(db, req, deps.siteUrl);
    if (s instanceof Response) return s;
    let id = "";
    try {
      const body = JSON.parse(await readBodyLimited(req, 1_024)) as { id?: unknown };
      if (typeof body.id === "string") id = body.id;
    } catch {
      /* handled below */
    }
    if (!UUID.test(id)) return apiError(400, "invalid_request", "Something was wrong with that request. Please reload the page and try again.");
    if (!(await revokeApiKey(db, s.userId, id))) return apiError(404, "not_found", "That key was already revoked, or isn't yours.");
    await db.query("INSERT INTO audit_log (actor_user_id, action, target_user_id, details) VALUES ($1, 'key.revoked', $1, $2)", [s.userId, JSON.stringify({ key_id: id })]);
    return json(200, { revoked: true });
  }

  async function wallet(req: Request): Promise<Response> {
    const s = await signedIn(req);
    if (s instanceof Response) return s;
    const [w, ledger, held] = await Promise.all([
      db.query<{ balance_micros: string }>("SELECT balance_micros FROM wallets WHERE user_id = $1", [s.userId]),
      db.query<{ ts: Date; delta_micros: string; kind: string }>("SELECT ts, delta_micros, kind FROM credits WHERE user_id = $1 ORDER BY ts DESC, id DESC LIMIT 50", [s.userId]),
      db.query<{ held: string }>(
        "SELECT COALESCE(SUM(amount_micros), 0) AS held FROM wallet_holds WHERE user_id = $1 AND funding = 'wallet' AND settled_at IS NULL AND expires_at > now()",
        [s.userId],
      ),
    ]);
    return json(200, {
      balance_micros: Number(w.rows[0]?.balance_micros ?? 0),
      held_micros: Number(held.rows[0]!.held),
      ledger: ledger.rows.map((r) => ({ at: r.ts.toISOString(), kind: r.kind, delta_micros: Number(r.delta_micros) })),
    });
  }

  return { usageSummary, keys, revokeKey, wallet };
}
