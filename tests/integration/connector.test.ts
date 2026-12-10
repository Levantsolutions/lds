/**
 * Phase 5, the GitHub connector, against real Postgres:
 *  - the owner's on/off switch (admin Features page) and what "off" means;
 *  - chat-app sign-in (OAuth 2.1 with PKCE, dynamic registration);
 *  - Connect GitHub, where the repositories a customer may use come only from GitHub;
 *  - the /mcp connector's tools, metered through the real relay handler;
 *  - zero retention: no file content, question or answer in any log line.
 * GitHub itself is a fake with the same interface as packages/core/src/github.ts.
 */
import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MockAdapter } from "../../packages/providers/src/index";
import {
  GitHubError,
  SESSION_COOKIE,
  createAccounts,
  createAdminApi,
  createDelegateHandler,
  createGitHubRoutes,
  createLogger,
  createOAuthRoutes,
  createRemoteMcp,
  createSession,
  dbAuthenticator,
  createSiteRoutes,
  forgetFeatures,
  loadAccountConfig,
  loadFeatures,
  loadRelayConfig,
  saveFeatures,
  type GitHubApp,
} from "../../packages/core/src/index";
import { canary, variants } from "../helpers/canary";
import { freshDb, type TestDb } from "../helpers/db";
import { TEST_PEPPER, createAccount } from "../helpers/fixtures";

const SITE = "https://lessusage.test";
const OWNER = "owner@example.test";
const CLAUDE_CB = "https://claude.ai/api/mcp/auth_callback";
let t: TestDb;
let on = true;
const enabled = async () => on;

// ---- a fake GitHub ------------------------------------------------------------------------------
const SECRET_IN_FILE = canary("FILE");
const FILES: Record<string, Buffer> = {
  "src/auth.ts": Buffer.from(`export function signIn() {\n  // ${SECRET_IN_FILE}\n  return true;\n}\n`),
  "src/util.ts": Buffer.from("export const two = 2;\n"),
  ".env": Buffer.from("API_TOKEN=do-not-read\n"),
  "img/logo.png": Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]),
  "big.txt": Buffer.alloc(2 * 1024 * 1024, 97),
};
const calls: string[] = [];
let userInstalls = [{ id: 101, login: "octo-org" }];
const fakeGitHub: GitHubApp = {
  appJwt: () => "jwt",
  authorizeUrl: ({ state, codeChallenge, redirectUri }) => `https://github.test/login/oauth/authorize?state=${state}&code_challenge=${codeChallenge}&redirect_uri=${encodeURIComponent(redirectUri)}`,
  installUrl: () => "https://github.test/apps/less-usage/installations/new",
  exchangeCode: async ({ code, codeVerifier }) => {
    calls.push(`exchange:${code}:${codeVerifier.length}`);
    return "gho_user_token";
  },
  userInstallations: async (token) => {
    calls.push(`installations:${token}`);
    return userInstalls;
  },
  dropUserToken: async (token) => {
    calls.push(`drop:${token}`);
  },
  installationToken: async (id, repo) => {
    if (id !== 101 || (repo !== undefined && repo !== "shop")) throw new GitHubError("not_found", "not found");
    return "ghs_installation";
  },
  installationRepos: async (id) => (id === 101 ? [{ fullName: "octo-org/shop", private: true, defaultBranch: "main" }] : []),
  tree: async () => ({
    entries: [
      { path: "src", type: "folder", size: 0 },
      ...Object.entries(FILES).map(([path, b]) => ({ path, type: "file" as const, size: b.length })),
    ],
    truncated: false,
  }),
  fileBytes: async (_token, _owner, _name, path, max) => {
    const b = FILES[path];
    if (!b) throw new GitHubError("not_found", "not found");
    return b.length > max ? null : b;
  },
};

beforeAll(async () => {
  t = await freshDb();
});
afterAll(async () => {
  await t?.drop();
});

async function customer(balanceMicros = 5_000_000) {
  const a = await createAccount(t.db, { plan: "active", balanceMicros });
  const cookie = `${SESSION_COOKIE}=${await createSession(t.db, a.userId, { mfa: false })}`;
  return { ...a, cookie };
}

const ourPost = (path: string, body: unknown, cookie: string) =>
  new Request(`${SITE}${path}`, {
    method: "POST",
    headers: { cookie, origin: SITE, "x-requested-with": "lessusage", "content-type": "application/json" },
    body: JSON.stringify(body),
  });

// ---- the owner's switch ---------------------------------------------------------------------------
describe("the on/off switch", () => {
  it("is off until the owner switches it on, on the admin Features page, with an audit record", async () => {
    const admin = createAdminApi({ db: t.db, siteUrl: SITE, owners: [OWNER], requireMfa: true, pepper: TEST_PEPPER, githubApp: { configured: false, missing: ["GITHUB_APP_PRIVATE_KEY"] } });
    expect((await loadFeatures(t.db, { fresh: true })).github_connector).toBe(false);

    const owner = await customer();
    await t.db.query("UPDATE users SET email = $2 WHERE id = $1", [owner.userId, OWNER]);
    const ownerCookie = `${SESSION_COOKIE}=${await createSession(t.db, owner.userId, { mfa: true })}`;
    const got = await admin(new Request(`${SITE}/api/admin/features`, { headers: { cookie: ownerCookie } }));
    expect(got.status).toBe(200);
    const body = (await got.json()) as any;
    expect(body.features).toEqual({ github_connector: false });
    expect(body.github_app).toEqual({ configured: false, missing: ["GITHUB_APP_PRIVATE_KEY"] });

    expect((await admin(ourPost("/api/admin/features", { github_connector: "yes" }, ownerCookie))).status).toBe(400);
    const set = await admin(ourPost("/api/admin/features", { github_connector: true }, ownerCookie));
    expect(set.status).toBe(200);
    expect((await loadFeatures(t.db, { fresh: true })).github_connector).toBe(true);
    const { rows } = await t.db.query<{ details: any }>("SELECT details FROM audit_log WHERE action = 'features.change' ORDER BY id DESC LIMIT 1");
    expect(rows[0]!.details.changed).toEqual({ github_connector: { from: false, to: true } });

    // A customer can't touch it.
    const c = await customer();
    expect((await admin(ourPost("/api/admin/features", { github_connector: false }, c.cookie))).status).toBe(403);
    expect((await admin(new Request(`${SITE}/api/admin/features`, { headers: { cookie: c.cookie } }))).status).toBe(403);

    // The public site API says it's on, so the home page's Browser tab shows the steps.
    const siteFeatures = async () => ((await (await createSiteRoutes({ db: t.db }).site(new Request(`${SITE}/api/site`))).json()) as any).features;
    forgetFeatures(t.db);
    expect(await siteFeatures()).toEqual({ github_connector: true });

    await saveFeatures(t.db, { github_connector: false }, owner.userId);
    forgetFeatures(t.db);
    expect((await loadFeatures(t.db)).github_connector).toBe(false);
    expect(await siteFeatures()).toEqual({ github_connector: false });
  });
});

// ---- chat-app sign-in -------------------------------------------------------------------------------
const oauth = () => createOAuthRoutes({ db: t.db, siteUrl: SITE, pepper: TEST_PEPPER, keyEnv: "test", enabled });
const pkce = () => {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
};

async function register(uris = [CLAUDE_CB], name = "Claude") {
  const res = await oauth().register(
    new Request(`${SITE}/oauth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ client_name: name, redirect_uris: uris, token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }),
    }),
  );
  return { status: res.status, body: (await res.json()) as any };
}

async function authorize(clientId: string, challenge: string, opts: { redirect?: string; state?: string; extra?: Record<string, string> } = {}) {
  const q = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: opts.redirect ?? CLAUDE_CB,
    state: opts.state ?? "st-123",
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource: `${SITE}/mcp`,
    scope: "lessusage",
    ...opts.extra,
  });
  return oauth().authorize(new Request(`${SITE}/oauth/authorize?${q}`));
}

async function token(params: Record<string, string>) {
  const res = await oauth().token(
    new Request(`${SITE}/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(params).toString() }),
  );
  return { status: res.status, body: (await res.json()) as any, res };
}

/** The whole sign-in, as Claude does it; returns the access token. */
async function signIn(c: { cookie: string }, clientId: string, redirect = CLAUDE_CB) {
  const { verifier, challenge } = pkce();
  const a = await authorize(clientId, challenge, { redirect });
  expect(a.status).toBe(302);
  const r = /\/app\/authorize\.html\?r=([A-Za-z0-9_-]{22})$/.exec(a.headers.get("location")!)![1]!;
  const d = await oauth().decide(ourPost("/api/oauth/decide", { r, allow: true }, c.cookie));
  expect(d.status).toBe(200);
  const to = new URL(((await d.json()) as any).redirect);
  const code = to.searchParams.get("code")!;
  const tk = await token({ grant_type: "authorization_code", code, redirect_uri: redirect, client_id: clientId, code_verifier: verifier });
  expect(tk.status).toBe(200);
  return { token: tk.body.access_token as string, code, verifier, to };
}

const authed = (key: string) => new Request(`${SITE}/mcp`, { method: "POST", headers: { authorization: `Bearer ${key}` } });

describe("chat-app sign-in (OAuth 2.1 + PKCE)", () => {
  it("publishes where to sign in, only while the switch is on", async () => {
    on = true;
    const meta = (await (await oauth().serverMetadata(new Request(`${SITE}/.well-known/oauth-authorization-server`))).json()) as any;
    expect(meta).toMatchObject({
      issuer: SITE,
      authorization_endpoint: `${SITE}/oauth/authorize`,
      token_endpoint: `${SITE}/oauth/token`,
      registration_endpoint: `${SITE}/oauth/register`,
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
    });
    const pr = (await (await oauth().protectedResource(new Request(`${SITE}/.well-known/oauth-protected-resource/mcp`))).json()) as any;
    expect(pr.resource).toBe(`${SITE}/mcp`);
    expect(pr.authorization_servers).toEqual([SITE]);

    on = false;
    expect((await oauth().serverMetadata(new Request(`${SITE}/.well-known/oauth-authorization-server`))).status).toBe(404);
    expect((await oauth().protectedResource(new Request(`${SITE}/.well-known/oauth-protected-resource`))).status).toBe(404);
    expect((await register()).status).toBe(404);
    expect((await authorize("luc_aaaaaaaaaaaaaaaaaaaaaa", pkce().challenge)).status).toBe(404);
    on = true;
  });

  it("register → Allow on our page → code → access key that works, used once, named after the app", async () => {
    const c = await customer();
    const reg = await register();
    expect(reg.status).toBe(201);
    expect(reg.body.client_id).toMatch(/^luc_[A-Za-z0-9_-]{22}$/);
    expect(reg.body.token_endpoint_auth_method).toBe("none");

    const { verifier, challenge } = pkce();
    const a = await authorize(reg.body.client_id, challenge);
    const r = /r=([A-Za-z0-9_-]{22})$/.exec(a.headers.get("location")!)![1]!;

    const info = await oauth().info(new Request(`${SITE}/api/oauth/info?r=${r}`, { headers: { cookie: c.cookie } }));
    expect((await info.json()) as any).toMatchObject({ app_name: "Claude", goes_back_to: "claude.ai", key_name: "Claude (connector)", github_accounts: 0 });
    // Signed out: nothing.
    expect((await oauth().info(new Request(`${SITE}/api/oauth/info?r=${r}`))).status).toBe(401);
    // Not from our page: refused.
    const bad = ourPost("/api/oauth/decide", { r, allow: true }, c.cookie);
    bad.headers.delete("x-requested-with");
    expect((await oauth().decide(bad)).status).toBe(403);

    const d = (await (await oauth().decide(ourPost("/api/oauth/decide", { r, allow: true }, c.cookie))).json()) as any;
    const to = new URL(d.redirect);
    expect(`${to.origin}${to.pathname}`).toBe(CLAUDE_CB);
    expect(to.searchParams.get("state")).toBe("st-123");
    expect(to.searchParams.get("iss")).toBe(SITE);
    const code = to.searchParams.get("code")!;
    expect(code).toMatch(/^lu_ac_/);

    // A wrong verifier is refused, and burns the code.
    const wrong = await token({ grant_type: "authorization_code", code, redirect_uri: CLAUDE_CB, client_id: reg.body.client_id, code_verifier: pkce().verifier });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error).toBe("invalid_grant");
    expect((await token({ grant_type: "authorization_code", code, redirect_uri: CLAUDE_CB, client_id: reg.body.client_id, code_verifier: verifier })).body.error).toBe("invalid_grant");

    // The real thing.
    const s = await signIn(c, reg.body.client_id);
    expect(s.token).toMatch(/^lu_test_/);
    const who = await dbAuthenticator(t.db, TEST_PEPPER)(authed(s.token));
    expect(who?.userId).toBe(c.userId);
    const again = await token({ grant_type: "authorization_code", code: s.code, redirect_uri: CLAUDE_CB, client_id: reg.body.client_id, code_verifier: s.verifier });
    expect(again.body.error).toBe("invalid_grant");
    expect(again.res.headers.get("cache-control")).toBe("no-store");
    const { rows } = await t.db.query<{ name: string }>("SELECT name FROM api_keys WHERE user_id = $1 AND revoked_at IS NULL AND oauth_client_id IS NOT NULL", [c.userId]);
    expect(rows.map((x) => x.name)).toEqual(["Claude (connector)"]);
    expect((await token({ grant_type: "refresh_token", refresh_token: "x" })).body.error).toBe("invalid_grant");
  });

  it("signing the same app in again replaces its key instead of adding one", async () => {
    const c = await customer();
    const reg = await register();
    const first = await signIn(c, reg.body.client_id);
    const second = await signIn(c, reg.body.client_id);
    const auth = dbAuthenticator(t.db, TEST_PEPPER);
    expect(await auth(authed(first.token))).toBeNull();
    expect((await auth(authed(second.token)))?.userId).toBe(c.userId);
  });

  it("Don't allow sends the app back with access_denied and no code", async () => {
    const c = await customer();
    const reg = await register();
    const a = await authorize(reg.body.client_id, pkce().challenge);
    const r = /r=([A-Za-z0-9_-]{22})$/.exec(a.headers.get("location")!)![1]!;
    const d = (await (await oauth().decide(ourPost("/api/oauth/decide", { r, allow: false }, c.cookie))).json()) as any;
    const to = new URL(d.redirect);
    expect(to.searchParams.get("error")).toBe("access_denied");
    expect(to.searchParams.get("code")).toBeNull();
    // Answered once only.
    expect((await oauth().decide(ourPost("/api/oauth/decide", { r, allow: true }, c.cookie))).status).toBe(404);
  });

  it("never sends anyone to an address the app didn't register, and accepts any port on this computer", async () => {
    const reg = await register();
    const evil = await authorize(reg.body.client_id, pkce().challenge, { redirect: "https://evil.example/cb" });
    expect(evil.status).toBe(400);
    expect(evil.headers.get("location")).toBeNull();
    expect(evil.headers.get("content-type")).toMatch(/text\/html/);
    // No PKCE: back to the app with an error, never a code.
    const noPkce = await authorize(reg.body.client_id, "short");
    expect(new URL(noPkce.headers.get("location")!).searchParams.get("error")).toBe("invalid_request");
    // A different resource: refused.
    const other = await authorize(reg.body.client_id, pkce().challenge, { extra: { resource: "https://elsewhere.example/mcp" } });
    expect(new URL(other.headers.get("location")!).searchParams.get("error")).toBe("invalid_target");

    expect((await register(["http://evil.example/cb"])).status).toBe(400);
    expect((await register(["https://ok.example/cb#frag"])).status).toBe(400);
    const local = await register(["http://localhost/callback"], "Claude Code");
    expect(local.status).toBe(201);
    const c = await customer();
    const s = await signIn(c, local.body.client_id, "http://localhost:53312/callback");
    expect(s.to.port).toBe("53312");
    expect(s.token).toMatch(/^lu_test_/);
  });

  it("an app name can't carry markup, and a long one is cut short", async () => {
    const reg = await register([CLAUDE_CB], "<script>x</script>" + "A".repeat(100));
    expect(reg.body.client_name).not.toMatch(/[<>]/);
    expect(reg.body.client_name.length).toBeLessThanOrEqual(40);
  });
});

// ---- Connect GitHub ------------------------------------------------------------------------------------
describe("Connect GitHub", () => {
  const routes = () => createGitHubRoutes({ db: t.db, siteUrl: SITE, github: fakeGitHub, enabled });

  it("sends a signed-out visitor to sign in, and a signed-in customer to GitHub with state and PKCE", async () => {
    const out = await routes().connect(new Request(`${SITE}/api/github/connect`));
    expect(out.headers.get("location")).toBe(`/?auth=signin_required&return_to=${encodeURIComponent("/app/github.html")}`);
    const c = await customer();
    const res = await routes().connect(new Request(`${SITE}/api/github/connect`, { headers: { cookie: c.cookie } }));
    const loc = new URL(res.headers.get("location")!);
    expect(loc.host).toBe("github.test");
    expect(loc.searchParams.get("redirect_uri")).toBe(`${SITE}/api/github/callback`);
    const cookie = res.headers.get("set-cookie")!;
    expect(cookie).toMatch(/^__Host-lu_gh=[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+; Max-Age=600; Path=\/; HttpOnly; Secure; SameSite=Lax$/);
    const [state, verifier] = cookie.split(";")[0]!.split("=")[1]!.split(".");
    expect(loc.searchParams.get("state")).toBe(state);
    expect(loc.searchParams.get("code_challenge")).toBe(createHash("sha256").update(verifier!).digest("base64url"));
  });

  async function startAndReturn(c: { cookie: string }, extra = "") {
    const res = await routes().connect(new Request(`${SITE}/api/github/connect`, { headers: { cookie: c.cookie } }));
    const gh = res.headers.get("set-cookie")!.split(";")[0]!;
    const state = new URL(res.headers.get("location")!).searchParams.get("state")!;
    return routes().callback(new Request(`${SITE}/api/github/callback?code=abc&state=${state}${extra}`, { headers: { cookie: `${c.cookie}; ${gh}` } }));
  }

  it("keeps only the installations GitHub says this person can use, ignoring any id in the link, and drops their GitHub token", async () => {
    const c = await customer();
    calls.length = 0;
    userInstalls = [{ id: 101, login: "octo-org" }];
    const res = await startAndReturn(c, "&installation_id=999&setup_action=install");
    expect(res.headers.get("location")).toBe("/app/github.html?github=connected");
    expect(calls).toEqual([expect.stringMatching(/^exchange:abc:43$/), "installations:gho_user_token", "drop:gho_user_token"]);
    const { rows } = await t.db.query("SELECT installation_id, account_login FROM github_installations WHERE user_id = $1", [c.userId]);
    expect(rows).toEqual([{ installation_id: "101", account_login: "octo-org" }]);

    const st = (await (await routes().status(new Request(`${SITE}/api/github/status`, { headers: { cookie: c.cookie } }))).json()) as any;
    expect(st).toMatchObject({ enabled: true, ready: true, accounts: [{ login: "octo-org" }], connector_url: `${SITE}/mcp` });
  });

  it("a wrong or missing state restarts the sign-in; nothing is stored", async () => {
    const c = await customer();
    const res = await routes().callback(new Request(`${SITE}/api/github/callback?code=abc&state=forged`, { headers: { cookie: c.cookie } }));
    expect(res.headers.get("location")).toBe("/api/github/connect");
    expect((await t.db.query("SELECT 1 FROM github_installations WHERE user_id = $1", [c.userId])).rowCount).toBe(0);
  });

  it("with nothing installed yet, sends the customer to GitHub to pick repositories", async () => {
    const c = await customer();
    userInstalls = [];
    const res = await startAndReturn(c);
    expect(res.headers.get("location")).toBe("https://github.test/apps/less-usage/installations/new");
    userInstalls = [{ id: 101, login: "octo-org" }];
  });

  it("Disconnect forgets the shared accounts; switched off, the page says so", async () => {
    const c = await customer();
    await startAndReturn(c);
    expect((await routes().disconnect(ourPost("/api/github/disconnect", {}, c.cookie))).status).toBe(200);
    expect((await t.db.query("SELECT 1 FROM github_installations WHERE user_id = $1", [c.userId])).rowCount).toBe(0);
    on = false;
    expect((await (await routes().status(new Request(`${SITE}/api/github/status`, { headers: { cookie: c.cookie } }))).json()) as any).toEqual({ enabled: false });
    expect((await routes().connect(new Request(`${SITE}/api/github/connect`, { headers: { cookie: c.cookie } }))).headers.get("location")).toBe("/app/github.html?github=off");
    on = true;
  });
});

// ---- the /mcp connector ----------------------------------------------------------------------------------
describe("the /mcp connector", () => {
  const lines: string[] = [];
  const provider = new MockAdapter(() => "- `signIn` — src/auth.ts:1 — signs the user in");
  const delegated: any[] = [];
  const relay = () =>
    createDelegateHandler({
      provider,
      authenticate: dbAuthenticator(t.db, TEST_PEPPER),
      accounts: createAccounts(t.db, loadAccountConfig({})),
      logger: createLogger({ write: (l) => lines.push(l) }),
      config: loadRelayConfig({}),
    });
  const mcp = () =>
    createRemoteMcp({
      db: t.db,
      siteUrl: SITE,
      enabled,
      authenticate: dbAuthenticator(t.db, TEST_PEPPER),
      github: fakeGitHub,
      version: "test",
      delegate: async (req) => {
        delegated.push(JSON.parse(await req.clone().text()));
        return relay()(req, { requestId: `mcp-${delegated.length}` });
      },
    });

  let id = 0;
  async function rpc(key: string | null, method: string, params: Record<string, unknown> = {}) {
    const res = await mcp().handle(
      new Request(`${SITE}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(key ? { authorization: `Bearer ${key}` } : {}) },
        body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
      }),
    );
    return { status: res.status, res, body: res.status === 200 ? ((await res.json()) as any) : ((await res.json().catch(() => null)) as any) };
  }
  const call = async (key: string, name: string, args: Record<string, unknown>) => (await rpc(key, "tools/call", { name, arguments: args })).body.result;

  async function connected() {
    const c = await customer();
    await t.db.query("INSERT INTO github_installations (user_id, installation_id, account_login) VALUES ($1, 101, 'octo-org')", [c.userId]);
    return c;
  }

  it("asks a signed-out app to sign in (401 pointing at our sign-in), and answers nothing while switched off", async () => {
    const r = await rpc(null, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } });
    expect(r.status).toBe(401);
    expect(r.res.headers.get("www-authenticate")).toBe(`Bearer resource_metadata="${SITE}/.well-known/oauth-protected-resource/mcp"`);
    const c = await connected();
    on = false;
    expect((await rpc(c.key, "tools/list")).status).toBe(404);
    on = true;
    const get = await mcp().handle(new Request(`${SITE}/mcp`, { headers: { authorization: `Bearer ${c.key}` } }));
    expect(get.status).toBe(405);
  });

  it("introduces itself and lists four tools", async () => {
    const c = await connected();
    const init = await rpc(c.key, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-ai", version: "1" } });
    expect(init.status).toBe(200);
    expect(init.body.result.serverInfo.name).toBe("less-usage");
    expect(init.body.result.instructions).toMatch(/GitHub repositories/);
    const list = await rpc(c.key, "tools/list");
    expect(list.body.result.tools.map((x: any) => x.name).sort()).toEqual(["ask_about_files", "list_files", "list_repositories", "read_lines"]);
    expect(list.body.result.tools.every((x: any) => x.annotations?.readOnlyHint === true)).toBe(true);
  });

  it("lists repositories and files (never secret files), and reads exact lines, for free", async () => {
    const c = await connected();
    expect((await call(c.key, "list_repositories", {})).content[0].text).toMatch(/octo-org\/shop \(private\)/);
    const files = (await call(c.key, "list_files", { repository: "octo-org/shop" })).content[0].text;
    expect(files).toMatch(/src\/auth\.ts/);
    expect(files).not.toMatch(/\.env/);
    const lines2 = (await call(c.key, "read_lines", { repository: "octo-org/shop", path: "src/auth.ts", start_line: 1, end_line: 1 })).content[0].text;
    expect(lines2).toMatch(/1\texport function signIn\(\) \{/);
    const env = await call(c.key, "read_lines", { repository: "octo-org/shop", path: ".env" });
    expect(env.isError).toBe(true);
    expect(env.content[0].text).toMatch(/secrets/);
    const { rows } = await t.db.query("SELECT 1 FROM usage_events WHERE user_id = $1", [c.userId]);
    expect(rows).toHaveLength(0);
  });

  it("refuses repositories the customer didn't share, and says how to share them", async () => {
    const c = await connected();
    const other = await call(c.key, "list_files", { repository: "someone-else/private" });
    expect(other.isError).toBe(true);
    expect(other.content[0].text).toMatch(/isn't shared with Less Usage/);
    const notInInstall = await call(c.key, "ask_about_files", { repository: "octo-org/secret-repo", paths: ["src"], question: "What?" });
    expect(notInInstall.isError).toBe(true);
    const nobody = await customer();
    const none = await call(nobody.key, "list_repositories", {});
    expect(none.content[0].text).toMatch(/No GitHub repositories are shared/);
  });

  it("ask_about_files reads through the real relay (metered, paid from credit) and keeps nothing in the logs", async () => {
    const c = await connected();
    const question = `How does sign-in work? ${canary("QUESTION")}`;
    lines.length = 0;
    delegated.length = 0;
    const r = await call(c.key, "ask_about_files", { repository: "octo-org/shop", paths: [""], question });
    expect(r.isError).toBeUndefined();
    const text: string = r.content[0].text;
    expect(text).toMatch(/signIn/);
    expect(text).toMatch(/Less Usage read 2 files from octo-org\/shop\. About [\d,]+ tokens stayed out of this chat \(estimated\)\. Cost: \$/);
    expect(text).toMatch(/2 files were left out/); // the binary one and the one over 1 MB; .env is never even listed
    // Secret, binary and over-size files never leave GitHub's side.
    expect(delegated[0].files.map((f: any) => f.path).sort()).toEqual(["src/auth.ts", "src/util.ts"]);

    const { rows } = await t.db.query<{ cost_micros: string; status: number }>("SELECT cost_micros, status FROM usage_events WHERE user_id = $1", [c.userId]);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe(200);
    expect(Number(rows[0]!.cost_micros)).toBeGreaterThan(0);

    expect(lines.length).toBeGreaterThan(0);
    const logged = lines.join("\n");
    for (const secret of [SECRET_IN_FILE, question.split(" ").at(-1)!]) {
      for (const v of variants(secret)) expect(logged).not.toContain(v);
    }
    const tables = await t.db.query<{ d: string }>("SELECT (SELECT coalesce(json_agg(u), '[]') FROM usage_events u)::text || (SELECT coalesce(json_agg(a), '[]') FROM audit_log a)::text AS d");
    for (const v of variants(SECRET_IN_FILE)) expect(tables.rows[0]!.d).not.toContain(v);
  });

  it("an answer with no credit says why, in plain English", async () => {
    const c = await customer(0);
    await t.db.query("INSERT INTO github_installations (user_id, installation_id, account_login) VALUES ($1, 101, 'octo-org')", [c.userId]);
    const r = await call(c.key, "ask_about_files", { repository: "octo-org/shop", paths: ["src/auth.ts"], question: "What does signIn return?" });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/^Less Usage couldn't answer this time: /);
  });
});
