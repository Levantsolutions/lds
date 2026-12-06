/**
 * Sign-in for chat apps (Phase 5): Claude.ai, Claude Code and other MCP
 * clients connect to Less Usage's remote connector with OAuth 2.1, as the MCP
 * authorization spec describes, without the customer copying a key.
 *
 *   GET  /.well-known/oauth-protected-resource[/mcp]  what the connector is and who signs in for it
 *   GET  /.well-known/oauth-authorization-server      this sign-in server's addresses
 *   POST /oauth/register     the app registers itself (dynamic client registration, public clients only)
 *   GET  /oauth/authorize    the app sends the customer here; we keep the request and open our Allow page
 *   GET  /api/oauth/info     the Allow page reads what is asking (signed in)
 *   POST /api/oauth/decide   Allow or Don't allow (signed in, from our page)
 *   POST /oauth/token        the app swaps the one-time code (with its PKCE verifier) for an access key
 *
 * The access token is an ordinary Less Usage access key: it appears on the
 * Connected apps page, can be switched off there, and is metered like any
 * other. Signing the same app in again replaces its key. Only the owner's
 * switch (Features page) lets any of this answer.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { apiError, requirePost } from "./api";
import type { Db } from "./db";
import { json, readBodyLimited, redirect } from "./http";
import { MAX_ACTIVE_KEYS, createApiKey, type KeyEnv } from "./keys";
import { readSession } from "./sessions";

export interface OAuthDeps {
  db: Db;
  siteUrl: string;
  pepper: Buffer;
  keyEnv: KeyEnv;
  /** The owner's switch for the GitHub connector. */
  enabled: () => Promise<boolean>;
}

export const MCP_PATH = "/mcp";
export const OAUTH_SCOPE = "lessusage";
const REQUEST_TTL_SECONDS = 600;
const CODE_TTL_SECONDS = 300;
const MAX_URIS = 5;
const MAX_URI_CHARS = 500;
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
const VERIFIER = /^[A-Za-z0-9\-._~]{43,128}$/;
const CLIENT_ID = /^luc_[A-Za-z0-9_-]{22}$/;
const GRANT_ID = /^[A-Za-z0-9_-]{22}$/;
const CODE = /^lu_ac_[A-Za-z0-9_-]{43}$/;

const OFF = "The Less Usage connector is switched off right now. Please try again later.";

const isLoopback = (u: URL) => u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "[::1]");

/** A redirect address an app may register: https anywhere, or http on this computer (desktop apps, RFC 8252). */
export function acceptableRedirect(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > MAX_URI_CHARS) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.hash || u.username || u.password) return null;
  if (u.protocol !== "https:" && !isLoopback(u)) return null;
  return u.toString();
}

/** The registered address the app asked for. On this computer any port matches (RFC 8252 §7.3). */
export function matchRedirect(registered: string[], asked: string): string | null {
  let a: URL;
  try {
    a = new URL(asked);
  } catch {
    return null;
  }
  if (a.hash || a.username || a.password) return null;
  for (const r of registered) {
    if (r === a.toString()) return asked;
    const ru = new URL(r);
    if (isLoopback(ru) && isLoopback(a) && ru.hostname === a.hostname && ru.pathname === a.pathname && ru.search === a.search) return asked;
  }
  return null;
}

/** A short, plain name for an app, from what it told us about itself. */
function cleanName(raw: unknown): string {
  const s = typeof raw === "string" ? raw.replace(/[\p{C}<>]/gu, "").replace(/\s+/g, " ").trim().slice(0, 40) : "";
  return s || "A chat app";
}

/** What the Allow page says about where the customer goes back to. */
function placeOf(uri: string): string {
  const u = new URL(uri);
  return isLoopback(u) ? "an app on this computer" : u.host;
}

const id22 = () => randomBytes(16).toString("base64url");

function oauthError(status: number, error: string, description: string): Response {
  return json(status, { error, error_description: description }, { pragma: "no-cache" });
}

function errorPage(title: string, text: string, status = 400): Response {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · Less Usage</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:560px;margin:12vh auto;padding:0 16px;color:#1b2333;background:#fff}h1{font-size:22px}a{color:#2453d6}@media(prefers-color-scheme:dark){body{background:#111722;color:#e8ecf3}a{color:#8fb0ff}}</style></head>
<body><h1>${esc(title)}</h1><p>${esc(text)}</p><p><a href="/">Less Usage home</a></p></body></html>`;
  return new Response(html, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "strict-transport-security": "max-age=63072000; includeSubDomains; preload",
      "referrer-policy": "no-referrer",
      "x-frame-options": "DENY",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    },
  });
}

function withParams(uri: string, params: Record<string, string | null | undefined>): string {
  const u = new URL(uri);
  for (const [k, v] of Object.entries(params)) if (v) u.searchParams.set(k, v);
  return u.toString();
}

async function readParams(req: Request, max = 8_192): Promise<Record<string, string> | null> {
  let text: string;
  try {
    text = await readBodyLimited(req, max);
  } catch {
    return null;
  }
  const type = req.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    try {
      const o = JSON.parse(text) as unknown;
      if (!o || typeof o !== "object" || Array.isArray(o)) return null;
      return Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v === "string")) as Record<string, string>;
    } catch {
      return null;
    }
  }
  return Object.fromEntries(new URLSearchParams(text));
}

export function createOAuthRoutes(deps: OAuthDeps) {
  const { db, siteUrl } = deps;
  const resource = `${siteUrl}${MCP_PATH}`;
  const hashCode = (code: string) => createHmac("sha256", deps.pepper).update(`oauth-code:${code}`).digest();

  async function sweep(): Promise<void> {
    // Unfinished sign-ins, and apps that registered but never signed anyone in.
    await db.query("DELETE FROM oauth_grants WHERE created_at < now() - interval '1 day'");
    await db.query("DELETE FROM oauth_clients WHERE last_used_at IS NULL AND created_at < now() - interval '1 day'");
  }

  async function protectedResource(req: Request): Promise<Response> {
    if (req.method !== "GET") return oauthError(405, "invalid_request", "Use GET.");
    if (!(await deps.enabled())) return oauthError(404, "not_found", OFF);
    return json(200, {
      resource,
      authorization_servers: [siteUrl],
      bearer_methods_supported: ["header"],
      scopes_supported: [OAUTH_SCOPE],
      resource_name: "Less Usage",
      resource_documentation: `${siteUrl}/app/github.html`,
    });
  }

  async function serverMetadata(req: Request): Promise<Response> {
    if (req.method !== "GET") return oauthError(405, "invalid_request", "Use GET.");
    if (!(await deps.enabled())) return oauthError(404, "not_found", OFF);
    return json(200, {
      issuer: siteUrl,
      authorization_endpoint: `${siteUrl}/oauth/authorize`,
      token_endpoint: `${siteUrl}/oauth/token`,
      registration_endpoint: `${siteUrl}/oauth/register`,
      response_types_supported: ["code"],
      response_modes_supported: ["query"],
      grant_types_supported: ["authorization_code"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      scopes_supported: [OAUTH_SCOPE],
      authorization_response_iss_parameter_supported: true,
      service_documentation: `${siteUrl}/app/github.html`,
    });
  }

  /** Dynamic client registration (RFC 7591), public clients only. */
  async function register(req: Request): Promise<Response> {
    if (req.method !== "POST") return oauthError(405, "invalid_request", "Use POST.");
    if (!(await deps.enabled())) return oauthError(404, "not_found", OFF);
    const raw = await readBodyLimited(req, 8_192).catch(() => null);
    let body: Record<string, unknown> | null = null;
    try {
      const o = raw ? (JSON.parse(raw) as unknown) : null;
      if (o && typeof o === "object" && !Array.isArray(o)) body = o as Record<string, unknown>;
    } catch {
      body = null;
    }
    if (!body) return oauthError(400, "invalid_client_metadata", "Send the app's details as a JSON object.");
    const uris = body.redirect_uris;
    if (!Array.isArray(uris) || uris.length < 1 || uris.length > MAX_URIS) {
      return oauthError(400, "invalid_redirect_uri", `Give between 1 and ${MAX_URIS} redirect addresses.`);
    }
    const clean = uris.map(acceptableRedirect);
    if (clean.some((u) => !u)) return oauthError(400, "invalid_redirect_uri", "Redirect addresses must be https, or http on localhost.");
    const method = body.token_endpoint_auth_method;
    if (method !== undefined && method !== "none") return oauthError(400, "invalid_client_metadata", 'Only public apps are supported: token_endpoint_auth_method must be "none".');
    const grants = body.grant_types;
    if (grants !== undefined && (!Array.isArray(grants) || !grants.includes("authorization_code"))) {
      return oauthError(400, "invalid_client_metadata", 'grant_types must include "authorization_code".');
    }
    await sweep();
    const id = `luc_${id22()}`;
    const name = cleanName(body.client_name);
    const { rows } = await db.query<{ created_at: Date }>("INSERT INTO oauth_clients (id, name, redirect_uris) VALUES ($1, $2, $3) RETURNING created_at", [
      id,
      name,
      [...new Set(clean as string[])],
    ]);
    return json(
      201,
      {
        client_id: id,
        client_id_issued_at: Math.floor(rows[0]!.created_at.getTime() / 1000),
        client_name: name,
        redirect_uris: [...new Set(clean as string[])],
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code"],
        response_types: ["code"],
        scope: OAUTH_SCOPE,
      },
      { pragma: "no-cache" },
    );
  }

  /** The app sends the customer here. Problems with the app itself are shown, never sent back to an address we can't trust. */
  async function authorize(req: Request): Promise<Response> {
    if (req.method !== "GET") return errorPage("Something went wrong", "Please go back to the app and try connecting again.", 405);
    if (!(await deps.enabled())) return errorPage("The connector is switched off", OFF, 404);
    const q = new URL(req.url).searchParams;
    const clientId = q.get("client_id") ?? "";
    const client = CLIENT_ID.test(clientId)
      ? (await db.query<{ id: string; redirect_uris: string[] }>("SELECT id, redirect_uris FROM oauth_clients WHERE id = $1", [clientId])).rows[0]
      : undefined;
    if (!client) return errorPage("This app isn't known", "Please go back to the app and add Less Usage again. If it keeps happening, remove the connector there and add it again.");
    const redirectUri = matchRedirect(client.redirect_uris, q.get("redirect_uri") ?? "");
    if (!redirectUri) return errorPage("Something went wrong", "The app asked to be sent back to an address it didn't register. Please go back to the app and try again.");
    const state = q.get("state");
    const back = (error: string, description: string) => redirect(withParams(redirectUri, { error, error_description: description, state, iss: siteUrl }));
    if (state !== null && state.length > 500) return back("invalid_request", "state is too long");
    if (q.get("response_type") !== "code") return back("unsupported_response_type", "Only response_type=code is supported.");
    const challenge = q.get("code_challenge") ?? "";
    if (!CHALLENGE.test(challenge) || q.get("code_challenge_method") !== "S256") return back("invalid_request", "PKCE with S256 is required.");
    const target = q.get("resource");
    if (target !== null && target.replace(/\/$/, "") !== resource) return back("invalid_target", `The resource must be ${resource}.`);
    await sweep();
    const id = id22();
    await db.query(
      `INSERT INTO oauth_grants (id, client_id, redirect_uri, state, code_challenge, expires_at)
       VALUES ($1, $2, $3, $4, $5, now() + make_interval(secs => $6))`,
      [id, client.id, redirectUri, state, challenge, REQUEST_TTL_SECONDS],
    );
    return redirect(`/app/authorize.html?r=${id}`);
  }

  async function pending(id: unknown) {
    if (typeof id !== "string" || !GRANT_ID.test(id)) return null;
    const { rows } = await db.query<{ id: string; client_id: string; name: string; redirect_uri: string; state: string | null; expires_at: Date }>(
      `SELECT g.id, g.client_id, c.name, g.redirect_uri, g.state, g.expires_at
         FROM oauth_grants g JOIN oauth_clients c ON c.id = g.client_id
        WHERE g.id = $1 AND g.decided_at IS NULL AND g.expires_at > now()`,
      [id],
    );
    return rows[0] ?? null;
  }

  const EXPIRED = "This request has expired or was already answered. Go back to the app and connect again.";

  /** What the Allow page shows. */
  async function info(req: Request): Promise<Response> {
    if (req.method !== "GET") return apiError(405, "method_not_allowed", "Not available.");
    const s = await readSession(db, req);
    if (!s) return apiError(401, "signed_out", "Please sign in again.");
    if (!(await deps.enabled())) return apiError(404, "switched_off", OFF);
    const row = await pending(new URL(req.url).searchParams.get("r"));
    if (!row) return apiError(404, "expired", EXPIRED);
    const { rows } = await db.query<{ n: string }>("SELECT count(*) AS n FROM github_installations WHERE user_id = $1", [s.userId]);
    return json(200, {
      app_name: row.name,
      goes_back_to: placeOf(row.redirect_uri),
      expires_at: row.expires_at.toISOString(),
      key_name: keyName(row.name),
      github_accounts: Number(rows[0]!.n),
    });
  }

  const keyName = (name: string) => `${name} (connector)`.slice(0, 60);

  async function decide(req: Request): Promise<Response> {
    const s = await requirePost(db, req, siteUrl);
    if (s instanceof Response) return s;
    if (!(await deps.enabled())) return apiError(404, "switched_off", OFF);
    let body: { r?: unknown; allow?: unknown };
    try {
      body = JSON.parse(await readBodyLimited(req, 1_024)) as typeof body;
    } catch {
      return apiError(400, "invalid_request", "Something was wrong with that request. Please go back to the app and try again.");
    }
    if (typeof body.allow !== "boolean") return apiError(400, "invalid_request", "Choose Allow or Don't allow.");
    const row = await pending(body.r);
    if (!row) return apiError(404, "expired", EXPIRED);
    let code: string | null = null;
    if (body.allow) {
      // The key this app already has (if any) is replaced, so it doesn't count.
      const { rows } = await db.query<{ n: string }>(
        "SELECT count(*) AS n FROM api_keys WHERE user_id = $1 AND revoked_at IS NULL AND oauth_client_id IS DISTINCT FROM $2",
        [s.userId, row.client_id],
      );
      if (Number(rows[0]!.n) >= MAX_ACTIVE_KEYS) {
        return apiError(409, "too_many_keys", `You already have ${MAX_ACTIVE_KEYS} connected apps and keys. Switch one off on the Connected apps page, then try again.`);
      }
      code = `lu_ac_${randomBytes(32).toString("base64url")}`;
    }
    const { rowCount } = await db.query(
      `UPDATE oauth_grants SET user_id = $2, allowed = $3, decided_at = now(), code_hash = $4,
              code_expires_at = CASE WHEN $3 THEN now() + make_interval(secs => $5) END
        WHERE id = $1 AND decided_at IS NULL AND expires_at > now()`,
      [row.id, s.userId, body.allow, code ? hashCode(code) : null, CODE_TTL_SECONDS],
    );
    if (!rowCount) return apiError(404, "expired", EXPIRED);
    await db.query("INSERT INTO audit_log (actor_user_id, action, target_user_id, details) VALUES ($1, $2, $1, $3)", [
      s.userId,
      body.allow ? "connector.allowed" : "connector.denied",
      JSON.stringify({ app: row.name, goes_back_to: placeOf(row.redirect_uri) }),
    ]);
    const to = body.allow
      ? withParams(row.redirect_uri, { code, state: row.state, iss: siteUrl })
      : withParams(row.redirect_uri, { error: "access_denied", error_description: "The customer didn't allow it.", state: row.state, iss: siteUrl });
    return json(200, { allowed: body.allow, app_name: row.name, redirect: to });
  }

  /** The app swaps its one-time code for an access key (a Less Usage key, shown on Connected apps). */
  async function token(req: Request): Promise<Response> {
    if (req.method !== "POST") return oauthError(405, "invalid_request", "Use POST.");
    const p = await readParams(req);
    if (!p) return oauthError(400, "invalid_request", "Send the request as a form (application/x-www-form-urlencoded).");
    if (p.grant_type === "refresh_token") return oauthError(400, "invalid_grant", "This connector doesn't use refresh tokens. Please connect again.");
    if (p.grant_type !== "authorization_code") return oauthError(400, "unsupported_grant_type", "Only authorization_code is supported.");
    if (!(await deps.enabled())) return oauthError(400, "invalid_grant", OFF);
    const code = p.code ?? "";
    const verifier = p.code_verifier ?? "";
    if (!CODE.test(code) || !VERIFIER.test(verifier)) return oauthError(400, "invalid_grant", "The code or verifier isn't valid.");
    const client = await db.tx(async (q) => {
      // Used once: the first request takes it, whatever happens next.
      const { rows } = await q.query<{ client_id: string; redirect_uri: string; code_challenge: string; user_id: string }>(
        `UPDATE oauth_grants SET used_at = now()
          WHERE code_hash = $1 AND allowed AND used_at IS NULL AND code_expires_at > now()
          RETURNING client_id, redirect_uri, code_challenge, user_id`,
        [hashCode(code)],
      );
      const g = rows[0];
      if (!g) return { error: oauthError(400, "invalid_grant", "The code has expired or was already used. Please connect again.") };
      if (p.client_id && p.client_id !== g.client_id) return { error: oauthError(400, "invalid_grant", "The code was given to a different app.") };
      if (p.redirect_uri && p.redirect_uri !== g.redirect_uri) return { error: oauthError(400, "invalid_grant", "The redirect address doesn't match.") };
      const want = Buffer.from(g.code_challenge);
      const got = Buffer.from(createHash("sha256").update(verifier).digest("base64url"));
      if (want.length !== got.length || !timingSafeEqual(want, got)) return { error: oauthError(400, "invalid_grant", "The PKCE verifier doesn't match.") };
      const { rows: n } = await q.query<{ n: string }>(
        "SELECT count(*) AS n FROM api_keys WHERE user_id = $1 AND revoked_at IS NULL AND oauth_client_id IS DISTINCT FROM $2",
        [g.user_id, g.client_id],
      );
      if (Number(n[0]!.n) >= MAX_ACTIVE_KEYS) {
        return { error: oauthError(400, "invalid_grant", `This account already has ${MAX_ACTIVE_KEYS} connected apps. Switch one off on the Connected apps page, then connect again.`) };
      }
      const { rows: c } = await q.query<{ name: string }>("UPDATE oauth_clients SET last_used_at = now() WHERE id = $1 RETURNING name", [g.client_id]);
      // Signing the same app in again replaces its old key.
      await q.query("UPDATE api_keys SET revoked_at = now() WHERE user_id = $1 AND oauth_client_id = $2 AND revoked_at IS NULL", [g.user_id, g.client_id]);
      const key = await createApiKey(q, g.user_id, { name: keyName(c[0]?.name ?? "A chat app"), env: deps.keyEnv, pepper: deps.pepper });
      await q.query("UPDATE api_keys SET oauth_client_id = $2 WHERE id = $1", [key.id, g.client_id]);
      await q.query("INSERT INTO audit_log (actor_user_id, action, target_user_id, details) VALUES ($1, 'connector.key_issued', $1, $2)", [
        g.user_id,
        JSON.stringify({ app: c[0]?.name ?? null, key_prefix: key.prefix }),
      ]);
      return { key: key.key };
    });
    if ("error" in client) return client.error!;
    return json(200, { access_token: client.key, token_type: "Bearer", scope: OAUTH_SCOPE }, { pragma: "no-cache" });
  }

  return { protectedResource, serverMetadata, register, authorize, info, decide, token };
}
