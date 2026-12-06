import { describe, expect, it } from "vitest";
import { base32, hotp, otpauthUri, verifyTotp } from "../../packages/core/src/totp";

// RFC 6238 appendix B, SHA-1 secret "12345678901234567890", 8 digits → last 6 for our 6-digit codes.
const SECRET = Buffer.from("12345678901234567890");

describe("authenticator codes", () => {
  it("match the RFC 6238 test values", () => {
    expect(hotp(SECRET, Math.floor(59 / 30), 8)).toBe("94287082");
    expect(hotp(SECRET, Math.floor(1111111109 / 30), 8)).toBe("07081804");
    expect(hotp(SECRET, Math.floor(1234567890 / 30), 8)).toBe("89005924");
    expect(hotp(SECRET, Math.floor(2000000000 / 30), 8)).toBe("69279037");
  });

  it("accept one step of clock drift either way, and never a used step", () => {
    const now = 1_234_567_890_000;
    const step = Math.floor(now / 30_000);
    expect(verifyTotp(SECRET, hotp(SECRET, step), { nowMs: now })).toBe(step);
    expect(verifyTotp(SECRET, hotp(SECRET, step - 1), { nowMs: now })).toBe(step - 1);
    expect(verifyTotp(SECRET, hotp(SECRET, step + 1), { nowMs: now })).toBe(step + 1);
    expect(verifyTotp(SECRET, hotp(SECRET, step - 2), { nowMs: now })).toBeNull();
    expect(verifyTotp(SECRET, hotp(SECRET, step), { nowMs: now, lastStep: step })).toBeNull();
    expect(verifyTotp(SECRET, "12345", { nowMs: now })).toBeNull();
    expect(verifyTotp(SECRET, "abcdef", { nowMs: now })).toBeNull();
  });

  it("encode the setup key and link the way authenticator apps expect", () => {
    expect(base32(SECRET)).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
    expect(otpauthUri(SECRET, "owner@example.test", "Less Usage")).toBe(
      "otpauth://totp/Less%20Usage%3Aowner%40example.test?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Less+Usage&algorithm=SHA1&digits=6&period=30",
    );
  });
});
