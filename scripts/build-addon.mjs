#!/usr/bin/env node
// Builds the Claude desktop add-on (dist/downloads/less-usage.mcpb).
//
// The server is bundled into one file, so the add-on needs nothing but the
// Node that ships with Claude desktop. The site address is fixed at build time
// (LESSUSAGE_SITE_URL, else Netlify's URL), so customers never type one.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";

const ROOT = new URL("..", import.meta.url).pathname;
const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));

export const ADDON_FILE = "less-usage.mcpb";

export function addonManifest(site, version) {
  const tools = [
    ["list_files", "List the files in a folder on this computer, with line counts. Free."],
    ["ask_about_files", "Answer a question about files or folders: a cheaper model reads them and only the answer comes back."],
    ["read_lines", "Show exact lines of a text file, up to 400 at a time. Free."],
    ["write_file", "Create a new file in the style of existing ones, checked before it's saved."],
    ["less_usage_status", "Check that Less Usage is connected on this computer."],
  ];
  return {
    manifest_version: "0.3",
    name: "less-usage",
    display_name: "Less Usage",
    version,
    description: "Keeps big files out of your Claude chats: a cheaper model reads them and Claude gets only the answer.",
    long_description:
      "When Claude needs to understand large files on your computer, Less Usage has a cheaper AI model read them and sends Claude just the answer, " +
      "with file and line numbers. Your chats stay short, so you use less of your Claude plan.\n\n" +
      "Less Usage reads only inside the folders you choose below, never files that usually hold passwords or keys, and only when Claude asks it to. " +
      "Files go over an encrypted connection to the AI model you picked in your Less Usage account, and Less Usage keeps no copy.\n\n" +
      "After you install it, your browser opens once: click Allow to connect it to your Less Usage account. There's nothing to copy or type.",
    author: { name: "Less Usage", url: site },
    homepage: site,
    support: `${site}/app/`,
    icon: "icon.png",
    server: {
      type: "node",
      entry_point: "server/index.js",
      mcp_config: { command: "node", args: ["${__dirname}/server/index.js", "${user_config.allowed_folders}"] },
    },
    tools: tools.map(([name, description]) => ({ name, description })),
    keywords: ["files", "tokens", "usage", "code"],
    privacy_policies: [`${site}/privacy.html`],
    compatibility: { platforms: ["darwin", "win32", "linux"], runtimes: { node: ">=18.0.0" } },
    user_config: {
      allowed_folders: {
        type: "directory",
        title: "Folders Less Usage may read",
        description: "Less Usage only reads files inside these folders, and only when Claude asks it about them.",
        multiple: true,
        required: true,
        default: ["${HOME}"],
      },
    },
  };
}

/** Builds the add-on into `outDir` and returns its path. */
export async function buildAddon({ outDir = join(ROOT, "dist/downloads"), site, version = pkg.version } = {}) {
  const siteUrl = (site || process.env.LESSUSAGE_SITE_URL || process.env.URL || "https://lessusage.netlify.app").replace(/\/+$/, "");
  const stage = mkdtempSync(join(tmpdir(), "lu-addon-"));
  try {
    mkdirSync(join(stage, "server"), { recursive: true });
    await build({
      entryPoints: [join(ROOT, "client/claude-desktop/server.ts")],
      outfile: join(stage, "server/index.js"),
      bundle: true,
      platform: "node",
      format: "cjs",
      target: "node18",
      minify: true,
      legalComments: "none",
      define: { __LU_SITE__: JSON.stringify(siteUrl), __LU_VERSION__: JSON.stringify(version) },
      logLevel: "warning",
    });
    copyFileSync(join(ROOT, "client/claude-desktop/icon.png"), join(stage, "icon.png"));
    writeFileSync(join(stage, "manifest.json"), `${JSON.stringify(addonManifest(siteUrl, version), null, 2)}\n`);
    // Nothing secret may ship inside the add-on.
    execFileSync(process.execPath, [join(ROOT, "scripts/scan-secrets.mjs"), stage], { stdio: "inherit" });
    mkdirSync(outDir, { recursive: true });
    const out = join(outDir, ADDON_FILE);
    rmSync(out, { force: true });
    const cli = join(ROOT, "node_modules/@anthropic-ai/mcpb/dist/cli/cli.js");
    execFileSync(process.execPath, [cli, "pack", stage, out], { stdio: "ignore" });
    return out;
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = await buildAddon();
  console.log(`Add-on built: ${out}`);
}
