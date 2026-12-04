/**
 * A stand-in for Auth0 in tests: a real HTTP server on 127.0.0.1 with OpenID
 * discovery, a JWKS, and a token endpoint that checks the client secret, the
 * redirect URI and the PKCE verifier exactly as Auth0 does, then returns an
 * RS256-signed ID token.
 *
 * A test "signs in" by calling `authorize(authorizationUrl, user)`: it reads the
 * parameters our login endpoint sent, remembers them under a new code, and
 * returns the callback URL Auth0 would redirect the browser to.
 *
 * `tamper` makes the next token wrong in one way, to test that we reject it.
 */
import { createHash, randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import { SignJWT, exportJWK, generateKeyPair, type CryptoKey, type JWK } from "jose";

export interface MockUser {
  sub: string;
  email?: string;
  email_verified?: boolean;
  amr?: string[];
}

export type Tamper = "nonce" | "audience" | "issuer" | "signature" | "expired" | "alg_none" | null;

interface Pending {
  user: MockUser;
  clientId: string;
  redirectUri: string;
  nonce: string;
  challenge: string;
}

export interface MockOidc {
  issuer: string;
  clientId: string;
  clientSecret: string;
  /** Parameters of the last authorization request. */
  lastAuthorize: URLSearchParams | null;
  tokenRequests: number;
  tamper: Tamper;
  authorize(authorizationUrl: string, user: MockUser): string;
  close(): Promise<void>;
}

export async function startMockOidc(opts: { callbackUrl: string; endSession?: boolean }): Promise<MockOidc> {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const other = await generateKeyPair("RS256");
  const jwk: JWK = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256", use: "sig" };
  const pending = new Map<string, Pending>();
  const clientId = "mock-client-id";
  const clientSecret = randomBytes(24).toString("hex");

  let issuer = "";
  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", issuer);
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (url.pathname === "/.well-known/openid-configuration") {
      return send(200, {
        issuer,
        authorization_endpoint: `${issuer}authorize`,
        token_endpoint: `${issuer}oauth/token`,
        jwks_uri: `${issuer}.well-known/jwks.json`,
        ...(opts.endSession ? { end_session_endpoint: `${issuer}oidc/logout` } : {}),
      });
    }
    if (url.pathname === "/.well-known/jwks.json") return send(200, { keys: [jwk] });
    if (url.pathname === "/oauth/token" && req.method === "POST") {
      mock.tokenRequests++;
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const form = new URLSearchParams(raw);
      const p = pending.get(form.get("code") ?? "");
      pending.delete(form.get("code") ?? ""); // codes are single-use
      const verifierOk = p && createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url") === p.challenge;
      if (
        !p ||
        form.get("grant_type") !== "authorization_code" ||
        form.get("client_id") !== clientId ||
        form.get("client_secret") !== clientSecret ||
        form.get("redirect_uri") !== p.redirectUri ||
        !verifierOk
      ) {
        return send(403, { error: "invalid_grant", error_description: "Invalid authorization code" });
      }
      const t = mock.tamper;
      mock.tamper = null;
      const now = Math.floor(Date.now() / 1000);
      const claims: Record<string, unknown> = {
        nonce: t === "nonce" ? "not-the-nonce" : p.nonce,
        email: p.user.email,
        email_verified: p.user.email_verified,
        ...(p.user.amr ? { amr: p.user.amr } : {}),
      };
      let idToken: string;
      if (t === "alg_none") {
        const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
        idToken = `${enc({ alg: "none", typ: "JWT" })}.${enc({ ...claims, sub: p.user.sub, iss: issuer, aud: clientId, iat: now, exp: now + 3600 })}.`;
      } else {
        idToken = await new SignJWT(claims)
          .setProtectedHeader({ alg: "RS256", kid: "k1" })
          .setSubject(p.user.sub)
          .setIssuer(t === "issuer" ? "https://attacker.example/" : issuer)
          .setAudience(t === "audience" ? "someone-else" : clientId)
          .setIssuedAt(t === "expired" ? now - 7200 : now)
          .setExpirationTime(t === "expired" ? now - 3600 : now + 3600)
          .sign((t === "signature" ? other.privateKey : privateKey) as CryptoKey);
      }
      return send(200, { access_token: "unused", id_token: idToken, token_type: "Bearer", expires_in: 3600 });
    }
    send(404, { error: "not_found" });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  issuer = `http://127.0.0.1:${port}/`;

  const mock: MockOidc = {
    issuer,
    clientId,
    clientSecret,
    lastAuthorize: null,
    tokenRequests: 0,
    tamper: null,
    authorize(authorizationUrl, user) {
      const u = new URL(authorizationUrl);
      if (`${u.origin}${u.pathname}` !== `${issuer}authorize`) throw new Error(`unexpected authorize URL ${u.origin}${u.pathname}`);
      const q = u.searchParams;
      mock.lastAuthorize = q;
      if (q.get("response_type") !== "code" || q.get("code_challenge_method") !== "S256" || q.get("client_id") !== clientId) {
        throw new Error("bad authorization request");
      }
      const code = randomBytes(16).toString("hex");
      pending.set(code, { user, clientId, redirectUri: q.get("redirect_uri")!, nonce: q.get("nonce")!, challenge: q.get("code_challenge")! });
      const cb = new URL(q.get("redirect_uri")!);
      if (cb.toString() !== opts.callbackUrl) throw new Error("redirect_uri is not the registered callback");
      cb.searchParams.set("code", code);
      cb.searchParams.set("state", q.get("state")!);
      return cb.toString();
    },
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
  return mock;
}
