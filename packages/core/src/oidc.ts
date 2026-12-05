/**
 * The OpenID Connect client for Auth0 (authorization code flow with PKCE),
 * run entirely on the server. The browser never sees a token: the code is
 * exchanged here with the client secret, and the ID token is verified here.
 */
import { createHash } from "node:crypto";
import { createRemoteJWKSet, customFetch, jwtVerify, type JWTPayload } from "jose";

export interface OidcConfig {
  /** e.g. https://tenant.us.auth0.com/ (with the trailing slash, as Auth0 issues it). */
  issuer: string;
  clientId: string;
  clientSecret: string;
  /** Our callback, registered in Auth0: <site>/api/auth/callback */
  redirectUri: string;
}

interface Discovery {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  end_session_endpoint?: string;
}

export interface IdClaims {
  sub: string;
  email: string | null;
  emailVerified: boolean;
  /** True when the sign-in used a second factor. */
  mfa: boolean;
}

export class OidcError extends Error {
  constructor(readonly reason: "discovery" | "exchange" | "token") {
    super(`oidc_${reason}`);
    this.name = "OidcError";
  }
}

export interface OidcClient {
  authorizationUrl(p: { state: string; nonce: string; codeChallenge: string; connection?: string; screenHint?: string; loginHint?: string; mfa?: boolean }): Promise<string>;
  /** Exchanges the code and returns the verified claims. Throws OidcError. */
  exchange(code: string, codeVerifier: string, nonce: string): Promise<IdClaims>;
  logoutUrl(returnTo: string): Promise<string>;
}

/** The OpenID policy value that asks the sign-in page for two-step verification. */
export const MFA_ACR = "http://schemas.openid.net/pape/policies/2007/06/multi-factor";

export function pkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

/** HTTPS only, except a loopback issuer (the tests' mock provider). */
function assertSafeUrl(raw: string): URL {
  const u = new URL(raw);
  const loopback = u.hostname === "127.0.0.1" || u.hostname === "localhost";
  if (u.protocol !== "https:" && !(u.protocol === "http:" && loopback)) throw new OidcError("discovery");
  return u;
}

export function createOidcClient(cfg: OidcConfig, opts: { fetch?: typeof fetch; timeoutMs?: number } = {}): OidcClient {
  const doFetch = opts.fetch ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 8_000;
  let discovery: Promise<Discovery> | null = null;
  let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;

  function discover(): Promise<Discovery> {
    discovery ??= (async () => {
      const url = new URL(".well-known/openid-configuration", assertSafeUrl(cfg.issuer));
      const res = await doFetch(url, { signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) throw new OidcError("discovery");
      const d = (await res.json()) as Discovery;
      if (d.issuer !== cfg.issuer) throw new OidcError("discovery");
      for (const u of [d.authorization_endpoint, d.token_endpoint, d.jwks_uri]) assertSafeUrl(u);
      return d;
    })().catch((err) => {
      discovery = null; // try again on the next sign-in
      throw err instanceof OidcError ? err : new OidcError("discovery");
    });
    return discovery;
  }

  return {
    async authorizationUrl(p) {
      const d = await discover();
      const u = new URL(d.authorization_endpoint);
      const params: Record<string, string | undefined> = {
        response_type: "code",
        client_id: cfg.clientId,
        redirect_uri: cfg.redirectUri,
        scope: "openid profile email",
        state: p.state,
        nonce: p.nonce,
        code_challenge: p.codeChallenge,
        code_challenge_method: "S256",
        connection: p.connection,
        screen_hint: p.screenHint,
        login_hint: p.loginHint,
        // Asks Auth0 for two-step verification (the admin area needs it).
        acr_values: p.mfa ? MFA_ACR : undefined,
      };
      for (const [k, v] of Object.entries(params)) if (v) u.searchParams.set(k, v);
      return u.toString();
    },

    async exchange(code, codeVerifier, nonce) {
      const d = await discover();
      let idToken: string;
      try {
        const res = await doFetch(d.token_endpoint, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
          body: new URLSearchParams({
            grant_type: "authorization_code",
            client_id: cfg.clientId,
            client_secret: cfg.clientSecret,
            code,
            code_verifier: codeVerifier,
            redirect_uri: cfg.redirectUri,
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });
        // The error body is not read: it is the provider's text, and nothing from it is logged or shown.
        if (!res.ok) throw new OidcError("exchange");
        const body = (await res.json()) as { id_token?: unknown };
        if (typeof body.id_token !== "string") throw new OidcError("exchange");
        idToken = body.id_token;
      } catch (err) {
        throw err instanceof OidcError ? err : new OidcError("exchange");
      }

      jwks ??= createRemoteJWKSet(new URL(d.jwks_uri), { timeoutDuration: timeoutMs, [customFetch]: doFetch });
      let claims: JWTPayload;
      try {
        ({ payload: claims } = await jwtVerify(idToken, jwks, {
          issuer: cfg.issuer,
          audience: cfg.clientId,
          algorithms: ["RS256"],
          clockTolerance: 60,
          maxTokenAge: "10 minutes",
          requiredClaims: ["sub", "iat", "exp", "nonce"],
        }));
      } catch {
        throw new OidcError("token");
      }
      if (claims.nonce !== nonce || typeof claims.sub !== "string" || !claims.sub) throw new OidcError("token");
      const amr = Array.isArray(claims.amr) ? claims.amr : [];
      return {
        sub: claims.sub,
        email: typeof claims.email === "string" ? claims.email : null,
        emailVerified: claims.email_verified === true,
        mfa: amr.includes("mfa"),
      };
    },

    async logoutUrl(returnTo) {
      const d = await discover();
      if (d.end_session_endpoint) {
        const u = new URL(d.end_session_endpoint);
        u.searchParams.set("client_id", cfg.clientId);
        u.searchParams.set("post_logout_redirect_uri", returnTo);
        return u.toString();
      }
      // Auth0's own logout endpoint, for tenants without RP-initiated logout turned on.
      const u = new URL("v2/logout", cfg.issuer);
      u.searchParams.set("client_id", cfg.clientId);
      u.searchParams.set("returnTo", returnTo);
      return u.toString();
    },
  };
}
