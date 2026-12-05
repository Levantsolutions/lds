/**
 * Visitor analytics for the public website, without cookies.
 *
 * A page sends one small beacon per view (POST /api/collect). We keep the
 * page, the country (from the hosting network, not a lookup of the address),
 * the visitor's local hour, the referring site's name and the kind of device.
 * The IP address and browser details are never stored: they're mixed with a
 * random salt that changes every day into a `visitor` hash, used only to count
 * different visitors that day. Earlier salts are deleted.
 *
 * Each night the detailed rows are added up into daily totals and deleted.
 * Browsers that send "Do Not Track" or "Global Privacy Control" aren't counted.
 */
import { createHash, randomBytes } from "node:crypto";
import type { Db, Queryable } from "./db";
import { json, readBodyLimited } from "./http";

const BOT = /bot|crawl|spider|slurp|headless|lighthouse|preview|monitor|curl|wget|python|httpclient|axios|node-fetch/i;
const NO_CONTENT = () => new Response(null, { status: 204, headers: { "cache-control": "no-store" } });

export interface CollectMeta {
  ip?: string;
  country?: string;
}

/** The page's path, without query or fragment, if it's a public page we count. */
export function cleanPath(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 300) return null;
  let p = raw.split(/[?#]/)[0]!;
  if (!p.startsWith("/") || p.startsWith("//")) return null;
  if (/^\/(app|admin|api)(\/|$)/.test(p)) return null;
  p = p.replace(/\/index\.html$/, "/").replace(/\.html$/, "");
  if (!/^\/[A-Za-z0-9\-._~/]*$/.test(p)) return null;
  return p.slice(0, 200);
}

/** The referring site's host name, or null for direct visits and our own pages. */
export function referrerHost(raw: unknown, ownHost: string): string | null {
  if (typeof raw !== "string" || !raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    const host = u.hostname.replace(/^www\./, "").toLowerCase();
    if (!host || host === ownHost.replace(/^www\./, "")) return null;
    return host.slice(0, 100);
  } catch {
    return null;
  }
}

export function localHour(tz: unknown, now: Date): number | null {
  if (typeof tz !== "string" || tz.length > 64) return null;
  try {
    const h = Number(new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", hourCycle: "h23" }).format(now));
    return Number.isInteger(h) && h >= 0 && h <= 23 ? h : null;
  } catch {
    return null;
  }
}

export function deviceFrom(width: unknown, ua: string): "desktop" | "mobile" | "tablet" {
  const w = typeof width === "number" && Number.isFinite(width) ? width : 0;
  if (/ipad|tablet/i.test(ua) || (w >= 600 && w < 1024 && /android|mobile/i.test(ua))) return "tablet";
  if (/mobi|iphone|android/i.test(ua) || (w > 0 && w < 600)) return "mobile";
  return "desktop";
}

async function todaysSalt(q: Queryable, day: string): Promise<Buffer> {
  await q.query("INSERT INTO site_view_salts (day, salt) VALUES ($1, $2) ON CONFLICT (day) DO NOTHING", [day, randomBytes(32)]);
  const { rows } = await q.query<{ salt: Buffer }>("SELECT salt FROM site_view_salts WHERE day = $1", [day]);
  return rows[0]!.salt;
}

export function createCollector(deps: { db: Db; siteUrl: string; now?: () => Date }) {
  const ownHost = new URL(deps.siteUrl).hostname;
  return async function collect(req: Request, meta: CollectMeta): Promise<Response> {
    if (req.method !== "POST") return json(405, { error: { code: "method_not_allowed", message: "Not available." } });
    if (req.headers.get("dnt") === "1" || req.headers.get("sec-gpc") === "1") return NO_CONTENT();
    const ua = req.headers.get("user-agent") ?? "";
    if (!ua || BOT.test(ua)) return NO_CONTENT();
    // Only our own pages send beacons.
    const origin = req.headers.get("origin");
    if (origin && origin !== deps.siteUrl) return NO_CONTENT();
    let body: Record<string, unknown>;
    try {
      const v = JSON.parse(await readBodyLimited(req, 2048)) as unknown;
      if (!v || typeof v !== "object" || Array.isArray(v)) return NO_CONTENT();
      body = v as Record<string, unknown>;
    } catch {
      return NO_CONTENT();
    }
    const path = cleanPath(body.p);
    if (!path) return NO_CONTENT();
    const now = deps.now?.() ?? new Date();
    const day = now.toISOString().slice(0, 10);
    const country = meta.country && /^[A-Z]{2}$/.test(meta.country) ? meta.country : null;
    const salt = await todaysSalt(deps.db, day);
    const visitor = createHash("sha256").update(salt).update(meta.ip ?? "").update("\0").update(ua).digest().subarray(0, 16);
    await deps.db.query(
      "INSERT INTO site_views (ts, path, country, local_hour, referrer, device, visitor, new_visit) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
      [now, path, country, localHour(body.tz, now), referrerHost(body.r, ownHost), deviceFrom(body.w, ua), visitor, body.n === true],
    );
    return NO_CONTENT();
  };
}

/**
 * Totals per day and breakdown from the detailed rows, for days after the
 * last rolled-up day. `$1`/`$2` bound the days (inclusive).
 */
export const LIVE_TOTALS_SQL = `
  WITH v AS (
    SELECT (ts AT TIME ZONE 'UTC')::date AS day, path, coalesce(country, '') AS country, device,
           coalesce(referrer, '') AS referrer, coalesce(local_hour::text, '') AS hour, visitor, new_visit
      FROM site_views
     WHERE ts >= ($1::date)::timestamp AT TIME ZONE 'UTC' AND ts < ($2::date + 1)::timestamp AT TIME ZONE 'UTC'
  )
  SELECT day,
         CASE WHEN GROUPING(path) = 0 THEN 'path' WHEN GROUPING(country) = 0 THEN 'country' WHEN GROUPING(device) = 0 THEN 'device'
              WHEN GROUPING(referrer) = 0 THEN 'referrer' WHEN GROUPING(hour) = 0 THEN 'hour' ELSE 'total' END AS dim,
         coalesce(path, country, device, referrer, hour, '') AS key,
         count(*)::int AS views, count(DISTINCT visitor)::int AS visitors, count(*) FILTER (WHERE new_visit)::int AS visits
    FROM v
   GROUP BY GROUPING SETS ((day), (day, path), (day, country), (day, device), (day, referrer), (day, hour))`;

/**
 * The nightly job: adds every finished day's views to the daily totals, then
 * deletes those detailed rows and old salts. Safe to run more than once.
 */
export async function rollUpViews(db: Db, now = new Date()): Promise<{ days: number; deleted: number }> {
  const today = now.toISOString().slice(0, 10);
  return db.tx(async (q) => {
    const { rows } = await q.query<{ first: string | null }>("SELECT to_char(min(ts AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS first FROM site_views WHERE ts < ($1::date)::timestamp AT TIME ZONE 'UTC'", [today]);
    const first = rows[0]?.first;
    let days = 0;
    let deleted = 0;
    if (first) {
      const yesterday = new Date(`${today}T00:00:00Z`);
      yesterday.setUTCDate(yesterday.getUTCDate() - 1);
      const last = yesterday.toISOString().slice(0, 10);
      const ins = await q.query(
        `INSERT INTO site_view_daily (day, dim, key, views, visitors, visits)
         SELECT day, dim, key, views, visitors, visits FROM (${LIVE_TOTALS_SQL}) t
         ON CONFLICT (day, dim, key) DO UPDATE SET views = site_view_daily.views + EXCLUDED.views,
           visitors = site_view_daily.visitors + EXCLUDED.visitors, visits = site_view_daily.visits + EXCLUDED.visits
         RETURNING day`,
        [first, last],
      );
      days = new Set(ins.rows.map((r) => String((r as { day: unknown }).day))).size;
      const del = await q.query("DELETE FROM site_views WHERE ts < ($1::date)::timestamp AT TIME ZONE 'UTC'", [today]);
      deleted = del.rowCount ?? 0;
    }
    await q.query("DELETE FROM site_view_salts WHERE day < $1::date", [today]);
    return { days, deleted };
  });
}
