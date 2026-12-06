/**
 * One-click connect: an app gets its own access key without anyone copying it.
 *
 *   1. The app (say, the Claude desktop add-on) calls POST /api/connect/start.
 *      It gets a secret device code, which it keeps, and a short user code.
 *   2. It opens the browser at /app/connect.html?code=<user code>. The customer
 *      signs in if needed and clicks Allow (POST /api/connect/decide).
 *   3. Meanwhile the app polls POST /api/connect/poll with its device code.
 *      Once allowed, the next poll creates the key and returns it, once.
 *
 * The key is made at that last step, so it is never stored anywhere but the
 * app. A link someone else sends you can't take money from your account
 * unnoticed: the page names the app and the computer type, shows the code the
 * app shows, warns when the request came from a different network, and the
 * link lasts ten minutes.
 *
 *   POST /api/connect/start   {app, platform, offer?}  → {device_code, user_code, verification_url, expires_in, interval}
 *   POST /api/connect/poll    {device_code}            → {status: pending|approved|denied|expired|claimed, key?, also?}
 *   GET  /api/connect/info?code=XXXX-XXXX (signed in)   → what is asking, for the approval page
 *   POST /api/connect/decide  {code, allow, also?} (signed in, from our page)
 *
 * `offer` lists other apps on the same computer the asking app can set up
 * (the Claude desktop add-on can set up Claude Code); the page shows them as
 * ticked boxes, and `also` carries the customer's choice back to the app.
 */
import { createHmac, randomBytes, randomInt } from "node:crypto";
import { apiError, requirePost } from "./api";
import type { Db } from "./db";
import { json, readBodyLimited } from "./http";
import { MAX_ACTIVE_KEYS, createApiKey, type KeyEnv } from "./keys";
import { readSession } from "./sessions";
import { hashIp } from "./signin";

export const CONNECT_APPS = {
  claude_desktop: "Claude desktop",
  claude_code: "Claude Code",
  vscode: "VS Code",
  cursor: "Grok Build (Cursor)",
  windsurf: "Devin Desktop (Windsurf)",
  codex: "Codex",
  gemini_cli: "Gemini CLI",
  copilot_cli: "GitHub Copilot CLI",
  cline: "Cline",
  kiro: "Kiro",
  antigravity: "Antigravity",
} as const;
export type ConnectApp = keyof typeof CONNECT_APPS;

/** Apps another app may set up on the same computer, with what the page calls them. */
export const ALSO_APPS = {
  claude_code: "Claude Code (the Code tab in Claude desktop, and the terminal)",
  codex: "Codex",
  gemini_cli: "Gemini CLI",
  cursor: "Grok Build (Cursor)",
  windsurf: "Devin Desktop (Windsurf)",
  copilot_cli: "GitHub Copilot CLI",
  cline: "Cline",
  kiro: "Kiro",
  antigravity: "Antigravity",
} as const;
export type AlsoApp = keyof typeof ALSO_APPS;

/** A list of distinct apps from ALSO_APPS, or null if anything in it isn't one. */
function alsoList(v: unknown): AlsoApp[] | null {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > Object.keys(ALSO_APPS).length) return null;
  if (!v.every((x) => typeof x === "string" && x in ALSO_APPS)) return null;
  return [...new Set(v as AlsoApp[])];
}

export const CONNECT_PLATFORMS = { mac: "Mac", windows: "Windows", linux: "Linux", other: "computer" } as const;
export type ConnectPlatform = keyof typeof CONNECT_PLATFORMS;

const TTL_SECONDS = 600;
const POLL_INTERVAL_SECONDS = 2;
/** No 0/O, 1/I/L: easy to compare by eye. */
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const USER_CODE = /^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/;
const DEVICE_CODE = /^lu_dc_[A-Za-z0-9_-]{43}$/;
const BAD_REQUEST = "Something was wrong with that request. Please go back to the app and try connecting again.";
const EXPIRED = "This connection link has expired or was already used. Go back to the app and connect again.";

export interface ConnectDeps {
  db: Db;
  siteUrl: string;
  pepper: Buffer;
  keyEnv: KeyEnv;
}

export interface ConnectMeta {
  ip?: string;
}

function userCode(): string {
  let s = "";
  for (let i = 0; i < 8; i++) s += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

function keyName(app: ConnectApp, platform: ConnectPlatform): string {
  return platform === "other" ? CONNECT_APPS[app] : `${CONNECT_APPS[app]} (${CONNECT_PLATFORMS[platform]})`;
}

async function readJson(req: Request, max: number): Promise<Record<string, unknown> | null> {
  try {
    const v = JSON.parse(await readBodyLimited(req, max)) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function createConnectRoutes(deps: ConnectDeps) {
  const { db, pepper } = deps;
  const deviceHash = (code: string) => createHmac("sha256", pepper).update(`connect:${code}`).digest();

  /** Step 1, called by the app. No account needed: nothing happens until someone signed in allows it. */
  async function start(req: Request, meta: ConnectMeta = {}): Promise<Response> {
    if (req.method !== "POST") return apiError(405, "method_not_allowed", "Not available.");
    const body = await readJson(req, 1_024);
    const app = body?.app;
    const platform = body?.platform;
    const offered = alsoList(body?.offer);
    if (typeof app !== "string" || !(app in CONNECT_APPS) || typeof platform !== "string" || !(platform in CONNECT_PLATFORMS) || !offered) {
      return apiError(400, "invalid_request", BAD_REQUEST);
    }
    await db.query("DELETE FROM connect_codes WHERE expires_at < now() - interval '1 hour'");
    const deviceCode = `lu_dc_${randomBytes(32).toString("base64url")}`;
    const ipHash = meta.ip ? hashIp(meta.ip, pepper) : null;
    // A clash on the 8-character code is very unlikely; try again a few times if it happens.
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = userCode();
      const { rowCount } = await db.query(
        `INSERT INTO connect_codes (device_hash, user_code, app, platform, ip_hash, expires_at, offered)
         VALUES ($1, $2, $3, $4, $5, now() + $6::int * interval '1 second', $7)
         ON CONFLICT (user_code) DO NOTHING`,
        [deviceHash(deviceCode), code, app, platform, ipHash, TTL_SECONDS, offered.filter((a) => a !== app)],
      );
      if (rowCount) {
        return json(201, {
          device_code: deviceCode,
          user_code: code,
          verification_url: `${deps.siteUrl}/app/connect.html?code=${code}`,
          expires_in: TTL_SECONDS,
          interval: POLL_INTERVAL_SECONDS,
        });
      }
    }
    return apiError(503, "busy", "Less Usage is busy. Please try again in a minute.");
  }

  /** Step 3, called by the app until it has its key. The key is created here and returned this once. */
  async function poll(req: Request): Promise<Response> {
    if (req.method !== "POST") return apiError(405, "method_not_allowed", "Not available.");
    const body = await readJson(req, 1_024);
    const code = body?.device_code;
    if (typeof code !== "string" || !DEVICE_CODE.test(code)) return apiError(400, "invalid_request", BAD_REQUEST);

    const result = await db.tx(async (q) => {
      const { rows } = await q.query<{ id: string; app: ConnectApp; platform: ConnectPlatform; expired: boolean; allowed: boolean | null; decided_by: string | null; claimed_at: Date | null; also: AlsoApp[] }>(
        `SELECT id, app, platform, expires_at < now() AS expired, allowed, decided_by, claimed_at, also
           FROM connect_codes WHERE device_hash = $1 FOR UPDATE`,
        [deviceHash(code)],
      );
      const row = rows[0];
      if (!row) return { status: "expired" as const };
      if (row.claimed_at) return { status: "claimed" as const };
      if (row.allowed === false) return { status: "denied" as const };
      if (row.expired) return { status: "expired" as const };
      if (row.allowed !== true || !row.decided_by) return { status: "pending" as const };

      const created = await createApiKey(q, row.decided_by, { name: keyName(row.app, row.platform), env: deps.keyEnv, pepper });
      await q.query("UPDATE connect_codes SET claimed_at = now(), api_key_id = $2 WHERE id = $1", [row.id, created.id]);
      await q.query("INSERT INTO audit_log (actor_user_id, action, target_user_id, details) VALUES ($1, 'key.created', $1, $2)", [
        row.decided_by,
        JSON.stringify({ key_id: created.id, prefix: created.prefix, via: "connect", app: row.app, platform: row.platform, also: row.also }),
      ]);
      return { status: "approved" as const, key: created.key, name: created.name, also: row.also };
    });
    return json(200, result.status === "approved" ? { ...result, endpoint: deps.siteUrl } : result);
  }

  async function findPending(code: unknown) {
    if (typeof code !== "string" || !USER_CODE.test(code)) return null;
    const { rows } = await db.query<{ id: string; app: ConnectApp; platform: ConnectPlatform; ip_hash: Buffer | null; created_at: Date; expires_at: Date; offered: AlsoApp[] }>(
      "SELECT id, app, platform, ip_hash, created_at, expires_at, offered FROM connect_codes WHERE user_code = $1 AND expires_at > now() AND decided_at IS NULL",
      [code],
    );
    return rows[0] ?? null;
  }

  /** For the approval page: what is asking to connect. */
  async function info(req: Request, meta: ConnectMeta = {}): Promise<Response> {
    if (req.method !== "GET") return apiError(405, "method_not_allowed", "Not available.");
    const session = await readSession(db, req);
    if (!session) return apiError(401, "signed_out", "You've been signed out. Please sign in again.");
    const row = await findPending(new URL(req.url).searchParams.get("code"));
    if (!row) return apiError(404, "expired", EXPIRED);
    const here = meta.ip ? hashIp(meta.ip, pepper) : null;
    return json(200, {
      app: row.app,
      app_label: CONNECT_APPS[row.app],
      platform_label: CONNECT_PLATFORMS[row.platform],
      key_name: keyName(row.app, row.platform),
      expires_at: row.expires_at.toISOString(),
      also_offered: row.offered.map((id) => ({ id, label: ALSO_APPS[id] })),
      // Only a hint: a phone hotspot or a VPN can differ too. The page warns rather than refuses.
      different_network: Boolean(row.ip_hash && here && !row.ip_hash.equals(here)),
    });
  }

  /** Step 2: the customer's answer, from our own page. */
  async function decide(req: Request): Promise<Response> {
    const s = await requirePost(db, req, deps.siteUrl);
    if (s instanceof Response) return s;
    const body = await readJson(req, 1_024);
    if (!body || typeof body.allow !== "boolean") return apiError(400, "invalid_request", BAD_REQUEST);
    const row = await findPending(body.code);
    if (!row) return apiError(404, "expired", EXPIRED);
    const also = alsoList(body.also);
    if (!also || also.some((a) => !row.offered.includes(a))) return apiError(400, "invalid_request", BAD_REQUEST);

    if (body.allow) {
      const { rows } = await db.query<{ n: string }>("SELECT count(*) AS n FROM api_keys WHERE user_id = $1 AND revoked_at IS NULL", [s.userId]);
      if (Number(rows[0]!.n) >= MAX_ACTIVE_KEYS) {
        return apiError(409, "too_many_keys", `You already have ${MAX_ACTIVE_KEYS} connected apps and keys. Switch one off on the Access keys page, then try again.`);
      }
    }
    const { rowCount } = await db.query(
      "UPDATE connect_codes SET decided_by = $2, decided_at = now(), allowed = $3, also = $4 WHERE id = $1 AND decided_at IS NULL AND expires_at > now()",
      [row.id, s.userId, body.allow, body.allow ? also : []],
    );
    if (!rowCount) return apiError(404, "expired", EXPIRED);
    await db.query("INSERT INTO audit_log (actor_user_id, action, target_user_id, details) VALUES ($1, $2, $1, $3)", [
      s.userId,
      body.allow ? "connect.allowed" : "connect.denied",
      JSON.stringify({ app: row.app, platform: row.platform, ...(body.allow && also.length ? { also } : {}) }),
    ]);
    return json(200, { allowed: body.allow, app_label: CONNECT_APPS[row.app], also: body.allow ? also : [] });
  }

  return { start, poll, info, decide };
}
