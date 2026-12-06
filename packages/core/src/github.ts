/**
 * Less Usage's GitHub App, as the server uses it (Phase 5, the GitHub connector).
 *
 *  - A customer signs in with GitHub once, so we learn which installations of
 *    our app they can use (GET /user/installations with their user token).
 *    Their user token is used for that one call and then dropped.
 *  - Each read makes an installation token limited to one repository and
 *    read-only contents, used for that request only and never stored.
 *
 * The app's settings come from the environment and never leave the server.
 * Nothing read from GitHub is logged or stored.
 */
import { createPrivateKey, createSign, type KeyObject } from "node:crypto";

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface GitHubAppConfig {
  clientId: string;
  clientSecret: string;
  privateKey: KeyObject;
  /** The app's address name: github.com/apps/<slug>. */
  slug: string;
  apiUrl?: string;
  webUrl?: string;
}

const API_VERSION = "2026-03-10";
const USER_AGENT = "LessUsage";
const ENV_NAMES = ["GITHUB_APP_CLIENT_ID", "GITHUB_APP_CLIENT_SECRET", "GITHUB_APP_PRIVATE_KEY", "GITHUB_APP_SLUG"] as const;

/** Reads the PEM as pasted, with "\n" escapes, or base64 of the PEM. */
function readPem(raw: string): KeyObject {
  let pem = raw.trim();
  if (!pem.includes("-----BEGIN")) pem = Buffer.from(pem, "base64").toString("utf8").trim();
  pem = pem.replace(/\\n/g, "\n");
  return createPrivateKey(pem);
}

/**
 * The app's settings, or null with the names of what's missing or unreadable
 * (names only: a value is never echoed anywhere).
 */
export function loadGitHubAppConfig(env: Record<string, string | undefined> = process.env): { config: GitHubAppConfig | null; missing: string[] } {
  const missing: string[] = ENV_NAMES.filter((n) => !env[n]?.trim());
  let privateKey: KeyObject | null = null;
  if (env.GITHUB_APP_PRIVATE_KEY?.trim()) {
    try {
      privateKey = readPem(env.GITHUB_APP_PRIVATE_KEY);
      if (privateKey.asymmetricKeyType !== "rsa") throw new Error("not rsa");
    } catch {
      missing.push("GITHUB_APP_PRIVATE_KEY (not a readable private key)");
      privateKey = null;
    }
  }
  const slug = env.GITHUB_APP_SLUG?.trim() ?? "";
  if (slug && !/^[a-z0-9][a-z0-9-]{0,98}$/.test(slug)) missing.push("GITHUB_APP_SLUG (letters, numbers and dashes only)");
  if (missing.length || !privateKey) return { config: null, missing };
  // Local development only (scripts/dev-stack.mjs): a stand-in GitHub, honoured only when the site itself is on localhost.
  const dev = env.LESSUSAGE_DEV_GITHUB_URL && /^http:\/\/localhost:\d+$/.test(env.LESSUSAGE_SITE_URL ?? "") ? env.LESSUSAGE_DEV_GITHUB_URL : undefined;
  return {
    config: { clientId: env.GITHUB_APP_CLIENT_ID!.trim(), clientSecret: env.GITHUB_APP_CLIENT_SECRET!.trim(), privateKey, slug, ...(dev ? { apiUrl: dev, webUrl: dev } : {}) },
    missing: [],
  };
}

export class GitHubError extends Error {
  constructor(
    readonly kind: "not_found" | "denied" | "rate_limited" | "unavailable" | "too_large",
    message: string,
  ) {
    super(message);
  }
}

export interface Installation {
  id: number;
  login: string;
}

export interface Repo {
  fullName: string;
  private: boolean;
  defaultBranch: string;
}

export interface TreeEntry {
  path: string;
  type: "file" | "folder";
  size: number;
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64url");

export function createGitHubApp(cfg: GitHubAppConfig, fetchFn: FetchLike = fetch) {
  const api = (cfg.apiUrl ?? "https://api.github.com").replace(/\/$/, "");
  const web = (cfg.webUrl ?? "https://github.com").replace(/\/$/, "");

  /** The app's own short-lived credential (RS256 JWT, 9 minutes; issued a minute early for clock drift). */
  function appJwt(nowSeconds = Math.floor(Date.now() / 1000)): string {
    const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
    const body = b64url(JSON.stringify({ iat: nowSeconds - 60, exp: nowSeconds + 540, iss: cfg.clientId }));
    const sig = createSign("RSA-SHA256").update(`${head}.${body}`).sign(cfg.privateKey);
    return `${head}.${body}.${b64url(sig)}`;
  }

  async function call(path: string, auth: string, init: RequestInit = {}, accept = "application/vnd.github+json"): Promise<Response> {
    let res: Response;
    try {
      res = await fetchFn(`${api}${path}`, {
        ...init,
        headers: {
          accept,
          authorization: auth,
          "user-agent": USER_AGENT,
          "x-github-api-version": API_VERSION,
          ...(init.body ? { "content-type": "application/json" } : {}),
        },
        signal: init.signal ?? AbortSignal.timeout(8_000),
      });
    } catch {
      throw new GitHubError("unavailable", "GitHub didn't answer in time. Please try again in a minute.");
    }
    if (res.ok) return res;
    if (res.status === 404 || res.status === 422) throw new GitHubError("not_found", "not found");
    if (res.status === 401 || res.status === 403) {
      if (res.headers.get("x-ratelimit-remaining") === "0") throw new GitHubError("rate_limited", "GitHub asked us to slow down. Please try again in a few minutes.");
      throw new GitHubError("denied", "GitHub refused access.");
    }
    if (res.status === 429) throw new GitHubError("rate_limited", "GitHub asked us to slow down. Please try again in a few minutes.");
    throw new GitHubError("unavailable", "GitHub had a problem answering. Please try again in a minute.");
  }

  /** Where the customer signs in with GitHub (OAuth with PKCE and a state bound to their session). */
  function authorizeUrl(opts: { state: string; codeChallenge: string; redirectUri: string }): string {
    const u = new URL(`${web}/login/oauth/authorize`);
    u.searchParams.set("client_id", cfg.clientId);
    u.searchParams.set("redirect_uri", opts.redirectUri);
    u.searchParams.set("state", opts.state);
    u.searchParams.set("code_challenge", opts.codeChallenge);
    u.searchParams.set("code_challenge_method", "S256");
    u.searchParams.set("allow_signup", "true");
    return u.toString();
  }

  /** Where the customer installs the app on their account and picks repositories. */
  function installUrl(): string {
    return `${web}/apps/${cfg.slug}/installations/new`;
  }

  /** Swaps the sign-in code for a user token (used once, never stored). */
  async function exchangeCode(opts: { code: string; codeVerifier: string; redirectUri: string }): Promise<string> {
    let res: Response;
    try {
      res = await fetchFn(`${web}/login/oauth/access_token`, {
        method: "POST",
        headers: { accept: "application/json", "content-type": "application/json", "user-agent": USER_AGENT },
        body: JSON.stringify({
          client_id: cfg.clientId,
          client_secret: cfg.clientSecret,
          code: opts.code,
          redirect_uri: opts.redirectUri,
          code_verifier: opts.codeVerifier,
        }),
        signal: AbortSignal.timeout(8_000),
      });
    } catch {
      throw new GitHubError("unavailable", "GitHub didn't answer in time. Please try again.");
    }
    const body = (await res.json().catch(() => null)) as { access_token?: unknown } | null;
    if (!res.ok || typeof body?.access_token !== "string" || !body.access_token) throw new GitHubError("denied", "GitHub didn't accept the sign-in. Please try again.");
    return body.access_token;
  }

  /** Our app's installations this GitHub user can use (their own account and organizations that installed it). */
  async function userInstallations(userToken: string): Promise<Installation[]> {
    const out: Installation[] = [];
    for (let page = 1; page <= 5; page++) {
      const res = await call(`/user/installations?per_page=100&page=${page}`, `Bearer ${userToken}`);
      const body = (await res.json()) as { installations?: Array<{ id?: unknown; app_slug?: unknown; account?: { login?: unknown } }> };
      const list = body.installations ?? [];
      for (const i of list) {
        if (typeof i.id === "number" && typeof i.account?.login === "string" && (i.app_slug === undefined || i.app_slug === cfg.slug)) {
          out.push({ id: i.id, login: i.account.login });
        }
      }
      if (list.length < 100) break;
    }
    return out;
  }

  /** Revokes the customer's user token as soon as we've read their installations. */
  async function dropUserToken(userToken: string): Promise<void> {
    try {
      await fetchFn(`${api}/applications/${encodeURIComponent(cfg.clientId)}/token`, {
        method: "DELETE",
        headers: {
          accept: "application/vnd.github+json",
          authorization: `Basic ${Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`).toString("base64")}`,
          "user-agent": USER_AGENT,
          "x-github-api-version": API_VERSION,
          "content-type": "application/json",
        },
        body: JSON.stringify({ access_token: userToken }),
        signal: AbortSignal.timeout(5_000),
      });
    } catch {
      // It expires on its own (8 hours); nothing kept it.
    }
  }

  /**
   * A one-hour token for one installation, limited to read-only contents (and,
   * when `repo` is given, to that one repository). Throws not_found when the
   * repository isn't one the customer shared.
   */
  async function installationToken(installationId: number, repo?: string): Promise<string> {
    const res = await call(`/app/installations/${installationId}/access_tokens`, `Bearer ${appJwt()}`, {
      method: "POST",
      body: JSON.stringify({ ...(repo ? { repositories: [repo] } : {}), permissions: { contents: "read", metadata: "read" } }),
    });
    const body = (await res.json()) as { token?: unknown };
    if (typeof body.token !== "string") throw new GitHubError("unavailable", "GitHub had a problem answering. Please try again in a minute.");
    return body.token;
  }

  /** The repositories one installation shares (at most 300). */
  async function installationRepos(installationId: number): Promise<Repo[]> {
    const token = await installationToken(installationId);
    const out: Repo[] = [];
    for (let page = 1; page <= 3; page++) {
      const res = await call(`/installation/repositories?per_page=100&page=${page}`, `Bearer ${token}`);
      const body = (await res.json()) as { repositories?: Array<{ full_name?: unknown; private?: unknown; default_branch?: unknown }> };
      const list = body.repositories ?? [];
      for (const r of list) {
        if (typeof r.full_name === "string") out.push({ fullName: r.full_name, private: r.private === true, defaultBranch: typeof r.default_branch === "string" ? r.default_branch : "main" });
      }
      if (list.length < 100) break;
    }
    return out;
  }

  const repoPath = (owner: string, name: string) => `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;

  async function defaultBranch(token: string, owner: string, name: string): Promise<string> {
    const res = await call(repoPath(owner, name), `Bearer ${token}`);
    const body = (await res.json()) as { default_branch?: unknown };
    return typeof body.default_branch === "string" ? body.default_branch : "HEAD";
  }

  /** Every file and folder on the default branch (GitHub stops at about 100,000 entries). */
  async function tree(token: string, owner: string, name: string): Promise<{ entries: TreeEntry[]; truncated: boolean }> {
    const branch = await defaultBranch(token, owner, name);
    const res = await call(`${repoPath(owner, name)}/git/trees/${encodeURIComponent(branch)}?recursive=1`, `Bearer ${token}`);
    const body = (await res.json()) as { tree?: Array<{ path?: unknown; type?: unknown; size?: unknown }>; truncated?: unknown };
    const entries: TreeEntry[] = [];
    for (const e of body.tree ?? []) {
      if (typeof e.path !== "string") continue;
      if (e.type === "blob") entries.push({ path: e.path, type: "file", size: typeof e.size === "number" ? e.size : 0 });
      else if (e.type === "tree") entries.push({ path: e.path, type: "folder", size: 0 });
    }
    return { entries, truncated: body.truncated === true };
  }

  /** One file's bytes from the default branch (null when it's larger than maxBytes). */
  async function fileBytes(token: string, owner: string, name: string, path: string, maxBytes: number): Promise<Buffer | null> {
    const enc = path.split("/").map(encodeURIComponent).join("/");
    const res = await call(`${repoPath(owner, name)}/contents/${enc}`, `Bearer ${token}`, {}, "application/vnd.github.raw+json");
    const declared = Number(res.headers.get("content-length") ?? "NaN");
    if (Number.isFinite(declared) && declared > maxBytes) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length > maxBytes ? null : buf;
  }

  return { appJwt, authorizeUrl, installUrl, exchangeCode, userInstallations, dropUserToken, installationToken, installationRepos, tree, fileBytes };
}

export type GitHubApp = ReturnType<typeof createGitHubApp>;
