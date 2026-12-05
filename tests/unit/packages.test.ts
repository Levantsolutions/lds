/**
 * The two downloads, built as they ship, read back with an independent ZIP
 * reader: the right files, intact, with manifests the apps accept.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { inflateRawSync, crc32 } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

let out: string;
let addon: Map<string, Buffer>;
let vsix: Map<string, Buffer>;
// @ts-expect-error plain ES modules without types
const addonMod = await import("../../scripts/build-addon.mjs");
// @ts-expect-error plain ES modules without types
const extMod = await import("../../scripts/build-extension.mjs");

/** Reads every file from a ZIP through its central directory, checking each checksum. */
function unzip(file: string): Map<string, Buffer> {
  const b = fs.readFileSync(file);
  const end = b.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = b.readUInt16LE(end + 10);
  let p = b.readUInt32LE(end + 16);
  const files = new Map<string, Buffer>();
  for (let i = 0; i < count; i++) {
    expect(b.readUInt32LE(p)).toBe(0x02014b50);
    const method = b.readUInt16LE(p + 10);
    const crc = b.readUInt32LE(p + 16);
    const size = b.readUInt32LE(p + 20);
    const nameLen = b.readUInt16LE(p + 28);
    const extraLen = b.readUInt16LE(p + 30);
    const commentLen = b.readUInt16LE(p + 32);
    const local = b.readUInt32LE(p + 42);
    const name = b.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    const start = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
    const raw = b.subarray(start, start + size);
    const data = method === 8 ? inflateRawSync(raw) : raw;
    expect(crc32(data) >>> 0, name).toBe(crc);
    files.set(name, data);
    p += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

beforeAll(async () => {
  out = fs.mkdtempSync(path.join(os.tmpdir(), "lu-pkg-"));
  addon = unzip(await addonMod.buildAddon({ outDir: out, site: "https://lessusage.test", version: "1.2.3" }));
  vsix = unzip(await extMod.buildExtension({ outDir: out, site: "https://lessusage.test", version: "1.2.3" }));
}, 120_000);
afterAll(() => fs.rmSync(out, { recursive: true, force: true }));

describe("downloads", () => {
  it("the Claude desktop add-on holds its manifest, icon, server and the program for other apps", () => {
    expect([...addon.keys()].sort()).toEqual(["icon.png", "manifest.json", "server/index.js", "server/lessusage-agent.js"]);
    const m = JSON.parse(addon.get("manifest.json")!.toString());
    expect(addonMod.manifestProblems(m)).toEqual([]);
    expect(m).toMatchObject({ manifest_version: "0.3", name: "less-usage", version: "1.2.3", homepage: "https://lessusage.test" });
    expect(addon.get("server/index.js")!.toString()).toContain("https://lessusage.test");
    expect(addon.get("icon.png")!.subarray(1, 4).toString()).toBe("PNG");
  });

  it("the editor extension is laid out as VS Code expects", () => {
    expect([...vsix.keys()].sort()).toEqual(
      [
        "[Content_Types].xml",
        "extension.vsixmanifest",
        "extension/LICENSE.txt",
        "extension/dist/extension.js",
        "extension/dist/lessusage-agent.js",
        "extension/dist/uninstall.js",
        "extension/icon.png",
        "extension/package.json",
        "extension/readme.md",
      ].sort(),
    );
    const m = JSON.parse(vsix.get("extension/package.json")!.toString());
    expect(extMod.extensionProblems(m)).toEqual([]);
    expect(m).toMatchObject({ name: "less-usage", publisher: "lessusage", version: "1.2.3", main: "./dist/extension.js" });
    const manifest = vsix.get("extension.vsixmanifest")!.toString();
    expect(manifest).toContain('<Identity Language="en-US" Id="less-usage" Version="1.2.3" Publisher="lessusage" />');
    expect(manifest).toContain('<Property Id="Microsoft.VisualStudio.Code.Engine" Value="^1.90.0" />');
    expect(manifest).toContain('<Property Id="Microsoft.VisualStudio.Code.ExtensionKind" Value="ui" />');
    // The extension itself loads only the editor's API; everything else is bundled in.
    expect(vsix.get("extension/dist/extension.js")!.toString()).toMatch(/require\("vscode"\)/);
  });

  it("the manifest checks catch what the apps would refuse", () => {
    const good = addonMod.addonManifest("https://x.test", "1.0.0");
    expect(addonMod.manifestProblems(good)).toEqual([]);
    expect(addonMod.manifestProblems({ ...good, manifest_version: "0.2", version: "1.0", server: { type: "python" } })).toEqual(
      expect.arrayContaining(["manifest_version must be 0.3", "version must be semantic (1.2.3)", "server.type must be node"]),
    );
    const ext = JSON.parse(fs.readFileSync("client/vscode/manifest.json", "utf8"));
    expect(extMod.extensionProblems({ ...ext, version: "1.0.0" })).toEqual([]);
    expect(extMod.extensionProblems({ ...ext, version: "1.0.0", activationEvents: ["*"], publisher: "" })).toEqual(
      expect.arrayContaining(["publisher is required", "activation on every event (*) is not allowed"]),
    );
  });
});
