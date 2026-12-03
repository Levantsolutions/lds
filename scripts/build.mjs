#!/usr/bin/env node
// Builds the static site into dist/ (the Netlify publish directory), then
// scans everything that will be public for secrets.
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";

rmSync("dist", { recursive: true, force: true });
mkdirSync("dist", { recursive: true });
if (existsSync("site")) cpSync("site", "dist", { recursive: true });

execFileSync(process.execPath, ["scripts/scan-secrets.mjs", "dist", "client"], { stdio: "inherit" });
console.log("Build complete: dist/");
