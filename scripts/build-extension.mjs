#!/usr/bin/env node
// Builds the editor extension (dist/downloads/less-usage.vsix) for VS Code,
// Grok Build (Cursor) and Devin Desktop (Windsurf).
//
// Three bundles, each one file with nothing to install: the extension, the
// Less Usage program it registers with each app, and the uninstall step. The
// site address is fixed at build time, like the Claude desktop add-on.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { filesIn, writeZip } from "./zip.mjs";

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

const xml = (v) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]);

/** What VS Code and the extension stores check in package.json before installing. Empty means valid. */
export function extensionProblems(m, dir) {
  const problems = [];
  const need = (ok, what) => ok || problems.push(what);
  need(typeof m.name === "string" && /^[a-z0-9][a-z0-9-]*$/.test(m.name), "name must be lowercase letters, digits and dashes");
  need(typeof m.publisher === "string" && /^[a-z0-9][a-z0-9-]*$/i.test(m.publisher), "publisher is required");
  need(typeof m.version === "string" && /^\d+\.\d+\.\d+$/.test(m.version), "version must be 1.2.3");
  need(typeof m.engines?.vscode === "string" && /^\^?\d+\.\d+\.\d+$/.test(m.engines.vscode), "engines.vscode is required");
  need(typeof m.main === "string", "main is required");
  need(!(m.activationEvents ?? []).includes("*"), "activation on every event (*) is not allowed");
  for (const c of m.contributes?.commands ?? []) need(typeof c.command === "string" && typeof c.title === "string", "each command needs an id and a title");
  if (dir) {
    need(existsSync(join(dir, m.main ?? "")), "the main file is missing");
    if (m.icon) need(existsSync(join(dir, m.icon)), "the icon file is missing");
  }
  return problems;
}

/** The two files that make a .vsix an extension package, as VS Code's packager writes them. */
function vsixManifest(m) {
  const prop = (id, value) => `<Property Id="${id}" Value="${xml(value)}" />`;
  return `<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011" xmlns:d="http://schemas.microsoft.com/developer/vsx-schema-design/2011">
  <Metadata>
    <Identity Language="en-US" Id="${xml(m.name)}" Version="${xml(m.version)}" Publisher="${xml(m.publisher)}" />
    <DisplayName>${xml(m.displayName)}</DisplayName>
    <Description xml:space="preserve">${xml(m.description)}</Description>
    <Tags>${xml((m.keywords ?? []).join(","))}</Tags>
    <Categories>${xml((m.categories ?? []).join(","))}</Categories>
    <GalleryFlags>Public</GalleryFlags>
    <Properties>
      ${[
        prop("Microsoft.VisualStudio.Code.Engine", m.engines.vscode),
        prop("Microsoft.VisualStudio.Code.ExtensionDependencies", ""),
        prop("Microsoft.VisualStudio.Code.ExtensionPack", ""),
        prop("Microsoft.VisualStudio.Code.ExtensionKind", (m.extensionKind ?? ["workspace"]).join(",")),
        prop("Microsoft.VisualStudio.Code.LocalizedLanguages", ""),
        prop("Microsoft.VisualStudio.Code.EnabledApiProposals", ""),
        prop("Microsoft.VisualStudio.Code.ExecutesCode", "true"),
        prop("Microsoft.VisualStudio.Services.Links.Learn", m.homepage ?? ""),
        prop("Microsoft.VisualStudio.Services.GitHubFlavoredMarkdown", "true"),
        prop("Microsoft.VisualStudio.Services.Content.Pricing", "Free"),
      ].join("\n      ")}
    </Properties>
    <License>extension/LICENSE.txt</License>
    <Icon>extension/icon.png</Icon>
  </Metadata>
  <Installation>
    <InstallationTarget Id="Microsoft.VisualStudio.Code"/>
  </Installation>
  <Dependencies/>
  <Assets>
    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true" />
    <Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/readme.md" Addressable="true" />
    <Asset Type="Microsoft.VisualStudio.Services.Content.License" Path="extension/LICENSE.txt" Addressable="true" />
    <Asset Type="Microsoft.VisualStudio.Services.Icons.Default" Path="extension/icon.png" Addressable="true" />
  </Assets>
</PackageManifest>
`;
}

const CONTENT_TYPES = `<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${[
  [".js", "application/javascript"],
  [".json", "application/json"],
  [".md", "text/markdown"],
  [".png", "image/png"],
  [".txt", "text/plain"],
  [".vsixmanifest", "text/xml"],
]
  .map(([e, t]) => `<Default Extension="${e}" ContentType="${t}"/>`)
  .join("")}</Types>
`;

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
    copyFileSync(join(ROOT, "client/vscode/README.md"), join(stage, "readme.md"));
    copyFileSync(join(ROOT, "client/plugin/LICENSE"), join(stage, "LICENSE.txt"));
    copyFileSync(join(ROOT, "client/claude-desktop/icon.png"), join(stage, "icon.png"));
    const problems = extensionProblems(manifest, stage);
    if (problems.length) throw new Error(`Extension manifest is invalid: ${problems.join("; ")}`);

    // Nothing secret may ship inside the extension.
    execFileSync(process.execPath, [join(ROOT, "scripts/scan-secrets.mjs"), stage], { stdio: "inherit" });
    mkdirSync(outDir, { recursive: true });
    const out = join(outDir, EXTENSION_FILE);
    rmSync(out, { force: true });
    writeZip(out, [
      { name: "extension.vsixmanifest", data: vsixManifest(manifest) },
      { name: "[Content_Types].xml", data: CONTENT_TYPES },
      ...filesIn(stage).map((f) => ({ name: `extension/${f.name}`, data: f.data })),
    ]);
    return out;
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = await buildExtension();
  console.log(`Extension built: ${out}`);
}
