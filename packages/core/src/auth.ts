/**
 * Relay authentication.
 *
 * Phase 0: exactly one valid key, configured as its SHA-256 in
 * LESSUSAGE_PHASE0_KEY_SHA256, so the key itself never sits in server config.
 * Phase 1 replaces this with per-user keys in Postgres (HMAC-peppered hashes).
 */
import { createHash, timingSafeEqual } from "node:crypto";
import type { ModelChoice } from "./routing";

export interface AuthContext {
  keyId: string;
  userId: string | null;
  /** The account's AI model choice, when it has one. */
  choice?: ModelChoice | null;
}

export type Authenticator = (req: Request) => Promise<AuthContext | null>;

export function bearerToken(req: Request): string | null {
  const header = req.headers.get("authorization");
  if (!header) return null;
  const match = /^Bearer\s+([A-Za-z0-9_-]{16,200})$/.exec(header.trim());
  return match?.[1] ?? null;
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function phase0Authenticator(expectedSha256Hex: string | undefined): Authenticator {
  const expected = expectedSha256Hex && /^[0-9a-f]{64}$/.test(expectedSha256Hex) ? Buffer.from(expectedSha256Hex, "hex") : null;
  return async (req) => {
    if (!expected) return null;
    const token = bearerToken(req);
    if (!token) return null;
    const actual = Buffer.from(sha256Hex(token), "hex");
    return timingSafeEqual(actual, expected) ? { keyId: "phase0", userId: null } : null;
  };
}
