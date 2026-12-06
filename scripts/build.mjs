#!/usr/bin/env node
// Builds the static site into dist/ (the Netlify publish directory), then
// scans everything that will be public for secrets.
import { execFileSync } from "node:child_process";
import { buildAddon } from "./build-addon.mjs";
import { buildCli } from "./build-cli.mjs";
import { buildExtension } from "./build-extension.mjs";
import { buildSite } from "./build-site.mjs";

await buildSite({ minify: true });
await buildAddon();
await buildExtension();
buildCli();
execFileSync(process.execPath, ["scripts/scan-secrets.mjs", "dist", "client"], { stdio: "inherit" });
console.log("Build complete: dist/");
