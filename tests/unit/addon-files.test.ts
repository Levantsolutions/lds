/**
 * The add-on reads only what the customer allowed: inside the chosen folders,
 * never secrets, never binary files, within the per-question limits.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FileError, Folders, MAX_FILES, collect, countLines, isSecretPath, walk } from "../../client/node/src/files";

let root: string;
let project: string;
let outside: string;

beforeAll(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lu-files-")));
  project = path.join(root, "project");
  outside = path.join(root, "outside");
  fs.mkdirSync(path.join(project, "src"), { recursive: true });
  fs.mkdirSync(path.join(project, "node_modules/x"), { recursive: true });
  fs.mkdirSync(path.join(project, ".ssh"), { recursive: true });
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(project, "src/a.ts"), "export const a = 1;\n");
  fs.writeFileSync(path.join(project, "src/b.ts"), "export const b = 2;\nexport const c = 3;\n");
  fs.writeFileSync(path.join(project, "src/logo.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 1]));
  fs.writeFileSync(path.join(project, ".env"), "SECRET=1\n");
  fs.writeFileSync(path.join(project, "server.pem"), "-----BEGIN-----\n");
  fs.writeFileSync(path.join(project, ".ssh/id_ed25519"), "key\n");
  fs.writeFileSync(path.join(project, "node_modules/x/index.js"), "module.exports = 1;\n");
  fs.writeFileSync(path.join(outside, "private.txt"), "not yours\n");
  fs.symlinkSync(outside, path.join(project, "escape"));
  fs.symlinkSync(path.join(outside, "private.txt"), path.join(project, "src/link.txt"));
});

afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

describe("add-on file access", () => {
  it("resolves paths inside the allowed folders only, following symlinks to where they really point", () => {
    const f = new Folders([project]);
    expect(f.resolve(path.join(project, "src/a.ts"))).toBe(path.join(project, "src/a.ts"));
    expect(f.resolve("src/a.ts")).toBe(path.join(project, "src/a.ts"));
    expect(() => f.resolve(path.join(outside, "private.txt"))).toThrow(/outside the folders/);
    expect(() => f.resolve(path.join(project, "../outside/private.txt"))).toThrow(/outside the folders/);
    expect(() => f.resolve(path.join(project, "escape/private.txt"))).toThrow(/outside the folders/);
    expect(() => f.resolve(path.join(project, "src/link.txt"))).toThrow(/outside the folders/);
    expect(() => f.resolve(path.join(project, "missing.ts"))).toThrow(/doesn't exist/);
    // A sibling folder whose name starts the same isn't inside.
    fs.mkdirSync(`${project}-other`, { recursive: true });
    expect(() => f.resolve(`${project}-other`)).toThrow(/outside the folders/);
  });

  it("never reads files that usually hold passwords or keys", () => {
    const f = new Folders([project]);
    for (const p of [".env", "server.pem", ".ssh/id_ed25519"]) expect(() => f.resolve(path.join(project, p)), p).toThrow(FileError);
    expect(isSecretPath("/home/u/.aws/credentials")).toBe(true);
    expect(isSecretPath("/home/u/.config/gcloud/application_default_credentials.json")).toBe(true);
    expect(isSecretPath("/home/u/.config/lessusage/config")).toBe(true);
    expect(isSecretPath("/home/u/app/.env.production")).toBe(true);
    expect(isSecretPath("C:\\Users\\u\\.ssh\\id_rsa")).toBe(true);
    expect(isSecretPath("/home/u/app/src/env.ts")).toBe(false);
    expect(isSecretPath("/home/u/app/keyboard.ts")).toBe(false);
  });

  it("lists text files, skipping secrets, hidden and generated folders", () => {
    const { files } = walk(project, 8, 100);
    const names = files.map((x) => path.relative(project, x.abs)).sort();
    // Links are not followed when listing, so nothing outside can sneak in.
    expect(names).toEqual(["src/a.ts", "src/b.ts", "src/logo.png"]);
  });

  it("collects folders without binary or outside files, and refuses a named binary file", () => {
    const f = new Folders([project]);
    const got = collect(f, [path.join(project, "src")]);
    expect(got.map((x) => path.basename(x.abs)).sort()).toEqual(["a.ts", "b.ts"]);
    expect(got.find((x) => x.abs.endsWith("b.ts"))!.lines).toBe(2);
    expect(() => collect(f, [path.join(project, "src/logo.png")])).toThrow(/isn't a text file/);
  });

  it("stops at the per-question file limit", () => {
    const many = path.join(root, "many");
    fs.mkdirSync(many);
    for (let i = 0; i <= MAX_FILES; i++) fs.writeFileSync(path.join(many, `f${String(i).padStart(3, "0")}.txt`), `line ${i}\n`);
    expect(() => collect(new Folders([many]), [many])).toThrow(/more than 64 files/);
  });

  it("with no usable folder, says how to pick one", () => {
    expect(() => new Folders([path.join(root, "gone")]).resolve("/x")).toThrow(/pick the folders/);
  });

  it("counts lines the way editors do", () => {
    expect(countLines("")).toBe(0);
    expect(countLines("a")).toBe(1);
    expect(countLines("a\n")).toBe(1);
    expect(countLines("a\nb")).toBe(2);
  });
});
