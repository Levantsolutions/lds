// Builds site/ into dist/: HTML with shared partials and a per-page Content
// Security Policy, one minified script bundle per page, one stylesheet per
// surface, and the self-hosted fonts. Used by the production build and the
// local dev server.
//
// Partials:   <!-- @include name -->   → site/_partials/name.html
// Active nav: <meta name="lu-page" content="overview"> marks the sidebar link
//             with data-nav="overview" as the current page.
// CSP:        every page gets a <meta> policy (script, style, font and connect
//             sources: this site only). A page that declares
//             <meta name="lu-csp" content="stripe"> also allows Stripe's
//             Embedded Checkout. Directives that can't live in a meta tag
//             (frame-ancestors) are sent as headers by netlify.toml.
import { build } from "esbuild";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";

const SITE = "site";

function auth0Origin() {
  const d = (process.env.LESSUSAGE_AUTH0_DOMAIN ?? "").trim();
  if (!d) return "https://*.auth0.com";
  try {
    return new URL(/^https?:\/\//.test(d) ? d : `https://${d}`).origin;
  } catch {
    return "https://*.auth0.com";
  }
}

export function cspFor(kind) {
  const stripe = kind === "stripe";
  const d = {
    "default-src": ["'self'"],
    "script-src": ["'self'", ...(stripe ? ["https://js.stripe.com", "https://*.js.stripe.com"] : [])],
    "style-src": ["'self'"],
    "img-src": ["'self'", "data:", ...(stripe ? ["https://*.stripe.com"] : [])],
    "font-src": ["'self'"],
    "connect-src": ["'self'", ...(stripe ? ["https://api.stripe.com", "https://checkout.stripe.com", "https://merchant-ui-api.stripe.com"] : [])],
    "frame-src": stripe ? ["https://js.stripe.com", "https://*.js.stripe.com", "https://checkout.stripe.com", "https://hooks.stripe.com"] : ["'none'"],
    // Sign-in forms and sign-out redirect to Auth0's own domain.
    "form-action": ["'self'", auth0Origin()],
    "base-uri": ["'none'"],
    "object-src": ["'none'"],
  };
  return Object.entries(d)
    .map(([k, v]) => `${k} ${v.join(" ")}`)
    .join("; ");
}

/**
 * The owner's hidden sign-in page (site/owner.html) is published only at this
 * address. Shift+A on the public pages goes there: the owner chose that anyone
 * may find it, so the address is not a secret; the username, password and
 * 6-digit code are what protect it. Change it with LESSUSAGE_OWNER_PATH.
 */
export const DEFAULT_OWNER_PATH = "rbMnjpfjbYbfK49D";
export function ownerPath(env = process.env) {
  const p = (env.LESSUSAGE_OWNER_PATH ?? "").trim() || DEFAULT_OWNER_PATH;
  if (!/^[A-Za-z0-9]{16,64}$/.test(p)) throw new Error("LESSUSAGE_OWNER_PATH must be 16 to 64 letters and numbers");
  return p;
}

function walk(dir, out = []) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const MODEL_NAMES = { "claude-opus-5-5": "Claude Opus 5.5", "claude-sonnet-5-5": "Claude Sonnet 5.5", "claude-haiku-5-5": "Claude Haiku 5.5" };

/** The savings benchmark's published figures (bench/run.mjs), as {{bench.*}} values for the pages. */
let benchValues = null;
function bench() {
  if (benchValues) return benchValues;
  const { summary: s, rows } = JSON.parse(readFileSync("bench/results/latest.json", "utf8"));
  const pct = (n) => `${Math.round(n)}%`;
  const usd = (n) => `$${n.toFixed(2)}`;
  // The example on the home page's "How it works" (one real task from the run).
  const ex = rows.find((r) => r.id === "express-defaults") ?? rows[0];
  const names = s.packages.map((p) => p.replace(/^(.)(.*)@(.*)$/, (_, a, b, v) => `${a.toUpperCase()}${b} ${v}`));
  benchValues = {
    median: pct(s.saved_pct.median),
    min: pct(s.saved_pct.min),
    max: pct(s.saved_pct.max),
    overall: pct(s.overall_saved_pct),
    tasks: String(s.tasks),
    correct: String(s.correct),
    seconds: String(s.median_seconds),
    date: new Date(s.run_at).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }),
    packages: `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`,
    agent: MODEL_NAMES[s.agent_model] ?? s.agent_model,
    tokens_without: s.tokens_without.toLocaleString("en-US"),
    tokens_with: s.tokens_with.toLocaleString("en-US"),
    // "96%": from the token totals themselves, so it matches the bar beside it.
    fewer: `${Math.floor(100 * (1 - s.tokens_with / s.tokens_without))}%`,
    // The "with" bar's length, as a share of the "without" bar.
    with_w: `${((100 * s.tokens_with) / s.tokens_without).toFixed(2)}%`,
    ex_lines: ex.lines.toLocaleString("en-US"),
    ex_without: ex.tokens_without.toLocaleString("en-US"),
    ex_with: ex.tokens_with.toLocaleString("en-US"),
    // What the AI work cost at the provider's own price (Less Usage adds nothing now).
    lu_cost: usd(s.less_usage_cost_usd / (1 + (s.margin_pct ?? 0) / 100)),
    agent_saved: usd(s.agent_cost_saved_usd),
    rows: rows
      .map(
        (r) =>
          `<tr><td>${esc(r.question)}</td><td>${esc(r.kind === "write" ? "Write a file" : "Read")}</td><td class="num">${r.tokens_without.toLocaleString("en-US")}</td><td class="num">${r.tokens_with.toLocaleString("en-US")}</td><td class="num">${pct(r.saved_pct)}</td><td>${r.correct ? "Yes" : "No"}</td></tr>`,
      )
      .join("\n"),
  };
  return benchValues;
}

function renderHtml(file) {
  let html = readFileSync(file, "utf8");
  for (let i = 0; i < 3 && html.includes("<!-- @include "); i++) {
    html = html.replace(/<!-- @include ([a-z0-9-]+) -->/g, (_, name) => readFileSync(join(SITE, "_partials", `${name}.html`), "utf8").trim());
  }
  const title = /<meta name="lu-title" content="([^"<>]+)">/.exec(html)?.[1] ?? "";
  html = html.replaceAll("{{title}}", title);
  if (html.includes("{{bench.")) {
    html = html.replace(/\{\{bench\.([a-z_]+)\}\}/g, (m, key) => {
      const v = bench()[key];
      if (v === undefined) throw new Error(`${file}: unknown benchmark value ${m}`);
      return key === "rows" ? v : esc(v);
    });
  }
  const page = /<meta name="lu-page" content="([a-z0-9-]+)">/.exec(html)?.[1];
  if (page) html = html.replace(`data-nav="${page}"`, `data-nav="${page}" aria-current="page"`);
  const kind = /<meta name="lu-csp" content="([a-z]+)">/.exec(html)?.[1] ?? "default";
  const meta = `<meta http-equiv="Content-Security-Policy" content="${cspFor(kind)}">`;
  if (!html.includes("<head>")) throw new Error(`${file}: no <head>`);
  return html.replace("<head>", `<head>\n  ${meta}`);
}

export async function buildSite({ minify = true, out = "dist" } = {}) {
  const OUT = out;
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  if (!existsSync(SITE)) return;

  for (const file of walk(SITE)) {
    const rel = relative(SITE, file);
    if (rel.startsWith("_partials") || rel.startsWith("scripts") || rel.startsWith("styles") || rel === "tsconfig.json") continue;
    const dest = rel === "owner.html" ? join(OUT, ownerPath(), "index.html") : join(OUT, rel);
    mkdirSync(dirname(dest), { recursive: true });
    if (file.endsWith(".html")) writeFileSync(dest, renderHtml(file));
    else cpSync(file, dest);
  }

  // Search engines: the public pages only. The console, control panel, checkout and API stay out.
  const siteUrl = (process.env.LESSUSAGE_SITE_URL || process.env.URL || "https://lessusage.netlify.app").replace(/\/+$/, "");
  writeFileSync(join(OUT, "robots.txt"), ["User-agent: *", "Disallow: /app/", "Disallow: /admin/", "Disallow: /checkout/", "Disallow: /api/", `Sitemap: ${siteUrl}/sitemap.xml`, ""].join("\n"));
  const publicPages = ["/", "/getting-started/", "/questions/", "/terms/"];
  writeFileSync(join(OUT, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${publicPages.map((u) => `  <url><loc>${esc(siteUrl + u)}</loc></url>`).join("\n")}\n</urlset>\n`);

  const pages = existsSync(join(SITE, "scripts/pages")) ? readdirSync(join(SITE, "scripts/pages")).filter((f) => f.endsWith(".ts")) : [];
  if (pages.length) {
    await build({
      entryPoints: pages.map((f) => join(SITE, "scripts/pages", f)),
      outdir: join(OUT, "scripts"),
      bundle: true,
      format: "esm",
      target: "es2022",
      define: { __OWNER_PATH__: JSON.stringify(ownerPath()) },
      minify,
      sourcemap: false,
      legalComments: "none",
      logLevel: "warning",
    });
  }

  const sheets = existsSync(join(SITE, "styles")) ? readdirSync(join(SITE, "styles")).filter((f) => f.endsWith(".css") && !f.startsWith("_")) : [];
  if (sheets.length) {
    await build({
      entryPoints: sheets.map((f) => join(SITE, "styles", f)),
      outdir: join(OUT, "styles"),
      bundle: true,
      minify,
      external: ["/fonts/*"],
      logLevel: "warning",
    });
  }

  mkdirSync(join(OUT, "fonts"), { recursive: true });
  for (const [pkg, file] of [
    ["plus-jakarta-sans", "plus-jakarta-sans-latin-wght-normal.woff2"],
    ["plus-jakarta-sans", "plus-jakarta-sans-latin-ext-wght-normal.woff2"],
    ["jetbrains-mono", "jetbrains-mono-latin-wght-normal.woff2"],
  ]) {
    cpSync(join("node_modules/@fontsource-variable", pkg, "files", file), join(OUT, "fonts", file));
  }
}
