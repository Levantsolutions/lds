#!/usr/bin/env node
// Builds the Claude desktop add-on (dist/downloads/less-usage.mcpb).
//
// The server is bundled into one file, so the add-on needs nothing but the
// Node that ships with Claude desktop. The site address is fixed at build time
// (LESSUSAGE_SITE_URL, else Netlify's URL), so customers never type one.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { buildProgram } from "./build-extension.mjs";
import { filesIn, writeZip } from "./zip.mjs";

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
    ["less_usage_other_apps", "See or turn off Less Usage in Claude Code, Codex and Gemini CLI on this computer."],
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
      mcp_config: {
        command: "node",
        args: ["${__dirname}/server/index.js", "${user_config.allowed_folders}"],
        env: { LESSUSAGE_PROVIDER_KEY: "${user_config.provider_key}" },
      },
    },
    tools: tools.map(([name, description]) => ({ name, description })),
    keywords: ["files", "tokens", "usage", "code"],
    privacy_policies: [`${site}/privacy.html`],
    compatibility: { platforms: ["darwin", "win32", "linux"], runtimes: { node: ">=18.0.0" } },
    user_config: {
      allowed_folders: {
        type: "directory",
        title: "Project folders Less Usage may read",
        description: "Pick only the project folders you want Claude to ask about (not your whole home folder). Less Usage reads inside them only when Claude asks, never password or key files.",
        multiple: true,
        required: true,
      },
      provider_key: {
        type: "string",
        title: "Your own AI provider key (optional)",
        description:
          "Leave empty to pay for the AI work from your Less Usage prepaid credit. Or paste an Anthropic, OpenAI or Google (Gemini) API key: files then go straight from this computer to that provider, which bills you, and Less Usage never sees them.",
        sensitive: true,
        required: false,
      },
    },
  };
}

/**
 * The checks Claude desktop makes before installing (MCPB manifest 0.3): the
 * required fields, and that the files the manifest names are in the package.
 * Returns the problems found; empty means valid.
 */
export function manifestProblems(m, dir) {
  const problems = [];
  const need = (ok, what) => ok || problems.push(what);
  need(m.manifest_version === "0.3", "manifest_version must be 0.3");
  need(typeof m.name === "string" && /^[a-z0-9-]+$/.test(m.name), "name must be lowercase letters, digits and dashes");
  need(typeof m.version === "string" && /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(m.version), "version must be semantic (1.2.3)");
  need(typeof m.description === "string" && m.description.length > 0, "description is required");
  need(typeof m.author?.name === "string" && m.author.name.length > 0, "author.name is required");
  need(m.server?.type === "node", "server.type must be node");
  need(typeof m.server?.entry_point === "string", "server.entry_point is required");
  need(typeof m.server?.mcp_config?.command === "string" && Array.isArray(m.server?.mcp_config?.args), "server.mcp_config needs command and args");
  for (const t of m.tools ?? []) need(typeof t.name === "string" && typeof t.description === "string", "each tool needs a name and description");
  for (const [k, f] of Object.entries(m.user_config ?? {})) {
    need(["string", "number", "boolean", "directory", "file"].includes(f.type), `user_config.${k}.type is not a known type`);
    need(typeof f.title === "string" && typeof f.description === "string", `user_config.${k} needs a title and description`);
  }
  for (const p of m.compatibility?.platforms ?? []) need(["darwin", "win32", "linux"].includes(p), `unknown platform ${p}`);
  if (dir) {
    need(existsSync(join(dir, m.server?.entry_point ?? "")), "the server entry point file is missing");
    if (m.icon) need(existsSync(join(dir, m.icon)), "the icon file is missing");
  }
  return problems;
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
    // The program Claude Code and other apps run, installed by the add-on when the customer ticks them on the Allow page.
    await buildProgram(join(stage, "server/lessusage-agent.js"), { site: siteUrl, version });
    copyFileSync(join(ROOT, "client/claude-desktop/icon.png"), join(stage, "icon.png"));
    const manifest = addonManifest(siteUrl, version);
    writeFileSync(join(stage, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
    const problems = manifestProblems(manifest, stage);
    if (problems.length) throw new Error(`Add-on manifest is invalid: ${problems.join("; ")}`);
    // Nothing secret may ship inside the add-on.
    execFileSync(process.execPath, [join(ROOT, "scripts/scan-secrets.mjs"), stage], { stdio: "inherit" });
    mkdirSync(outDir, { recursive: true });
    const out = join(outDir, ADDON_FILE);
    rmSync(out, { force: true });
    writeZip(out, filesIn(stage));
    return out;
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = await buildAddon();
  console.log(`Add-on built: ${out}`);
}
