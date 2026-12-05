/**
 * Finds a Node.js (18 or newer) on this computer, so the apps Less Usage is
 * added to can start it without the editor. Looks on PATH and in the usual
 * install places (an editor started from the Dock or Start menu often has a
 * shorter PATH than a terminal). Never runs a shell.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

function candidates(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string[] {
  const exe = platform === "win32" ? "node.exe" : "node";
  const dirs = (env.PATH ?? env.Path ?? "").split(path.delimiter).filter(Boolean);
  if (platform === "darwin") dirs.push("/opt/homebrew/bin", "/usr/local/bin");
  if (platform === "linux") dirs.push("/usr/local/bin", "/usr/bin");
  if (platform === "win32") dirs.push(path.join(env.ProgramFiles ?? "C:\\Program Files", "nodejs"));
  return [...new Set(dirs.map((d) => path.join(d, exe)))];
}

export function findNode(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string | null {
  for (const file of candidates(env, platform)) {
    try {
      if (!fs.statSync(file).isFile()) continue;
      const v = execFileSync(file, ["--version"], { encoding: "utf8", timeout: 3_000, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }).trim();
      const major = Number(/^v(\d+)\./.exec(v)?.[1]);
      // Keep the path as found (not its link target), so it survives Node updates.
      if (major >= 18) return file;
    } catch {
      /* not usable */
    }
  }
  return null;
}

export { candidates };
