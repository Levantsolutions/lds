#!/usr/bin/env node
// Phase 0 only: mint one relay API key. Prints the key (give it to the client)
// and its SHA-256 (put that, never the key, in LESSUSAGE_PHASE0_KEY_SHA256).
import { createHash, randomBytes } from "node:crypto";

const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
// Rejection sampling: bytes >= 248 are discarded so every character is uniform.
let body = "";
while (body.length < 40) {
  for (const b of randomBytes(64)) {
    if (b < 248 && body.length < 40) body += alphabet[b % 62];
  }
}
const key = `lu_dev_${body}`;
const sha = createHash("sha256").update(key).digest("hex");
process.stdout.write(`LESSUSAGE_API_KEY=${key}\nLESSUSAGE_PHASE0_KEY_SHA256=${sha}\n`);
