/**
 * The GitHub connector (Phase 5): a remote MCP server at /mcp that Claude.ai,
 * Claude Code and other chat apps add as a connector. The customer's AI asks
 * about files in the GitHub repositories they shared; Less Usage fetches them
 * from GitHub, a cheaper model reads them through the relay (same checks,
 * metering and prices as every other app), and only the answer goes back.
 *
 * Tools: list_repositories, list_files and read_lines (free), ask_about_files
 * (paid from prepaid credit, like any other read).
 *
 * Zero retention: file contents, questions and answers live only in local
 * variables for one request. Nothing here logs them or stores them.
 * Stateless: every POST builds its own server; there are no MCP sessions.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { bearerToken, type Authenticator } from "./auth";
import type { Db } from "./db";
import { GitHubError, type GitHubApp, type Installation, type TreeEntry } from "./github";
import { githubInstallations } from "./github-routes";
import { json, readBodyLimited } from "./http";

export interface RemoteMcpDeps {
  db: Db;
  siteUrl: string;
  enabled: () => Promise<boolean>;
  authenticate: Authenticator;
  /** Null until the owner has set up the GitHub App. */
  github: GitHubApp | null;
  /** The relay itself (POST /v1/delegate), called in-process with the customer's key. */
  delegate: (req: Request) => Promise<Response>;
  version: string;
}

export interface ToolResult {
  text: string;
  isError?: boolean;
}

const MAX_FILES = 64;
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_TOTAL_BYTES = 4 * 1024 * 1024;
const MAX_LISTED = 400;
const MAX_READ_LINES = 400;
const REPO = /^([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100})$/;

export const CONNECTOR_INSTRUCTIONS = `Less Usage answers questions about the files in the user's GitHub repositories without filling this chat with them.
- ask_about_files: a cheaper model reads the files or folders you name and returns only the answer, with file paths and line numbers. Prefer it over reading many or large files yourself. Each answer costs a few cents from the user's Less Usage credit and says how many tokens it kept out of the chat.
- list_repositories: the repositories the user shared (free).
- list_files: what's in a repository or folder (free).
- read_lines: exact lines of one file, when you need to quote them (free, at most ${MAX_READ_LINES} lines).
Name repositories as owner/name, and paths from the repository's root.`;

/** File names and folders that usually hold secrets: never listed, read or sent. */
const SECRET_DIRS = new Set([".ssh", ".gnupg", ".aws", ".azure", ".kube", ".docker", ".password-store", ".lessusage"]);
const SECRET_FILES = [
  /^\.env(\..*)?$/i, /^\.netrc$/i, /^_netrc$/i, /^\.npmrc$/i, /^\.pypirc$/i, /^\.git-credentials$/i, /^credentials(\.json)?$/i,
  /^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i, /\.(pem|key|p12|pfx|jks|keystore|kdbx|ppk|asc|gpg)$/i, /^secrets?\.(json|ya?ml|toml)$/i,
];
export function isSecretRepoPath(p: string): boolean {
  const parts = p.split("/");
  if (parts.some((x) => SECRET_DIRS.has(x))) return true;
  return SECRET_FILES.some((re) => re.test(parts[parts.length - 1] ?? ""));
}

const commas = (n: number) => Math.round(n).toLocaleString("en-US");
const dollars = (cents: number) => (cents < 1 ? `$${(cents / 100).toFixed(4)}` : `$${(cents / 100).toFixed(2)}`);
const fail = (text: string): ToolResult => ({ text, isError: true });

/** A path inside the repository, or null when it climbs out or is malformed. */
function cleanPath(p: unknown): string | null {
  if (typeof p !== "string" || p.length > 1_024) return null;
  const parts = p.trim().replace(/\\/g, "/").split("/").filter((x) => x && x !== ".");
  if (parts.some((x) => x === "..")) return null;
  return parts.join("/");
}

function isBinary(b: Buffer): boolean {
  return b.subarray(0, 8_000).includes(0);
}

export function createRemoteMcp(deps: RemoteMcpDeps) {
  const { db, siteUrl } = deps;
  const resourceMetadata = `${siteUrl}/.well-known/oauth-protected-resource/mcp`;
  const shareHelp = `Share it on ${siteUrl}/app/github.html (Connect GitHub), or add repositories at https://github.com/settings/installations.`;

  interface Caller {
    userId: string;
    key: string;
  }

  /** The installation that shares owner/name, and a read-only token for that one repository. */
  async function openRepo(caller: Caller, repository: unknown): Promise<{ owner: string; name: string; token: string } | ToolResult> {
    if (!deps.github) return fail("The GitHub connector isn't set up yet. Please try again later.");
    const m = typeof repository === "string" ? REPO.exec(repository.trim()) : null;
    if (!m) return fail('Name the repository as owner/name, for example "octo-org/website". list_repositories shows them.');
    const [, owner, name] = m as unknown as [string, string, string];
    const installs = await githubInstallations(db, caller.userId);
    if (!installs.length) return fail(`No GitHub repositories are shared with Less Usage yet. ${shareHelp}`);
    const inst = installs.find((i) => i.login.toLowerCase() === owner.toLowerCase());
    if (!inst) return fail(`${owner}/${name} isn't shared with Less Usage. ${shareHelp}`);
    try {
      return { owner, name, token: await deps.github.installationToken(inst.id, name) };
    } catch (err) {
      if (err instanceof GitHubError && err.kind === "not_found") return fail(`${owner}/${name} isn't shared with Less Usage, or doesn't exist. ${shareHelp}`);
      return fail(err instanceof GitHubError ? err.message : "GitHub had a problem answering. Please try again in a minute.");
    }
  }

  async function listRepositories(caller: Caller): Promise<ToolResult> {
    if (!deps.github) return fail("The GitHub connector isn't set up yet. Please try again later.");
    const installs = await githubInstallations(db, caller.userId);
    if (!installs.length) return fail(`No GitHub repositories are shared with Less Usage yet. ${shareHelp}`);
    const lines: string[] = [];
    for (const inst of installs) {
      try {
        const repos = await deps.github.installationRepos(inst.id);
        for (const r of repos) lines.push(`${r.fullName}${r.private ? " (private)" : ""}`);
      } catch (err) {
        if (err instanceof GitHubError && err.kind === "not_found") {
          // Removed on GitHub: forget it here too.
          await db.query("DELETE FROM github_installations WHERE user_id = $1 AND installation_id = $2", [caller.userId, inst.id]);
          continue;
        }
        return fail(err instanceof GitHubError ? err.message : "GitHub had a problem answering. Please try again in a minute.");
      }
    }
    if (!lines.length) return fail(`No repositories are shared with Less Usage. ${shareHelp}`);
    return { text: `Repositories shared with Less Usage (${lines.length}):\n${lines.sort().join("\n")}` };
  }

  async function readTree(token: string, owner: string, name: string): Promise<{ entries: TreeEntry[]; truncated: boolean } | ToolResult> {
    try {
      const t = await deps.github!.tree(token, owner, name);
      return { entries: t.entries.filter((e) => !isSecretRepoPath(e.path)), truncated: t.truncated };
    } catch (err) {
      if (err instanceof GitHubError && err.kind === "not_found") return fail(`${owner}/${name} looks empty: it has no files on its main branch yet.`);
      return fail(err instanceof GitHubError ? err.message : "GitHub had a problem answering. Please try again in a minute.");
    }
  }

  async function listFiles(caller: Caller, args: { repository: string; folder?: string }): Promise<ToolResult> {
    const repo = await openRepo(caller, args.repository);
    if ("text" in repo) return repo;
    const folder = cleanPath(args.folder ?? "");
    if (folder === null) return fail("Give a folder inside the repository, without ..");
    const tree = await readTree(repo.token, repo.owner, repo.name);
    if ("text" in tree) return tree;
    const prefix = folder ? `${folder}/` : "";
    const inside = tree.entries.filter((e) => e.path.startsWith(prefix));
    if (folder && !inside.length) return fail(`There's no folder called ${folder} in ${repo.owner}/${repo.name}.`);
    const shown = inside.slice(0, MAX_LISTED).map((e) => (e.type === "folder" ? `${e.path}/` : `${e.path} (${commas(e.size)} bytes)`));
    const more = inside.length > MAX_LISTED ? `\n…and ${commas(inside.length - MAX_LISTED)} more. Name a folder to see less at a time.` : "";
    const cut = tree.truncated ? "\nGitHub listed only part of this very large repository." : "";
    return { text: `${repo.owner}/${repo.name}${folder ? `/${folder}` : ""}:\n${shown.join("\n")}${more}${cut}` };
  }

  async function readLines(caller: Caller, args: { repository: string; path: string; start_line?: number; end_line?: number }): Promise<ToolResult> {
    const repo = await openRepo(caller, args.repository);
    if ("text" in repo) return repo;
    const p = cleanPath(args.path);
    if (!p) return fail("Give the path of a file inside the repository.");
    if (isSecretRepoPath(p)) return fail(`${p} looks like it holds secrets, so Less Usage doesn't read it.`);
    let bytes: Buffer | null;
    try {
      bytes = await deps.github!.fileBytes(repo.token, repo.owner, repo.name, p, MAX_FILE_BYTES);
    } catch (err) {
      if (err instanceof GitHubError && err.kind === "not_found") return fail(`There's no file called ${p} in ${repo.owner}/${repo.name}.`);
      return fail(err instanceof GitHubError ? err.message : "GitHub had a problem answering. Please try again in a minute.");
    }
    if (!bytes) return fail(`${p} is larger than 1 MB. Use ask_about_files to ask about it instead.`);
    if (isBinary(bytes)) return fail(`${p} isn't a text file.`);
    const lines = bytes.toString("utf8").split(/\r?\n/);
    const start = Math.max(1, Math.floor(args.start_line ?? 1));
    const end = Math.min(lines.length, Math.floor(args.end_line ?? start + MAX_READ_LINES - 1), start + MAX_READ_LINES - 1);
    if (start > lines.length) return fail(`${p} has only ${commas(lines.length)} lines.`);
    const body = lines.slice(start - 1, end).map((l, i) => `${start + i}\t${l}`).join("\n");
    const more = end < lines.length ? `\n(${p} has ${commas(lines.length)} lines; ask for more with start_line ${end + 1}, or use ask_about_files.)` : "";
    return { text: `${repo.owner}/${repo.name}/${p}, lines ${start}-${end}:\n${body}${more}` };
  }

  async function askAboutFiles(caller: Caller, args: { repository: string; paths: string[]; question: string }): Promise<ToolResult> {
    const repo = await openRepo(caller, args.repository);
    if ("text" in repo) return repo;
    const asked = args.paths.map(cleanPath);
    if (asked.some((p) => p === null)) return fail("Give paths inside the repository, without ..");
    const tree = await readTree(repo.token, repo.owner, repo.name);
    if ("text" in tree) return tree;
    const files = new Map(tree.entries.filter((e) => e.type === "file").map((e) => [e.path, e]));
    const picked: TreeEntry[] = [];
    const missing: string[] = [];
    let skipped = 0;
    for (const p of asked as string[]) {
      const exact = files.get(p);
      const under = exact ? [exact] : [...files.values()].filter((f) => p === "" || f.path.startsWith(`${p}/`));
      if (!under.length) missing.push(p || "/");
      for (const f of under) {
        if (picked.includes(f)) continue;
        if (f.size > MAX_FILE_BYTES || f.size === 0) {
          skipped++;
          continue;
        }
        picked.push(f);
      }
    }
    if (missing.length && !picked.length) return fail(`Nothing called ${missing.join(", ")} was found in ${repo.owner}/${repo.name}. list_files shows what's there.`);
    if (!picked.length) return fail("Those files are empty or larger than 1 MB each, so there's nothing Less Usage can read.");
    if (picked.length > MAX_FILES) return fail(`That's ${commas(picked.length)} files; Less Usage reads up to ${MAX_FILES} at a time. Name smaller folders or fewer files.`);
    const total = picked.reduce((n, f) => n + f.size, 0);
    if (total > MAX_TOTAL_BYTES) return fail(`Those files add up to more than 4 MB. Name fewer files or smaller folders.`);

    const contents: Array<{ path: string; content: string }> = [];
    try {
      for (let i = 0; i < picked.length; i += 8) {
        const batch = await Promise.all(picked.slice(i, i + 8).map((f) => deps.github!.fileBytes(repo.token, repo.owner, repo.name, f.path, MAX_FILE_BYTES)));
        batch.forEach((b, j) => {
          if (b && !isBinary(b)) contents.push({ path: picked[i + j]!.path, content: b.toString("utf8") });
          else skipped++;
        });
      }
    } catch (err) {
      return fail(err instanceof GitHubError ? err.message : "GitHub had a problem answering. Please try again in a minute.");
    }
    if (!contents.length) return fail("None of those files are text files, so there's nothing Less Usage can read.");

    const res = await deps.delegate(
      new Request(`${siteUrl}/v1/delegate`, {
        method: "POST",
        headers: { authorization: `Bearer ${caller.key}`, "content-type": "application/json", "user-agent": "LessUsage-Connector" },
        body: JSON.stringify({ mode: "bulk-read", files: contents, question: args.question }),
      }),
    );
    const reply = (await res.json().catch(() => null)) as {
      answer?: string;
      usage?: { input_units?: number; output_units?: number; cost_cents?: number };
      error?: { message?: string };
    } | null;
    if (!res.ok || typeof reply?.answer !== "string") {
      return fail(`Less Usage couldn't answer this time: ${reply?.error?.message ?? "something went wrong on our side."} You can read the files with read_lines instead.`);
    }
    const saved = Math.max(0, (reply.usage?.input_units ?? 0) - (reply.usage?.output_units ?? 0));
    const notes = [
      missing.length ? `Not found: ${missing.join(", ")}.` : "",
      skipped ? `${skipped} file${skipped === 1 ? " was" : "s were"} left out (empty, binary or over 1 MB).` : "",
    ].filter(Boolean);
    const footer =
      `Less Usage read ${contents.length} file${contents.length === 1 ? "" : "s"} from ${repo.owner}/${repo.name}. ` +
      `About ${commas(saved)} tokens stayed out of this chat (estimated). Cost: ${dollars(reply.usage?.cost_cents ?? 0)}. ` +
      `Savings so far: ${siteUrl}/app/usage.html`;
    return { text: `${reply.answer}\n\n${notes.length ? `${notes.join(" ")}\n` : ""}${footer}` };
  }

  function buildServer(caller: Caller): McpServer {
    const reply = (r: ToolResult) => ({ content: [{ type: "text" as const, text: r.text }], ...(r.isError ? { isError: true } : {}) });
    const run = async (fn: () => Promise<ToolResult>) => {
      try {
        return reply(await fn());
      } catch {
        return reply({ text: "Less Usage hit an unexpected problem. Please try again.", isError: true });
      }
    };
    const server = new McpServer({ name: "less-usage", version: deps.version }, { instructions: CONNECTOR_INSTRUCTIONS });
    const repository = z.string().describe('The repository as owner/name, for example "octo-org/website"');
    server.registerTool(
      "ask_about_files",
      {
        title: "Ask about files (Less Usage)",
        description:
          "Answer a question about files or folders in a GitHub repository without reading them into this chat. A cheaper model reads them through Less Usage and returns only the answer, " +
          "with file paths and line numbers. Use it for how something works, where something happens, or lists of things. Costs a few cents from Less Usage credit.",
        inputSchema: {
          repository,
          paths: z.array(z.string()).min(1).max(MAX_FILES).describe('Files or folders from the repository root (use "" or "/" for the whole repository); up to 64 files in total'),
          question: z.string().min(1).max(8_000).describe("What you need to know, as a full question"),
        },
        annotations: { readOnlyHint: true, openWorldHint: true },
      },
      (args) => run(() => askAboutFiles(caller, args)),
    );
    server.registerTool(
      "list_repositories",
      { title: "List shared repositories (Less Usage)", description: "The GitHub repositories the user shared with Less Usage. Free.", inputSchema: {}, annotations: { readOnlyHint: true } },
      () => run(() => listRepositories(caller)),
    );
    server.registerTool(
      "list_files",
      {
        title: "List files (Less Usage)",
        description: "The files and folders in a GitHub repository, or in one folder of it, with sizes. Free.",
        inputSchema: { repository, folder: z.string().optional().describe("A folder from the repository root; leave out for everything") },
        annotations: { readOnlyHint: true },
      },
      (args) => run(() => listFiles(caller, args)),
    );
    server.registerTool(
      "read_lines",
      {
        title: "Read lines (Less Usage)",
        description: `Exact lines of one file in a GitHub repository, numbered, at most ${MAX_READ_LINES} at a time. Free. For questions about a file, ask_about_files is cheaper for this chat.`,
        inputSchema: {
          repository,
          path: z.string().describe("The file's path from the repository root"),
          start_line: z.number().int().min(1).optional(),
          end_line: z.number().int().min(1).optional(),
        },
        annotations: { readOnlyHint: true },
      },
      (args) => run(() => readLines(caller, args)),
    );
    return server;
  }

  function unauthorized(message: string): Response {
    return json(401, { error: { code: "unauthorized", message } }, { "www-authenticate": `Bearer resource_metadata="${resourceMetadata}"` });
  }

  /** POST /mcp */
  async function handle(req: Request): Promise<Response> {
    if (!(await deps.enabled())) return json(404, { error: { code: "switched_off", message: "The Less Usage connector is switched off right now." } });
    if (req.method !== "POST") return json(405, { error: { code: "method_not_allowed", message: "Use POST." } }, { allow: "POST" });
    const auth = await deps.authenticate(req);
    const key = bearerToken(req);
    if (!auth?.userId || !key) return unauthorized("Sign in to Less Usage to use this connector.");
    let parsed: unknown;
    try {
      parsed = JSON.parse(await readBodyLimited(req, 256 * 1024));
    } catch {
      return json(400, { jsonrpc: "2.0", error: { code: -32700, message: "Parse error" }, id: null });
    }
    const server = buildServer({ userId: auth.userId, key });
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);
    try {
      return await transport.handleRequest(req, { parsedBody: parsed });
    } finally {
      void server.close().catch(() => {});
    }
  }

  return { handle, tools: { listRepositories, listFiles, readLines, askAboutFiles } };
}
