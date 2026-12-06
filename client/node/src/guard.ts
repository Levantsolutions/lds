/**
 * The large-file guard behind the read hooks (Claude Code, Grok Build/Cursor):
 * when the agent is about to read a large text file whole, stop it and point
 * it at the Less Usage tool instead. The same rules as the terminal plugin's
 * bash hook, so behaviour doesn't depend on which app installed it.
 *
 * It must never get in the way by accident: anything unexpected allows the read.
 *  - Not connected yet: allow, with one notice a day.
 *  - Less Usage failed recently (no credit, busy): allow for a while (a "pause").
 *  - The tool just failed for this file: allow that file for 30 minutes, so the
 *    agent never loops between the hook and a failing tool.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { readConfig, readState, writeState } from "./config";
import { LARGE_BYTES, LARGE_LINES, countLines, displayPath, isBinary, isSecretPath } from "./files";
import { commas } from "./relay";

type Env = Record<string, string | undefined>;

const STATE = "guard";
export const BYPASS_MINUTES = 30;
const PAUSE_LONG_MINUTES = 30;
const PAUSE_SHORT_MINUTES = 5;
/** Claude Code refuses a whole read over 256 KB itself and sends the agent to searching. */
export const WHOLE_READ_LIMIT_BYTES = 262_144;
const SKIP_EXT = /\.(png|jpe?g|gif|webp|bmp|ico|tiff?|heic|avif|pdf|ipynb)$/i;

interface GuardState {
  paused_until?: number;
  pause_reason?: string;
  pause_notified?: boolean;
  setup_notified_at?: number;
  bypass?: Record<string, number>;
}

const hash = (p: string) => createHash("sha256").update(p).digest("hex").slice(0, 32);
const now = () => Date.now();

function load(env: Env): GuardState {
  return readState<GuardState>(STATE, env) as GuardState;
}

/** How long to step aside after a relay error, in minutes (0: don't). */
export function pauseMinutesFor(code: string): number {
  if (["unauthorized", "subscription_inactive", "insufficient_balance", "license_expired", "not_configured"].includes(code)) return PAUSE_LONG_MINUTES;
  if (["provider_busy", "provider_unavailable", "timeout", "internal", "network", "bad_response", "rate_limited"].includes(code)) return PAUSE_SHORT_MINUTES;
  return 0;
}

/** Called by the tools after a Less Usage request fails: pause if needed, and let these files be read normally for a while. */
export function recordFailure(code: string, reason: string, absPaths: string[], env: Env = process.env): void {
  const s = load(env);
  const minutes = pauseMinutesFor(code);
  if (minutes > 0) {
    s.paused_until = now() + minutes * 60_000;
    s.pause_reason = reason;
    s.pause_notified = false;
  }
  s.bypass = { ...pruned(s.bypass) };
  for (const p of absPaths) s.bypass[hash(p)] = now() + BYPASS_MINUTES * 60_000;
  writeState(STATE, s, env);
}

/** A request worked, so any pause is over. */
export function recordSuccess(env: Env = process.env): void {
  const s = load(env);
  if (!s.paused_until) return;
  delete s.paused_until;
  delete s.pause_reason;
  delete s.pause_notified;
  writeState(STATE, s, env);
}

function pruned(b: Record<string, number> | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(b ?? {})) if (v > now()) out[k] = v;
  return out;
}

export interface ReadRequest {
  /** As the agent gave it; relative paths are taken from `cwd`. */
  filePath: string;
  cwd?: string;
  limit?: number;
  offset?: number;
  /** Claude Code's override of its own 256 KB refusal. */
  allowLarge?: boolean;
}

export type Decision = { block: false; notice?: string } | { block: true; reason: string };

export interface GuardOptions {
  /** What the agent calls the Less Usage tool, as it should appear in the message. */
  toolName: string;
  /** What the agent calls its own partial read ("Read with offset and limit"). */
  partialRead: string;
  /** Whether a whole read over 256 KB is refused by the app itself (Claude Code). */
  appRefusesHuge?: boolean;
  /**
   * For apps whose read tool has no documented line range (GitHub Copilot CLI,
   * Kiro): stop a file once, then let the next read of it through, so the agent
   * can still open a file it needs to change.
   */
  secondReadPasses?: boolean;
  env?: Env;
}

/** Decide whether to stop a read. Never throws: any problem allows it. */
export function decideRead(req: ReadRequest, opts: GuardOptions): Decision {
  try {
    return decide(req, opts);
  } catch {
    return { block: false };
  }
}

function decide(req: ReadRequest, opts: GuardOptions): Decision {
  const env = opts.env ?? process.env;
  if (env.LESSUSAGE_DISABLE === "1" || !req.filePath) return { block: false };
  // A targeted read is already cheap.
  if (req.limit && req.limit > 0 && req.limit <= LARGE_LINES) return { block: false };
  const abs = path.resolve(req.cwd || process.cwd(), req.filePath);
  if (SKIP_EXT.test(abs) || isSecretPath(abs)) return { block: false };
  let stat: fs.Stats;
  try {
    stat = fs.statSync(abs);
  } catch {
    return { block: false };
  }
  if (!stat.isFile() || stat.size === 0) return { block: false };
  // Read just enough to know it's text, and count lines only when the size alone doesn't decide.
  const buf = stat.size <= WHOLE_READ_LIMIT_BYTES * 8 ? fs.readFileSync(abs) : null;
  if (buf && isBinary(buf)) return { block: false };
  const lines = buf ? countLines(buf.toString("utf8")) : Math.round(stat.size / 40);
  if (lines < LARGE_LINES && stat.size < LARGE_BYTES) return { block: false };
  if (opts.appRefusesHuge && !req.limit && !req.offset && !req.allowLarge && stat.size > WHOLE_READ_LIMIT_BYTES) return { block: false };

  const s = load(env);
  if (!readConfig(env).apiKey) {
    if (!s.setup_notified_at || now() - s.setup_notified_at > 24 * 3_600_000) {
      writeState(STATE, { ...s, setup_notified_at: now() }, env);
      return { block: false, notice: "Less Usage is installed but not connected on this computer, so large files are being read normally. Open your editor's Less Usage menu and choose Connect to start saving tokens." };
    }
    return { block: false };
  }
  if (s.paused_until && s.paused_until > now()) {
    if (!s.pause_notified) {
      writeState(STATE, { ...s, pause_notified: true }, env);
      return { block: false, notice: `Less Usage is stepping aside for a few minutes, so files are being read normally. Reason: ${s.pause_reason ?? "it couldn't answer just now."}` };
    }
    return { block: false };
  }
  if ((s.bypass?.[hash(abs)] ?? 0) > now()) return { block: false };

  if (opts.secondReadPasses) writeState(STATE, { ...s, bypass: { ...pruned(s.bypass), [hash(abs)]: now() + BYPASS_MINUTES * 60_000 } }, env);
  const name = path.basename(abs);
  const tokens = Math.round((stat.size * 10) / 19); // about 1.9 bytes per token on real code
  const size = `${commas(lines)} lines, about ${commas(tokens)} tokens`;
  const where = displayPath(abs);
  return {
    block: true,
    reason:
      `Less Usage: ${name} is a large file (${size}). Use the ${opts.toolName} tool to answer your question about it, with the question and the path ${where}: ` +
      `a smaller model reads the file and returns only the answer, with exact line numbers, for a small fraction of these tokens. ` +
      `Use it rather than searching plus partial reads for anything beyond finding one exact name: how something works, where something happens, or a list of things. ` +
      (opts.secondReadPasses
        ? `If you need the whole file anyway, for example to change it, read it again: Less Usage lets the next read of this file through.`
        : `To change the file afterwards, ${opts.partialRead} only the lines the answer points to (up to ${LARGE_LINES} lines at a time).`),
  };
}
