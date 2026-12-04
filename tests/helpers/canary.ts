/** Unique marker strings for the zero-retention tests, and every encoding of one that could reach a log or a table. */
import { randomBytes } from "node:crypto";

export function canary(label: string): string {
  return `LUCANARY${label}${randomBytes(12).toString("hex")}`;
}

/** Every encoding of `secret` that could plausibly reach a log. */
export function variants(secret: string): string[] {
  const out = new Set<string>([secret, JSON.stringify(secret).slice(1, -1), encodeURIComponent(secret), Buffer.from(secret).toString("hex")]);
  // base64 of a substring depends on its byte offset in the surrounding data; cover all three.
  for (const pad of ["", "a", "ab"]) {
    const b64 = Buffer.from(pad + secret).toString("base64");
    const skip = pad.length === 0 ? 0 : 4; // drop the chunk mixed with the padding bytes
    out.add(b64.slice(skip, b64.length - 4)); // and the tail chunk, which can mix with what follows
  }
  return [...out].filter((v) => v.length >= 16);
}
