/**
 * Where this computer's Less Usage settings live: the same file the terminal
 * client uses (~/.config/lessusage/config, or $XDG_CONFIG_HOME/lessusage), so
 * connecting once covers every Less Usage tool on the computer.
 *
 * The file holds `key=value` lines. It is created readable by this user only.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface ClientConfig {
  apiKey?: string;
  endpoint?: string;
  /**
   * Self-host: the customer's own AI provider key. When set, files go from this
   * computer straight to that provider instead of through Less Usage.
   */
  providerKey?: string;
}

type Env = Record<string, string | undefined>;

export function configDir(env: Env = process.env): string {
  const base = env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
  return path.join(base, "lessusage");
}

export function configFile(env: Env = process.env): string {
  return path.join(configDir(env), "config");
}

function readLines(file: string): string[] {
  try {
    return fs.readFileSync(file, "utf8").split(/\r?\n/);
  } catch {
    return [];
  }
}

function parse(lines: string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of lines) {
    if (!line || line.startsWith("#") || !line.includes("=")) continue;
    const i = line.indexOf("=");
    out.set(line.slice(0, i).trim(), line.slice(i + 1).trim());
  }
  return out;
}

const KEY_FORMAT = /^lu_(live|test)_[A-Za-z0-9]{40}$/;
const PROVIDER_KEY_FORMAT = /^[A-Za-z0-9_-]{20,300}$/;

export function readConfig(env: Env = process.env): ClientConfig {
  const values = parse(readLines(configFile(env)));
  const apiKey = env.LESSUSAGE_API_KEY || values.get("api_key") || undefined;
  const endpoint = env.LESSUSAGE_ENDPOINT || values.get("endpoint") || undefined;
  // An app may pass an empty or unfilled setting (Claude desktop's "${user_config.provider_key}"): only a key-shaped value counts.
  const keyShaped = (v: string | undefined) => (v && PROVIDER_KEY_FORMAT.test(v.trim()) ? v.trim() : undefined);
  return {
    apiKey: apiKey && KEY_FORMAT.test(apiKey) ? apiKey : undefined,
    endpoint: endpoint?.replace(/\/+$/, ""),
    providerKey: keyShaped(env.LESSUSAGE_PROVIDER_KEY) ?? keyShaped(values.get("provider_key")),
  };
}

/** Sets or removes keys, keeping every other line as it was. Written atomically, owner-only. */
export function updateConfig(changes: Record<string, string | null>, env: Env = process.env): void {
  const file = configFile(env);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const line of readLines(file)) {
    const key = line.includes("=") && !line.startsWith("#") ? line.slice(0, line.indexOf("=")).trim() : null;
    if (key !== null && key in changes) {
      seen.add(key);
      const v = changes[key];
      if (v !== null && v !== undefined) lines.push(`${key}=${v}`);
      continue;
    }
    lines.push(line);
  }
  while (lines.length && lines[lines.length - 1] === "") lines.pop();
  for (const [k, v] of Object.entries(changes)) if (!seen.has(k) && v !== null) lines.push(`${k}=${v}`);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${lines.join("\n")}\n`, { mode: 0o600 });
  fs.renameSync(tmp, file);
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    /* Windows: permissions come from the user's profile folder */
  }
}

/** A small JSON state file for one tool (for example, when it last opened the browser). */
export function readState<T extends object>(name: string, env: Env = process.env): Partial<T> {
  try {
    return JSON.parse(fs.readFileSync(path.join(configDir(env), `${name}.json`), "utf8")) as Partial<T>;
  } catch {
    return {};
  }
}

export function writeState(name: string, value: object, env: Env = process.env): void {
  try {
    fs.mkdirSync(configDir(env), { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(configDir(env), `${name}.json`), JSON.stringify(value), { mode: 0o600 });
  } catch {
    /* state is a convenience only */
  }
}
