#!/usr/bin/env node
// Local runner for Netlify Functions v2.
//
// Bundles every netlify/functions/*.mts with esbuild (the same bundler Netlify
// uses in production), routes requests by each function's own `config.path`,
// and serves site/ for everything else. It exists so Phase 0 can be exercised
// end to end in a container without the Netlify CLI or a Netlify login.
//
// Note: this runner prints one access line per request: method, path, status
// and duration. Never bodies, never headers.
import { build } from "esbuild";
import { createServer } from "node:http";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSite } from "./build-site.mjs";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";

if (existsSync(".env")) process.loadEnvFile(".env");

const PORT = Number(process.env.PORT ?? 8888);
const FUNCTIONS_DIR = "netlify/functions";
const OUT_DIR = ".dev/functions";
// The site is built into dist/ (partials, page scripts, styles, fonts), then served from there.
const STATIC_DIR = resolve("dist");
await buildSite({ minify: false });

const entries = readdirSync(FUNCTIONS_DIR).filter((f) => /\.m?[jt]s$/.test(f));
await build({
  entryPoints: entries.map((f) => join(FUNCTIONS_DIR, f)),
  outdir: OUT_DIR,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  packages: "external",
  outExtension: { ".js": ".mjs" },
  logLevel: "warning",
});

const routes = [];
for (const f of entries) {
  const name = f.replace(/\.m?[jt]s$/, "");
  const mod = await import(pathToFileURL(resolve(OUT_DIR, `${name}.mjs`)).href);
  const paths = [mod.config?.path ?? `/.netlify/functions/${name}`].flat();
  for (const p of paths) routes.push({ path: p, name, handler: mod.default });
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon",
};

function serveStatic(urlPath, res) {
  let rel = decodeURIComponent(urlPath);
  if (rel.endsWith("/")) rel += "index.html";
  const file = normalize(join(STATIC_DIR, rel));
  if (!file.startsWith(STATIC_DIR) || !existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("Not found");
    return 404;
  }
  res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" });
  res.end(readFileSync(file));
  return 200;
}

const server = createServer(async (req, res) => {
  const started = performance.now();
  const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);
  // Exact paths first, then "/prefix/*" wildcards, as Netlify matches them.
  const route =
    routes.find((r) => r.path === url.pathname) ??
    routes.find((r) => r.path.endsWith("/*") && url.pathname.startsWith(r.path.slice(0, -1)));
  let status = 500;
  try {
    if (!route) {
      // netlify.toml rewrite: website pages written in the admin area.
      status = serveStatic(url.pathname.startsWith("/p/") ? "/page.html" : url.pathname, res);
      return;
    }
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (Array.isArray(v)) v.forEach((x) => headers.append(k, x));
      else if (v !== undefined) headers.set(k, v);
    }
    const request = new Request(url, {
      method: req.method,
      headers,
      body: req.method === "GET" || req.method === "HEAD" ? undefined : body,
    });
    const context = {
      requestId: randomUUID(),
      ip: req.socket.remoteAddress ?? "",
      geo: process.env.DEV_COUNTRY ? { country: { code: process.env.DEV_COUNTRY } } : {},
      site: {},
      deploy: { context: "dev" },
      params: {},
      waitUntil: () => {},
    };
    const response = await route.handler(request, context);
    status = response.status;
    const out = Object.fromEntries(response.headers);
    const cookies = response.headers.getSetCookie();
    if (cookies.length) out["set-cookie"] = cookies;
    res.writeHead(response.status, out);
    if (response.body) Readable.fromWeb(response.body).pipe(res);
    else res.end();
  } catch {
    status = 500;
    if (!res.headersSent) res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
    res.end("Internal error");
  } finally {
    const ms = Math.round(performance.now() - started);
    process.stdout.write(`${req.method} ${url.pathname} ${status} ${ms}ms\n`);
  }
});

server.listen(PORT, () => {
  process.stdout.write(`Less Usage dev server on http://localhost:${PORT}\n`);
  for (const r of routes) process.stdout.write(`  ${r.path} -> ${r.name}\n`);
});
