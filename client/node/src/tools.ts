/**
 * What the add-on can do, independent of how it's plugged into an app (the
 * Claude desktop add-on wraps these as MCP tools; the editor extension will
 * reuse them). Every answer is plain text for the AI to read.
 *
 * Free, on this computer: list_files, read_lines.
 * Through Less Usage (paid from prepaid credit): ask_about_files, write_file.
 */
import fs from "node:fs";
import path from "node:path";
import { readConfig, updateConfig, type ClientConfig } from "./config";
import type { Connector } from "./connect";
import { FileError, Folders, LARGE_BYTES, LARGE_LINES, collect, countLines, displayPath, expandHome, isBinary, isSecretPath, readText, walk } from "./files";
import { recordFailure, recordSuccess } from "./guard";
import { commas, delegate, dollars, type DelegateReply, type RelayResult } from "./relay";
import { delegateLocally, ensureLicense, forgetLicense } from "./selfhost";

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface ToolContext {
  folders: Folders;
  /** The Less Usage site this build talks to. */
  endpoint: string;
  userAgent: string;
  connector: Connector;
  /** How long a tool waits for the customer to click Allow before answering. */
  connectWaitMs: number;
  readConfig?: () => ClientConfig;
  forgetKey?: () => void;
  fetch?: FetchLike;
}

export interface ToolResult {
  text: string;
  isError?: boolean;
}

const MAX_READ_LINES = 400;
const MAX_LISTED = 400;

const fail = (text: string): ToolResult => ({ text, isError: true });

function errorText(err: unknown): string {
  return err instanceof FileError ? err.message : "Something went wrong reading the files.";
}

type KeyOrResult = { key: string } | ToolResult;

async function ensureKey(ctx: ToolContext): Promise<KeyOrResult> {
  const cfg = (ctx.readConfig ?? readConfig)();
  if (cfg.apiKey) return { key: cfg.apiKey };
  const r = await ctx.connector.connect(ctx.connectWaitMs);
  if (r.status === "connected") return { key: r.key };
  if (r.status === "waiting") {
    return fail(
      `Less Usage isn't connected on this computer yet. A browser window has opened: please click Allow there (the page shows the code ${r.pending.userCode}). ` +
        `If no window opened, go to ${r.pending.url}. Then ask again.`,
    );
  }
  return fail(r.message);
}

function footer(reply: DelegateReply, what: string): string {
  const saved = Math.max(0, (reply.usage?.input_units ?? 0) - (reply.usage?.output_units ?? 0));
  const own = reply.usage?.provider_cost_cents;
  const cost = own !== undefined ? `about ${dollars(own)}, billed by your own AI provider (Self-host)` : dollars(reply.usage?.cost_cents ?? 0);
  return `Less Usage ${what}. About ${commas(saved)} tokens stayed out of this chat (estimated). Cost: ${cost}.`;
}

/** Where the agent asked to look, as absolute paths, for the read hook's "let this file through" list. */
function asked(inputs: string[], ctx: ToolContext): string[] {
  const base = ctx.folders.roots[0] ?? process.cwd();
  return inputs.filter((p) => typeof p === "string" && p).map((p) => path.resolve(base, expandHome(p.trim())));
}

async function callRelay(ctx: ToolContext, body: Parameters<typeof delegate>[2], fallback: string, paths: string[]): Promise<{ reply: DelegateReply } | ToolResult> {
  const k = await ensureKey(ctx);
  if (!("key" in k)) return k;
  const providerKey = (ctx.readConfig ?? readConfig)().providerKey;
  let r: RelayResult;
  if (providerKey) {
    // Self-host: check the licence, then read on this computer with the customer's own AI key.
    const lic = await ensureLicense(ctx.endpoint, k.key, { userAgent: ctx.userAgent, fetch: ctx.fetch });
    r = lic.ok
      ? await delegateLocally(providerKey, body, { choice: lic.cached.choice, fetch: ctx.fetch })
      : { ok: false, code: lic.code === "unauthorized" ? "unauthorized" : "self_host_license", status: 0, message: `${lic.message} Nothing was sent anywhere.` };
  } else {
    r = await delegate(ctx.endpoint, k.key, body, { userAgent: ctx.userAgent, fetch: ctx.fetch });
  }
  if (r.ok) {
    recordSuccess();
    return { reply: r.reply };
  }
  recordFailure(r.code, r.message, paths);
  if (r.code === "unauthorized") {
    // The key was switched off (or belongs to an old setup): forget it, so the next ask reconnects.
    (ctx.forgetKey ?? (() => updateConfig({ api_key: null })))();
    ctx.connector.forget();
    forgetLicense();
    return fail("This computer's Less Usage key was switched off or isn't valid any more. Ask again to reconnect: a browser window will open to approve it.");
  }
  return fail(`Less Usage couldn't help this time: ${r.message} ${fallback}`);
}

export async function connectionStatus(ctx: ToolContext): Promise<ToolResult> {
  const k = await ensureKey(ctx);
  if (!("key" in k)) return k;
  const own = (ctx.readConfig ?? readConfig)().providerKey;
  const how = own ? " Self-host is on: files go straight to your own AI provider with your own key." : "";
  return { text: `Less Usage is connected on this computer.${how} It may read these folders: ${ctx.folders.describe()}.` };
}

export async function listFiles(ctx: ToolContext, args: { folder: string; depth?: number }): Promise<ToolResult> {
  let dir: string;
  try {
    dir = ctx.folders.resolve(args.folder);
  } catch (err) {
    return fail(errorText(err));
  }
  if (!fs.statSync(dir).isDirectory()) return fail(`${displayPath(dir)} is a file, not a folder.`);
  const depth = Math.max(1, Math.min(Math.floor(args.depth ?? 3), 8));
  const { files, truncated } = walk(dir, depth, MAX_LISTED);
  const rows = files.map((f) => {
    const rel = path.relative(dir, f.abs).split(path.sep).join("/");
    const kb = f.size < 1024 ? `${f.size} B` : `${commas(f.size / 1024)} KB`;
    if (f.size > 2_000_000) return `${rel}  (${kb}, large: ask about it with ask_about_files)`;
    let buf: Buffer;
    try {
      buf = fs.readFileSync(f.abs);
    } catch {
      return `${rel}  (${kb}, can't be read)`;
    }
    if (isBinary(buf)) return `${rel}  (${kb}, not text)`;
    const lines = countLines(buf.toString("utf8"));
    const large = lines >= LARGE_LINES || f.size >= LARGE_BYTES ? ", large: ask about it with ask_about_files" : "";
    return `${rel}  (${commas(lines)} lines${large})`;
  });
  const head = `${displayPath(dir)}: ${files.length}${truncated ? "+" : ""} files${depth < 8 ? ` (${depth} levels deep)` : ""}.`;
  const tail = truncated ? `\nOnly the first ${MAX_LISTED} files are listed. List a folder inside it to see more.` : "";
  return { text: `${head}\n${rows.join("\n")}${tail}` };
}

export async function readLines(ctx: ToolContext, args: { path: string; start_line?: number; end_line?: number }): Promise<ToolResult> {
  let abs: string;
  let text: string;
  try {
    abs = ctx.folders.resolve(args.path);
    text = readText(abs);
  } catch (err) {
    return fail(errorText(err));
  }
  const lines = text.split(/\r?\n/);
  if (text.endsWith("\n")) lines.pop();
  const total = lines.length;
  const start = Math.max(1, Math.floor(args.start_line ?? 1));
  if (start > total) return fail(`${displayPath(abs)} has ${commas(total)} lines, so there's no line ${commas(start)}.`);
  const wantedEnd = Math.floor(args.end_line ?? start + MAX_READ_LINES - 1);
  const end = Math.min(total, wantedEnd, start + MAX_READ_LINES - 1);
  const width = String(end).length;
  const body = lines
    .slice(start - 1, end)
    .map((l, i) => `${String(start + i).padStart(width)}| ${l}`)
    .join("\n");
  let note = "";
  if (end < total) {
    note = `\n\n(Lines ${commas(start)}–${commas(end)} of ${commas(total)}.${
      total >= LARGE_LINES ? " To understand this file, ask_about_files is much cheaper than reading it all." : ""
    } Ask for more lines with start_line and end_line, up to ${MAX_READ_LINES} at a time.)`;
  }
  return { text: `${displayPath(abs)}\n${body}${note}` };
}

export async function askAboutFiles(ctx: ToolContext, args: { question: string; paths: string[] }): Promise<ToolResult> {
  const question = (args.question ?? "").trim();
  if (!question) return fail("Say what you want to know about the files.");
  if (question.length > 8000) return fail("The question is longer than 8,000 characters. Shorten it.");
  let files;
  try {
    files = collect(ctx.folders, args.paths ?? []);
  } catch (err) {
    // Whatever stopped it, let the agent read these files its usual way for a while.
    recordFailure("file", "", asked(args.paths ?? [], ctx));
    return fail(errorText(err));
  }
  const r = await callRelay(
    ctx,
    { mode: "bulk-read", question, files: files.map((f) => ({ path: f.path, content: f.content })) },
    "You can read parts of the files with read_lines instead.",
    files.map((f) => f.abs),
  );
  if (!("reply" in r)) return r;
  const lines = files.reduce((n, f) => n + f.lines, 0);
  const what = `read ${files.length} ${files.length === 1 ? "file" : "files"} (${commas(lines)} lines) for you`;
  return { text: `${r.reply.answer.trim()}\n\n${footer(r.reply, what)}` };
}

export async function writeFile(
  ctx: ToolContext,
  args: { instructions: string; target: string; example_files: string[]; overwrite?: boolean },
): Promise<ToolResult> {
  const spec = (args.instructions ?? "").trim();
  if (!spec) return fail("Describe what the new file must contain and do.");
  if (spec.length > 20_000) return fail("The instructions are longer than 20,000 characters. Shorten them.");
  if (!args.example_files?.length) return fail("Name at least one existing file for the new file to follow (its style, imports and helpers).");

  let target: string;
  let files;
  try {
    const dir = ctx.folders.resolve(path.dirname(args.target));
    const name = path.basename(args.target);
    if (!name || name === "." || name === ".." || /[\u0000-\u001f]/.test(name)) return fail("Give the new file's full path, including its name.");
    target = path.join(dir, name);
    if (isSecretPath(target)) return fail("Less Usage won't write files that usually hold passwords or keys.");
    if (fs.existsSync(target)) {
      if (fs.statSync(target).isDirectory()) return fail(`${displayPath(target)} is a folder. Give the new file's full path, including its name.`);
      if (!args.overwrite) return fail(`${displayPath(target)} already exists. Set overwrite to replace it, or change it with your own edits instead.`);
    }
    files = collect(ctx.folders, args.example_files);
  } catch (err) {
    return fail(errorText(err));
  }

  const r = await callRelay(
    ctx,
    { mode: "code-write", spec, reference: files[0]!.path, target: displayPath(target), files: files.map((f) => ({ path: f.path, content: f.content })) },
    "Nothing was saved. You can write the file yourself instead.",
    files.map((f) => f.abs),
  );
  if (!("reply" in r)) return r;
  if (!r.reply.check?.passed) {
    const issues = (r.reply.check?.issues ?? []).slice(0, 5).map((i) => `- ${i}`).join("\n");
    return fail(`The new file didn't pass Less Usage's automatic check, so nothing was saved.${issues ? `\nWhat the check found:\n${issues}` : ""}`);
  }
  const content = r.reply.answer.endsWith("\n") ? r.reply.answer : `${r.reply.answer}\n`;
  const tmp = `${target}.lessusage-${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, content, { flag: "wx" });
    fs.renameSync(tmp, target);
  } catch {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      /* nothing to clean */
    }
    return fail(`Couldn't save ${displayPath(target)}. Check that the folder can be written to.`);
  }
  const what = `wrote ${displayPath(target)} (${commas(countLines(content))} lines) and checked it`;
  return { text: `Saved ${displayPath(target)}. It passed the automatic check. Use read_lines to look at any part of it.\n\n${footer(r.reply, what)}` };
}
