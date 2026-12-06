/**
 * The GitHub App client (packages/core/src/github.ts) against a fake GitHub:
 * the app's signed credential, reading its settings without ever echoing a
 * value, and exactly what is asked of GitHub (read-only, one repository).
 */
import { createVerify, generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { GitHubError, createGitHubApp, loadGitHubAppConfig } from "../../packages/core/src/index";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const PEM = privateKey.export({ type: "pkcs1", format: "pem" }).toString();
const ENV = { GITHUB_APP_CLIENT_ID: "Iv23liTEST", GITHUB_APP_CLIENT_SECRET: "secret-value-123", GITHUB_APP_PRIVATE_KEY: PEM, GITHUB_APP_SLUG: "less-usage" };

type Sent = { url: string; method: string; headers: Record<string, string>; body: any };

function fakeFetch(respond: (s: Sent) => Response) {
  const sent: Sent[] = [];
  const fn = async (url: string, init: RequestInit = {}) => {
    const s: Sent = { url, method: init.method ?? "GET", headers: Object.fromEntries(Object.entries(init.headers ?? {})), body: init.body ? JSON.parse(String(init.body)) : null };
    sent.push(s);
    return respond(s);
  };
  return { fn, sent };
}

const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("GitHub App settings", () => {
  it("reads the private key as pasted, with \\n escapes, or as base64", () => {
    expect(loadGitHubAppConfig(ENV).config?.slug).toBe("less-usage");
    expect(loadGitHubAppConfig({ ...ENV, GITHUB_APP_PRIVATE_KEY: PEM.replace(/\n/g, "\\n") }).config).not.toBeNull();
    expect(loadGitHubAppConfig({ ...ENV, GITHUB_APP_PRIVATE_KEY: Buffer.from(PEM).toString("base64") }).config).not.toBeNull();
  });

  it("names what's missing or unreadable, never a value", () => {
    const r = loadGitHubAppConfig({ GITHUB_APP_CLIENT_SECRET: "secret-value-123", GITHUB_APP_PRIVATE_KEY: "not a key", GITHUB_APP_SLUG: "Bad Slug!" });
    expect(r.config).toBeNull();
    expect(r.missing).toEqual(["GITHUB_APP_CLIENT_ID", "GITHUB_APP_PRIVATE_KEY (not a readable private key)", "GITHUB_APP_SLUG (letters, numbers and dashes only)"]);
    expect(JSON.stringify(r)).not.toContain("secret-value-123");
    expect(loadGitHubAppConfig({}).missing).toHaveLength(4);
  });
});

describe("GitHub App client", () => {
  const cfg = loadGitHubAppConfig(ENV).config!;

  it("signs its own short-lived credential (RS256, issuer = client ID, at most 10 minutes)", () => {
    const jwt = createGitHubApp(cfg).appJwt(1_800_000_000);
    const [h, b, sig] = jwt.split(".");
    expect(JSON.parse(Buffer.from(h!, "base64url").toString())).toEqual({ alg: "RS256", typ: "JWT" });
    const claims = JSON.parse(Buffer.from(b!, "base64url").toString());
    expect(claims).toEqual({ iat: 1_800_000_000 - 60, exp: 1_800_000_000 + 540, iss: "Iv23liTEST" });
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(600);
    expect(createVerify("RSA-SHA256").update(`${h}.${b}`).verify(publicKey, Buffer.from(sig!, "base64url"))).toBe(true);
  });

  it("sends the customer to GitHub with state and PKCE, and swaps the code with the verifier", async () => {
    const { fn, sent } = fakeFetch(() => ok({ access_token: "ghu_x", token_type: "bearer" }));
    const gh = createGitHubApp(cfg, fn);
    const u = new URL(gh.authorizeUrl({ state: "s1", codeChallenge: "c".repeat(43), redirectUri: "https://site.test/api/github/callback" }));
    expect(`${u.origin}${u.pathname}`).toBe("https://github.com/login/oauth/authorize");
    expect(Object.fromEntries(u.searchParams)).toMatchObject({ client_id: "Iv23liTEST", state: "s1", code_challenge_method: "S256" });
    expect(await gh.exchangeCode({ code: "abc", codeVerifier: "v".repeat(43), redirectUri: "https://site.test/api/github/callback" })).toBe("ghu_x");
    expect(sent[0]!.url).toBe("https://github.com/login/oauth/access_token");
    expect(sent[0]!.body).toMatchObject({ code: "abc", code_verifier: "v".repeat(43) });
    expect(gh.installUrl()).toBe("https://github.com/apps/less-usage/installations/new");
  });

  it("asks GitHub which installations of this app the customer can use", async () => {
    const { fn, sent } = fakeFetch(() =>
      ok({ installations: [{ id: 1, app_slug: "less-usage", account: { login: "me" } }, { id: 2, app_slug: "another-app", account: { login: "org" } }] }),
    );
    expect(await createGitHubApp(cfg, fn).userInstallations("ghu_x")).toEqual([{ id: 1, login: "me" }]);
    expect(sent[0]!.headers.authorization).toBe("Bearer ghu_x");
    expect(sent[0]!.headers["x-github-api-version"]).toBe("2026-03-10");
  });

  it("asks for read-only tokens, limited to one repository; an unshared one is not_found", async () => {
    const { fn, sent } = fakeFetch((s) => (s.body?.repositories?.[0] === "nope" ? ok({ message: "no" }, 422) : ok({ token: "ghs_y" }, 201)));
    const gh = createGitHubApp(cfg, fn);
    expect(await gh.installationToken(7, "shop")).toBe("ghs_y");
    expect(sent[0]!.url).toBe("https://api.github.com/app/installations/7/access_tokens");
    expect(sent[0]!.method).toBe("POST");
    expect(sent[0]!.body).toEqual({ repositories: ["shop"], permissions: { contents: "read", metadata: "read" } });
    expect(sent[0]!.headers.authorization).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
    await expect(gh.installationToken(7, "nope")).rejects.toMatchObject({ kind: "not_found" });
  });

  it("won't take a file larger than the limit, and reports rate limits plainly", async () => {
    const big = fakeFetch(() => new Response("x".repeat(50), { status: 200, headers: { "content-length": "50" } }));
    expect(await createGitHubApp(cfg, big.fn).fileBytes("t", "o", "r", "a b/c.ts", 10)).toBeNull();
    expect(big.sent[0]!.url).toBe("https://api.github.com/repos/o/r/contents/a%20b/c.ts");
    expect(big.sent[0]!.headers.accept).toBe("application/vnd.github.raw+json");
    const limited = fakeFetch(() => new Response("{}", { status: 403, headers: { "x-ratelimit-remaining": "0" } }));
    const err = await createGitHubApp(cfg, limited.fn).tree("t", "o", "r").catch((e) => e);
    expect(err).toBeInstanceOf(GitHubError);
    expect(err.kind).toBe("rate_limited");
  });
});
