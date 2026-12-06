/**
 * A stand-in for GitHub, for local development and the connector's end-to-end
 * run (scripts/dev-stack.mjs). It answers the handful of calls Less Usage's
 * GitHub App makes, and serves one demo repository from a folder on disk.
 * It shows no pages of its own: "sign in with GitHub" and "install the app"
 * just send the browser straight back, as GitHub does once you've agreed.
 * Development only: never deployed.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join, relative } from "node:path";

export interface MockGitHub {
  url: string;
  /** Whether the demo account has installed the app yet (it does on the install page). */
  installed: boolean;
  close(): Promise<void>;
}

export async function startMockGitHub(opts: { repoDir: string; owner?: string; repo?: string; slug?: string; setupUrl: string; port?: number }): Promise<MockGitHub> {
  const owner = opts.owner ?? "demo-co";
  const repo = opts.repo ?? "demo-shop";
  const slug = opts.slug ?? "less-usage-dev";
  const INSTALLATION = 4242;
  const state = { installed: false };

  const files = (): Array<{ path: string; size: number }> => {
    const out: Array<{ path: string; size: number }> = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir).sort()) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else out.push({ path: relative(opts.repoDir, full).split("\\").join("/"), size: statSync(full).size });
      }
    };
    walk(opts.repoDir);
    return out;
  };

  const server: Server = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://localhost");
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const go = (to: string) => {
      res.writeHead(302, { location: to });
      res.end();
    };
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const p = u.pathname;
      if (p === "/login/oauth/authorize") {
        const back = new URL(u.searchParams.get("redirect_uri")!);
        back.searchParams.set("code", "dev_code");
        back.searchParams.set("state", u.searchParams.get("state") ?? "");
        return go(back.toString());
      }
      if (p === "/login/oauth/access_token") return send(200, { access_token: "gho_dev_user", token_type: "bearer" });
      if (p.startsWith("/applications/") && req.method === "DELETE") return send(204, {});
      if (p === `/apps/${slug}/installations/new`) {
        state.installed = true;
        return go(`${opts.setupUrl}?installation_id=${INSTALLATION}&setup_action=install`);
      }
      if (p === "/user/installations") {
        return send(200, { total_count: state.installed ? 1 : 0, installations: state.installed ? [{ id: INSTALLATION, app_slug: slug, account: { login: owner } }] : [] });
      }
      if (p === `/app/installations/${INSTALLATION}/access_tokens` && req.method === "POST") {
        const body = raw ? (JSON.parse(raw) as { repositories?: string[] }) : {};
        if (!state.installed || (body.repositories && body.repositories.some((r) => r !== repo))) return send(422, { message: "There is at least one repository that does not exist or is not accessible." });
        return send(201, { token: "ghs_dev_installation", expires_at: new Date(Date.now() + 3_600_000).toISOString() });
      }
      if (p === "/installation/repositories") return send(200, { total_count: 1, repositories: [{ full_name: `${owner}/${repo}`, private: true, default_branch: "main" }] });
      const base = `/repos/${owner}/${repo}`;
      if (p === base) return send(200, { full_name: `${owner}/${repo}`, default_branch: "main", private: true });
      if (p === `${base}/git/trees/main`) {
        const list = files();
        const folders = [...new Set(list.flatMap((f) => f.path.split("/").slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join("/"))))].sort();
        return send(200, { truncated: false, tree: [...folders.map((path) => ({ path, type: "tree" })), ...list.map((f) => ({ path: f.path, type: "blob", size: f.size }))] });
      }
      if (p.startsWith(`${base}/contents/`)) {
        const rel = decodeURIComponent(p.slice(`${base}/contents/`.length));
        const hit = files().find((f) => f.path === rel);
        if (!hit) return send(404, { message: "Not Found" });
        const buf = readFileSync(join(opts.repoDir, rel));
        res.writeHead(200, { "content-type": "application/vnd.github.raw+json", "content-length": String(buf.length) });
        return res.end(buf);
      }
      send(404, { message: "Not Found" });
    });
  });
  await new Promise<void>((resolve) => server.listen(opts.port ?? 0, "localhost", resolve));
  const port = (server.address() as { port: number }).port;
  return {
    url: `http://localhost:${port}`,
    get installed() {
      return state.installed;
    },
    set installed(v: boolean) {
      state.installed = v;
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
