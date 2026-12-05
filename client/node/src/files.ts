/**
 * Reading files on this computer, for the add-on's tools. Everything here runs
 * locally; only the tools that ask Less Usage a question send anything.
 *
 * Limits, so nothing is read that the customer didn't mean to share:
 *  - only inside the folders the customer allowed when installing;
 *  - never files that usually hold passwords or keys (.env, SSH and cloud
 *    credentials, private keys), nor Less Usage's own settings;
 *  - never binary files; folders like node_modules and .git are skipped.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { configDir } from "./config";

export const MAX_FILES = 64;
/** The relay accepts 5 MB of JSON; leave room for escaping. */
export const MAX_SEND_BYTES = 4_000_000;
/** Files at or above either size are "large": better asked about than read whole. */
export const LARGE_LINES = 350;
export const LARGE_BYTES = 64 * 1024;

const SKIP_DIRS = new Set([
  "node_modules", ".git", ".hg", ".svn", "dist", "build", "out", "target", ".next", ".nuxt", ".svelte-kit",
  ".venv", "venv", "__pycache__", ".cache", ".idea", ".gradle", "coverage", "vendor", "Pods", "DerivedData",
]);

/** Folder names anywhere in a path that mark secrets. */
const SECRET_DIRS = new Set([".ssh", ".gnupg", ".aws", ".azure", ".kube", ".docker", ".password-store", "Keychains", ".lessusage"]);
/** File names (or patterns) that usually hold secrets. */
const SECRET_FILES = [
  /^\.env(\..*)?$/i, /^\.netrc$/i, /^_netrc$/i, /^\.npmrc$/i, /^\.pypirc$/i, /^\.git-credentials$/i, /^credentials(\.json)?$/i,
  /^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i, /\.(pem|key|p12|pfx|jks|keystore|kdbx|ppk|asc|gpg)$/i, /^secrets?\.(json|ya?ml|toml)$/i,
];

export class FileError extends Error {}

export function expandHome(p: string): string {
  return p === "~" ? os.homedir() : p.startsWith("~/") || p.startsWith("~\\") ? path.join(os.homedir(), p.slice(2)) : p;
}

/** A path as shown to models and people: under the home folder it starts with ~, which hides the user name. */
export function displayPath(abs: string): string {
  const home = os.homedir();
  const rel = path.relative(home, abs);
  return rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? `~/${rel.split(path.sep).join("/")}` : abs.split(path.sep).join("/");
}

export function isSecretPath(abs: string): boolean {
  const parts = abs.split(/[\\/]+/);
  if (parts.some((p) => SECRET_DIRS.has(p))) return true;
  // Cloud command-line logins, and Less Usage's own settings (which hold this computer's key).
  if (parts.some((p, i) => p === ".config" && (parts[i + 1] === "gcloud" || parts[i + 1] === "lessusage"))) return true;
  const own = configDir();
  if (abs === own || abs.startsWith(own + path.sep)) return true;
  const base = parts[parts.length - 1] ?? "";
  return SECRET_FILES.some((re) => re.test(base));
}

export class Folders {
  roots: string[] = [];

  constructor(allowed: string[]) {
    this.replace(allowed);
  }

  /** Sets the allowed folders (for example, when the app's open projects change). */
  replace(allowed: string[]): void {
    const roots: string[] = [];
    for (const a of allowed) {
      try {
        const real = fs.realpathSync(expandHome(a));
        if (!roots.includes(real) && fs.statSync(real).isDirectory()) roots.push(real);
      } catch {
        /* a folder that no longer exists */
      }
    }
    this.roots = roots;
  }

  describe(): string {
    return this.roots.length ? this.roots.map(displayPath).join(", ") : "none";
  }

  /** The real, absolute path, if it is inside an allowed folder and not a secret. */
  resolve(input: string): string {
    if (!input || input.length > 4096) throw new FileError("Give the full path of a file or folder.");
    if (!this.roots.length) throw new FileError("No folders are allowed. Open Claude's settings, then Extensions, then Less Usage, and pick the folders it may read.");
    const expanded = expandHome(input.trim());
    const candidate = path.isAbsolute(expanded) ? expanded : path.resolve(this.roots[0]!, expanded);
    let real: string;
    try {
      real = fs.realpathSync(candidate);
    } catch {
      throw new FileError(`${displayPath(candidate)} doesn't exist. Check the path and try again.`);
    }
    if (!this.roots.some((r) => real === r || real.startsWith(r.endsWith(path.sep) ? r : r + path.sep))) {
      throw new FileError(`${displayPath(real)} is outside the folders Less Usage may read (${this.describe()}). You can add folders in Claude's settings, under Extensions, then Less Usage.`);
    }
    if (isSecretPath(real)) throw new FileError(`${displayPath(real)} looks like it holds passwords or keys, so Less Usage won't read it.`);
    return real;
  }
}

export function isBinary(buf: Buffer): boolean {
  return buf.subarray(0, 8000).includes(0);
}

export function countLines(text: string): number {
  if (!text) return 0;
  let n = 0;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  return text.endsWith("\n") ? n : n + 1;
}

/** A text file's content, or a plain-English reason it can't be read. */
export function readText(abs: string, maxBytes = MAX_SEND_BYTES): string {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(abs);
  } catch {
    throw new FileError(`${displayPath(abs)} can't be read.`);
  }
  if (!stat.isFile()) throw new FileError(`${displayPath(abs)} isn't a file.`);
  if (stat.size > maxBytes) throw new FileError(`${displayPath(abs)} is ${Math.round(stat.size / 1_000_000)} MB, more than Less Usage can read at once.`);
  const buf = fs.readFileSync(abs);
  if (isBinary(buf)) throw new FileError(`${displayPath(abs)} isn't a text file (it looks like an image or other binary file).`);
  return buf.toString("utf8");
}

interface Walked {
  abs: string;
  size: number;
}

/** Files under a folder, skipping hidden and generated folders and secrets, in a stable order. */
export function walk(dir: string, maxDepth: number, limit: number): { files: Walked[]; truncated: boolean } {
  const files: Walked[] = [];
  let truncated = false;
  const visit = (d: string, depth: number) => {
    if (truncated) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      const abs = path.join(d, e.name);
      if (e.isDirectory()) {
        if (depth < maxDepth && !SKIP_DIRS.has(e.name) && !e.name.startsWith(".") && !isSecretPath(abs)) visit(abs, depth + 1);
      } else if (e.isFile() && !isSecretPath(abs)) {
        if (files.length >= limit) {
          truncated = true;
          return;
        }
        let size = 0;
        try {
          size = fs.statSync(abs).size;
        } catch {
          continue;
        }
        files.push({ abs, size });
      }
    }
  };
  visit(dir, 1);
  return { files, truncated };
}

export interface CollectedFile {
  abs: string;
  path: string;
  content: string;
  lines: number;
}

/** The text files named, with folders expanded, within the per-question limits. */
export function collect(folders: Folders, inputs: string[]): CollectedFile[] {
  if (!inputs.length) throw new FileError("Name at least one file or folder.");
  const seen = new Set<string>();
  const out: CollectedFile[] = [];
  let bytes = 0;
  const add = (abs: string, fromFolder: boolean) => {
    if (seen.has(abs)) return;
    seen.add(abs);
    let content: string;
    try {
      content = readText(abs);
    } catch (err) {
      if (fromFolder) return; // binary or unreadable files in a folder are just left out
      throw err;
    }
    if (!content.trim()) return;
    if (out.length >= MAX_FILES) throw new FileError(`That's more than ${MAX_FILES} files for one question. Ask about a smaller folder or fewer files.`);
    bytes += Buffer.byteLength(content);
    if (bytes > MAX_SEND_BYTES) throw new FileError("Those files add up to more than 4 MB, more than one question can cover. Ask about fewer files or a smaller folder.");
    out.push({ abs, path: displayPath(abs), content, lines: countLines(content) });
  };
  for (const input of inputs) {
    const abs = folders.resolve(input);
    if (fs.statSync(abs).isDirectory()) {
      const { files, truncated } = walk(abs, 8, MAX_FILES * 4);
      if (truncated) throw new FileError(`${displayPath(abs)} has too many files for one question. Ask about a smaller folder inside it.`);
      for (const f of files) add(f.abs, true);
    } else {
      add(abs, false);
    }
  }
  if (!out.length) throw new FileError("There was no text to read in those files.");
  return out;
}
