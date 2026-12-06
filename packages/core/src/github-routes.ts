/**
 * The customer's side of the GitHub connector, in the console:
 *
 *   GET  /api/github/status      what's connected (signed in)
 *   GET  /api/github/connect     sends the customer to GitHub to sign in (a page link, signed in)
 *   GET  /api/github/callback    GitHub sends them back here
 *   POST /api/github/disconnect  forget the shared GitHub accounts (signed in, from our page)
 *
 * Which installations of our GitHub App a customer may use comes only from
 * GitHub itself (GET /user/installations with the customer's own sign-in),
 * never from an id in a link, so nobody can claim someone else's
 * repositories. Their GitHub sign-in token is revoked straight after that one
 * call; nothing from GitHub but the account names and installation ids is kept.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { apiError, requirePost } from "./api";
import { clearCookie, hostCookie, readCookie } from "./cookies";
import type { Db, Queryable } from "./db";
import { GitHubError, type GitHubApp, type Installation } from "./github";
import { json, redirect } from "./http";
import { readSession } from "./sessions";

export interface GitHubRouteDeps {
  db: Db;
  siteUrl: string;
  /** Null until the owner has put the GitHub App's settings in the environment. */
  github: GitHubApp | null;
  enabled: () => Promise<boolean>;
}

const STATE_COOKIE = "__Host-lu_gh";
const PAGE = "/app/github.html";

export async function githubInstallations(db: Queryable, userId: string): Promise<Installation[]> {
  const { rows } = await db.query<{ installation_id: string; account_login: string }>(
    "SELECT installation_id, account_login FROM github_installations WHERE user_id = $1 ORDER BY account_login",
    [userId],
  );
  return rows.map((r) => ({ id: Number(r.installation_id), login: r.account_login }));
}

export function createGitHubRoutes(deps: GitHubRouteDeps) {
  const { db, siteUrl } = deps;
  const callbackUrl = `${siteUrl}/api/github/callback`;

  async function status(req: Request): Promise<Response> {
    if (req.method !== "GET") return apiError(405, "method_not_allowed", "Not available.");
    const s = await readSession(db, req);
    if (!s) return apiError(401, "signed_out", "Please sign in again.");
    if (!(await deps.enabled())) return json(200, { enabled: false });
    return json(200, {
      enabled: true,
      ready: Boolean(deps.github),
      accounts: (await githubInstallations(db, s.userId)).map((i) => ({ login: i.login })),
      connector_url: `${siteUrl}/mcp`,
      manage_url: "https://github.com/settings/installations",
    });
  }

  async function connect(req: Request): Promise<Response> {
    if (!(await deps.enabled())) return redirect(`${PAGE}?github=off`);
    if (!deps.github) return redirect(`${PAGE}?github=not_ready`);
    const s = await readSession(db, req);
    if (!s) return redirect(`/?auth=signin_required&return_to=${encodeURIComponent(PAGE)}`);
    const state = randomBytes(24).toString("base64url");
    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    return redirect(deps.github.authorizeUrl({ state, codeChallenge: challenge, redirectUri: callbackUrl }), 302, [hostCookie(STATE_COOKIE, `${state}.${verifier}`, 600)]);
  }

  async function callback(req: Request): Promise<Response> {
    const clear = clearCookie(STATE_COOKIE);
    if (!(await deps.enabled())) return redirect(`${PAGE}?github=off`, 302, [clear]);
    if (!deps.github) return redirect(`${PAGE}?github=not_ready`, 302, [clear]);
    const s = await readSession(db, req);
    if (!s) return redirect(`/?auth=signin_required&return_to=${encodeURIComponent(PAGE)}`, 302, [clear]);
    const q = new URL(req.url).searchParams;
    if (q.get("error")) return redirect(`${PAGE}?github=cancelled`, 302, [clear]);
    const [state, verifier] = (readCookie(req, STATE_COOKIE) ?? "").split(".");
    const given = q.get("state") ?? "";
    const code = q.get("code") ?? "";
    const sameState = Boolean(state && given.length === state.length && timingSafeEqual(Buffer.from(given), Buffer.from(state)));
    // Arriving without our state (for example straight after installing the app): start the sign-in again.
    if (!sameState || !verifier || !code || code.length > 200) return redirect("/api/github/connect", 302, [clear]);

    let found: Installation[];
    try {
      const token = await deps.github.exchangeCode({ code, codeVerifier: verifier, redirectUri: callbackUrl });
      try {
        found = await deps.github.userInstallations(token);
      } finally {
        await deps.github.dropUserToken(token);
      }
    } catch (err) {
      const why = err instanceof GitHubError && err.kind === "rate_limited" ? "busy" : "failed";
      return redirect(`${PAGE}?github=${why}`, 302, [clear]);
    }
    if (found.length === 0) {
      // Not installed anywhere yet: GitHub asks which repositories to share, then sends them back to /api/github/connect.
      return redirect(deps.github.installUrl(), 302, [clear]);
    }
    await db.tx(async (t) => {
      await t.query("DELETE FROM github_installations WHERE user_id = $1 AND NOT (installation_id = ANY($2::bigint[]))", [s.userId, found.map((i) => i.id)]);
      for (const i of found) {
        await t.query(
          `INSERT INTO github_installations (user_id, installation_id, account_login) VALUES ($1, $2, $3)
           ON CONFLICT (user_id, installation_id) DO UPDATE SET account_login = EXCLUDED.account_login`,
          [s.userId, i.id, i.login.slice(0, 100)],
        );
      }
      await t.query("INSERT INTO audit_log (actor_user_id, action, target_user_id, details) VALUES ($1, 'github.connected', $1, $2)", [
        s.userId,
        JSON.stringify({ accounts: found.length }),
      ]);
    });
    return redirect(`${PAGE}?github=connected`, 302, [clear]);
  }

  async function disconnect(req: Request): Promise<Response> {
    const s = await requirePost(db, req, siteUrl);
    if (s instanceof Response) return s;
    const { rowCount } = await db.query("DELETE FROM github_installations WHERE user_id = $1", [s.userId]);
    await db.query("INSERT INTO audit_log (actor_user_id, action, target_user_id, details) VALUES ($1, 'github.disconnected', $1, $2)", [
      s.userId,
      JSON.stringify({ accounts: rowCount ?? 0 }),
    ]);
    return json(200, { ok: true });
  }

  return { status, connect, callback, disconnect };
}
