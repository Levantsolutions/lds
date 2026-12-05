/**
 * The large-file guard: blocks only whole reads of large text files, and
 * steps aside whenever blocking would get in the way.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { updateConfig } from "../../client/node/src/config";
import { decideRead, recordFailure, recordSuccess } from "../../client/node/src/guard";

let dir: string;
let env: Record<string, string>;
const opts = () => ({ toolName: "mcp__less-usage__ask_about_files", partialRead: "Read with offset and limit", appRefusesHuge: true, env });
const KEY = `lu_test_${"a".repeat(40)}`;

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lu-guard-")));
  env = { HOME: dir, XDG_CONFIG_HOME: path.join(dir, ".config") };
  updateConfig({ api_key: KEY }, env);
  fs.mkdirSync(path.join(dir, "src"));
  fs.writeFileSync(path.join(dir, "src/small.ts"), "export const a = 1;\n");
  fs.writeFileSync(path.join(dir, "src/big.ts"), Array.from({ length: 900 }, (_, i) => `export const v${i} = ${i};`).join("\n"));
  fs.writeFileSync(path.join(dir, "src/huge.log"), "x".repeat(70).concat("\n").repeat(5000));
  fs.writeFileSync(path.join(dir, "src/blob.bin"), Buffer.concat([Buffer.from([0]), Buffer.alloc(200_000, 1)]));
  fs.writeFileSync(path.join(dir, ".env"), "A=1\n".repeat(1000));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("large-file guard", () => {
  it("blocks a whole read of a large text file, pointing to the Less Usage tool", () => {
    const d = decideRead({ filePath: "src/big.ts", cwd: dir }, opts());
    expect(d.block).toBe(true);
    if (d.block) {
      expect(d.reason).toMatch(/^Less Usage: big\.ts is a large file \(900 lines, about [\d,]+ tokens\)/);
      expect(d.reason).toContain("mcp__less-usage__ask_about_files");
      expect(d.reason).toContain(path.join(dir, "src/big.ts"));
    }
  });

  it("lets through small files, targeted reads, binary and secret files, and missing paths", () => {
    expect(decideRead({ filePath: "src/small.ts", cwd: dir }, opts()).block).toBe(false);
    expect(decideRead({ filePath: "src/big.ts", cwd: dir, limit: 100, offset: 200 }, opts()).block).toBe(false);
    expect(decideRead({ filePath: "src/big.ts", cwd: dir, limit: 800 }, opts()).block).toBe(true);
    expect(decideRead({ filePath: "src/blob.bin", cwd: dir }, opts()).block).toBe(false);
    expect(decideRead({ filePath: ".env", cwd: dir }, opts()).block).toBe(false);
    expect(decideRead({ filePath: "nope.ts", cwd: dir }, opts()).block).toBe(false);
    expect(decideRead({ filePath: "", cwd: dir }, opts()).block).toBe(false);
  });

  it("leaves a whole read over 256 KB to Claude Code's own refusal, but blocks a large part of it", () => {
    expect(decideRead({ filePath: "src/huge.log", cwd: dir }, opts()).block).toBe(false);
    expect(decideRead({ filePath: "src/huge.log", cwd: dir, offset: 1 }, opts()).block).toBe(true);
    expect(decideRead({ filePath: "src/huge.log", cwd: dir, allowLarge: true }, opts()).block).toBe(true);
    expect(decideRead({ filePath: "src/huge.log", cwd: dir }, { ...opts(), appRefusesHuge: false }).block).toBe(true);
  });

  it("when not connected, allows reads and says so once a day", () => {
    updateConfig({ api_key: null }, env);
    const first = decideRead({ filePath: "src/big.ts", cwd: dir }, opts());
    expect(first).toMatchObject({ block: false, notice: expect.stringMatching(/not connected/) });
    expect(decideRead({ filePath: "src/big.ts", cwd: dir }, opts())).toEqual({ block: false });
  });

  it("after a failure, lets that file through and pauses on account problems, until a request works", () => {
    const big = path.join(dir, "src/big.ts");
    recordFailure("provider_rejected", "bad request", [big], env);
    expect(decideRead({ filePath: big }, opts()).block).toBe(false); // this file: let through
    fs.writeFileSync(path.join(dir, "src/big2.ts"), fs.readFileSync(big));
    expect(decideRead({ filePath: "src/big2.ts", cwd: dir }, opts()).block).toBe(true); // others: still blocked

    recordFailure("insufficient_balance", "Your prepaid credit has run out.", [], env);
    const paused = decideRead({ filePath: "src/big2.ts", cwd: dir }, opts());
    expect(paused).toMatchObject({ block: false, notice: expect.stringContaining("credit has run out") });
    expect(decideRead({ filePath: "src/big2.ts", cwd: dir }, opts())).toEqual({ block: false });

    recordSuccess(env);
    expect(decideRead({ filePath: "src/big2.ts", cwd: dir }, opts()).block).toBe(true);
  });

  it("can be switched off", () => {
    expect(decideRead({ filePath: "src/big.ts", cwd: dir }, { ...opts(), env: { ...env, LESSUSAGE_DISABLE: "1" } }).block).toBe(false);
  });
});
