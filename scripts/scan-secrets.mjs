#!/usr/bin/env node
// Fails the build if any file that will be shipped publicly looks like it
// contains a secret. Run against dist/ (the Netlify publish directory) and the
// client bundle. This is the automated half of "no secrets in any
// client-shipped file"; code review is the other half.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const PATTERNS = [
  ["Stripe secret key", /\b[sr]k_(live|test)_[0-9A-Za-z]{10,}/],
  ["Stripe webhook secret", /\bwhsec_[0-9A-Za-z]{10,}/],
  ["Anthropic API key", /\bsk-ant-[0-9A-Za-z_-]{10,}/],
  ["OpenAI API key", /\bsk-(proj-)?[0-9A-Za-z]{32,}/],
  ["Google API key", /\bAIza[0-9A-Za-z_-]{35}/],
  ["Private key block", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["Database URL with password", /postgres(ql)?:\/\/[^\s'"/:]+:[^\s'"@]+@/],
  ["Less Usage API key", /\blu_(live|test|dev)_[0-9A-Za-z]{30,}/],
  ["Auth0 client secret assignment", /AUTH0_CLIENT_SECRET\s*[:=]\s*["']?[0-9A-Za-z_-]{20,}/],
];

const roots = process.argv.slice(2);
if (roots.length === 0) {
  console.error("usage: scan-secrets.mjs <dir> [dir...]");
  process.exit(2);
}

const findings = [];
function walk(path) {
  const st = statSync(path);
  if (st.isDirectory()) {
    for (const entry of readdirSync(path)) walk(join(path, entry));
    return;
  }
  if (st.size > 20 * 1024 * 1024) return;
  const text = readFileSync(path, "latin1");
  for (const [label, re] of PATTERNS) {
    if (re.test(text)) findings.push(`${relative(process.cwd(), path)}: ${label}`);
  }
}
for (const root of roots) walk(root);

if (findings.length > 0) {
  console.error("Refusing to ship: possible secrets found in public files:");
  for (const f of findings) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(`Secret scan passed (${roots.join(", ")}).`);
