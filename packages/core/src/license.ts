/**
 * Self-host licences. A licence is `base64url(payload).base64url(signature)`,
 * signed with ECDSA P-256 (SHA-256, raw r||s). The payload says who it's for
 * and until when: {v, lic, sub, plan, iat, exp} (times in seconds).
 *
 * The signing key is derived from a server secret (LESSUSAGE_LICENSE_SECRET,
 * or the session secret when that isn't set), so no extra key has to be
 * created or stored. The public key is handed to the add-on with each licence.
 *
 * Honest limit: self-host has no server in the request path, so this check
 * runs on the customer's computer and someone determined can remove it. The
 * licence keeps honest use honest and lets the add-on keep working offline
 * until it expires.
 */
import { createECDH, createPrivateKey, createPublicKey, hkdfSync, randomUUID, sign, verify, type KeyObject } from "node:crypto";

export interface LicensePayload {
  v: 1;
  /** Licence id. */
  lic: string;
  /** The customer's user id. */
  sub: string;
  plan: "self_host";
  iat: number;
  exp: number;
}

export interface PublicJwk {
  kty: "EC";
  crv: "P-256";
  x: string;
  y: string;
}

export interface LicenseKeys {
  privateKey: KeyObject;
  publicJwk: PublicJwk;
}

/** Days a licence stays valid past the paid period, so a late renewal or a day offline doesn't stop work. */
export const GRACE_DAYS = 3;

// The order of the P-256 group.
const N = BigInt("0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551");

const b64u = (b: Buffer) => b.toString("base64url");

/** The signing key, derived from a server secret (hex, at least 32 bytes). Always the same for the same secret. */
export function licenseKeysFrom(secretHex: string): LicenseKeys {
  if (!/^[0-9a-f]{64,}$/i.test(secretHex)) throw new Error("licence secret must be at least 32 bytes of hex");
  const okm = Buffer.from(hkdfSync("sha256", Buffer.from(secretHex, "hex"), "lessusage", "license-signing-v1", 48));
  // 48 bytes reduced into [1, n-1]: an unbiased private scalar.
  const d = (BigInt(`0x${okm.toString("hex")}`) % (N - 1n)) + 1n;
  const dBuf = Buffer.from(d.toString(16).padStart(64, "0"), "hex");
  const ecdh = createECDH("prime256v1");
  ecdh.setPrivateKey(dBuf);
  const pub = ecdh.getPublicKey(); // 0x04 || x || y
  const publicJwk: PublicJwk = { kty: "EC", crv: "P-256", x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)) };
  const privateKey = createPrivateKey({ key: { ...publicJwk, d: b64u(dBuf) }, format: "jwk" });
  return { privateKey, publicJwk };
}

export function loadLicenseKeys(env: Record<string, string | undefined> = process.env): LicenseKeys | null {
  const secret = env.LESSUSAGE_LICENSE_SECRET?.trim() || env.LESSUSAGE_SESSION_SECRET?.trim();
  if (!secret) return null;
  try {
    return licenseKeysFrom(secret);
  } catch {
    return null;
  }
}

export function signLicense(keys: LicenseKeys, p: { sub: string; exp: Date; now?: Date; lic?: string }): { token: string; payload: LicensePayload } {
  const now = p.now ?? new Date();
  const payload: LicensePayload = { v: 1, lic: p.lic ?? randomUUID(), sub: p.sub, plan: "self_host", iat: Math.floor(now.getTime() / 1000), exp: Math.floor(p.exp.getTime() / 1000) };
  const body = b64u(Buffer.from(JSON.stringify(payload)));
  const sig = sign("sha256", Buffer.from(body), { key: keys.privateKey, dsaEncoding: "ieee-p1363" });
  return { token: `${body}.${b64u(sig)}`, payload };
}

/** The payload when the signature is good and the licence hasn't expired; otherwise null. */
export function verifyLicense(publicJwk: PublicJwk, token: string, now: Date = new Date()): LicensePayload | null {
  try {
    const m = /^([A-Za-z0-9_-]{20,2000})\.([A-Za-z0-9_-]{80,90})$/.exec(token);
    if (!m) return null;
    const key = createPublicKey({ key: { kty: "EC", crv: "P-256", x: publicJwk.x, y: publicJwk.y }, format: "jwk" });
    if (!verify("sha256", Buffer.from(m[1]!), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(m[2]!, "base64url"))) return null;
    const p = JSON.parse(Buffer.from(m[1]!, "base64url").toString("utf8")) as LicensePayload;
    if (p.v !== 1 || p.plan !== "self_host" || typeof p.exp !== "number" || typeof p.sub !== "string") return null;
    return p.exp * 1000 > now.getTime() ? p : null;
  } catch {
    return null;
  }
}
