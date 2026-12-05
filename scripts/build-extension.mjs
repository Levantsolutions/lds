#!/usr/bin/env node
// Builds the editor extension (dist/downloads/less-usage.vsix) for VS Code,
// Grok Build (Cursor) and Devin Desktop (Windsurf).
//
// Three bundles, each one file with nothing to install: the extension, the
// Less Usage program it registers with each app, and the uninstall step. The
// site address is fixed at build time, like the Claude desktop add-on.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";

const ROOT = new URL("..", import.meta.url).pathname;
const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));

export const EXTENSION_FILE = "less-usage.vsix";
export const PROGRAM_BUNDLE = "lessusage-agent.js";

/** Bundles the Less Usage program alone (also used by tests). */
export async function buildProgram(outfile, { site, version = pkg.version } = {}) {
  await build({
    entryPoints: [join(ROOT, "client/agent/main.ts")],
    outfile,
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node18",
    minify: true,
    legalComments: "none",
    define: { __LU_SITE__: JSON.stringify(site), __LU_VERSION__: JSON.stringify(version) },
    logLevel: "warning",
  });
}

export async function buildExtension({ outDir = join(ROOT, "dist/downloads"), site, version = pkg.version } = {}) {
  const siteUrl = (site || process.env.LESSUSAGE_SITE_URL || process.env.URL || "https://lessusage.netlify.app").replace(/\/+$/, "");
  const stage = mkdtempSync(join(tmpdir(), "lu-vsix-"));
  try {
    const common = {
      bundle: true,
      platform: "node",
      format: "cjs",
      target: "node18",
      minify: true,
      legalComments: "none",
      define: { __LU_SITE__: JSON.stringify(siteUrl), __LU_VERSION__: JSON.stringify(version) },
      logLevel: "warning",
    };
    await build({ ...common, entryPoints: [join(ROOT, "client/vscode/src/extension.ts")], outfile: join(stage, "dist/extension.js"), external: ["vscode"] });
    await build({ ...common, entryPoints: [join(ROOT, "client/vscode/src/uninstall.ts")], outfile: join(stage, "dist/uninstall.js") });
    await buildProgram(join(stage, "dist", PROGRAM_BUNDLE), { site: siteUrl, version });

    const manifest = JSON.parse(readFileSync(join(ROOT, "client/vscode/manifest.json"), "utf8"));
    manifest.version = version;
    manifest.homepage = siteUrl;
    writeFileSync(join(stage, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
    copyFileSync(join(ROOT, "client/vscode/README.md"), join(stage, "README.md"));
    copyFileSync(join(ROOT, "client/plugin/LICENSE"), join(stage, "LICENSE"));
    copyFileSync(join(ROOT, "client/claude-desktop/icon.png"), join(stage, "icon.png"));
    writeFileSync(join(stage, ".vscodeignore"), "*.tmp\n");

    // Nothing secret may ship inside the extension.
    execFileSync(process.execPath, [join(ROOT, "scripts/scan-secrets.mjs"), stage], { stdio: "inherit" });
    mkdirSync(outDir, { recursive: true });
    const out = join(outDir, EXTENSION_FILE);
    rmSync(out, { force: true });
    const vsce = join(ROOT, "node_modules/@vscode/vsce/vsce");
    execFileSync(process.execPath, [vsce, "package", "--no-dependencies", "--allow-missing-repository", "--out", out], { cwd: stage, stdio: "ignore" });
    return out;
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = await buildExtension();
  console.log(`Extension built: ${out}`);
}
