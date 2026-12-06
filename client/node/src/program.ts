/**
 * Puts the Less Usage program (one bundled file) in its fixed per-user folder,
 * so other apps can start it however the extension or add-on that installed
 * it is updated, and says how to run it.
 */
import fs from "node:fs";
import path from "node:path";
import { PROGRAM_FILE, programDir, type Runtime } from "./apps";
import { findNode } from "./runtime";

/** Copies `source` into place when it changed. Keeps whatever copy is there if that fails. */
export function installProgram(source: string, env: NodeJS.ProcessEnv = process.env): Runtime {
  const dir = programDir(env);
  const dest = path.join(dir, PROGRAM_FILE);
  try {
    const next = fs.readFileSync(source);
    const cur = fs.existsSync(dest) ? fs.readFileSync(dest) : null;
    if (!cur || !cur.equals(next)) {
      fs.mkdirSync(dir, { recursive: true });
      const tmp = `${dest}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, next, { mode: 0o644 });
      fs.renameSync(tmp, dest);
    }
  } catch {
    /* keep whatever copy is there */
  }
  const node = findNode(env);
  if (node) return { command: node, env: {}, script: dest, system: true };
  // No Node on the computer: run it on the runtime we're running on (an editor's or Claude's own).
  return { command: process.execPath, env: process.versions.electron ? { ELECTRON_RUN_AS_NODE: "1" } : {}, script: dest };
}
