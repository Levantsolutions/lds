import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** Sessions last 14 days, then the customer signs in again. */
export const SESSION_DAYS = 14;
const COOKIE = "shop_session";

export interface Session {
  userId: string;
  issuedAt: number;
  nonce: string;
}

function sign(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

/** Makes the cookie value for a signed-in customer: payload.signature. */
export function createSessionCookie(userId: string, secret: string, now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ userId, issuedAt: now, nonce: randomBytes(8).toString("hex") })).toString("base64url");
  return `${COOKIE}=${payload}.${sign(payload, secret)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86_400}`;
}

/** Reads and checks the session cookie. Returns null when it is missing, forged or expired. */
export function readSession(cookieHeader: string | undefined, secret: string, now = Date.now()): Session | null {
  const raw = cookieHeader?.split(";").map((c) => c.trim()).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
  if (!raw) return null;
  const [payload, signature] = raw.split(".");
  if (!payload || !signature) return null;
  const expected = Buffer.from(sign(payload, secret));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  const session = JSON.parse(Buffer.from(payload, "base64url").toString()) as Session;
  if (now - session.issuedAt > SESSION_DAYS * 86_400_000) return null;
  return session;
}
