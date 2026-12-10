/**
 * The built website: what ships to browsers. Checks the no-refunds wording is
 * identical everywhere it appears, Stripe is allowed only on the checkout page,
 * the payment form can't appear before the notice, and nothing runs inline.
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NO_REFUNDS_NOTICE, NO_REFUNDS_TRIAL_NOTE } from "../../packages/core/src/billing";

let out = "";
const pages: Record<string, string> = {};

function walk(dir: string, acc: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, acc);
    else acc.push(p);
  }
  return acc;
}

beforeAll(async () => {
  out = mkdtempSync(join(tmpdir(), "lu-site-"));
  // @ts-expect-error plain ES module without types
  const { buildSite } = await import("../../scripts/build-site.mjs");
  await buildSite({ minify: true, out });
  for (const f of walk(out)) if (f.endsWith(".html")) pages[relative(out, f)] = readFileSync(f, "utf8");
}, 60_000);

afterAll(() => rmSync(out, { recursive: true, force: true }));

const csp = (html: string) => /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(html)?.[1] ?? "";

describe("the built site", () => {
  it("has every console page, the admin pages, the home page and checkout", () => {
    const admin = ["index", "customers", "customer", "support", "ticket", "finance", "reports", "safety", "audit", "pages", "page", "content", "analytics", "team", "accept", "pricing", "plans", "features"].map((p) => `admin/${p}.html`);
    expect(Object.keys(pages).sort()).toEqual(
      [
        ...admin,
        "app/authorize.html",
        "app/billing.html",
        "app/connect.html",
        "app/github.html",
        "app/help.html",
        "app/index.html",
        "app/install.html",
        "app/keys.html",
        "app/models.html",
        "app/selfhost.html",
        "app/settings.html",
        "app/usage.html",
        "app/wallet.html",
        "checkout/index.html",
        "getting-started/index.html",
        "index.html",
        "page.html",
        "questions/index.html",
        "terms/index.html",
        "rbMnjpfjbYbfK49D/index.html",
        "404.html",
      ].sort(),
    );
    for (const [name, html] of Object.entries(pages)) {
      expect(html, name).not.toContain("<!-- @include");
      expect(html, name).not.toContain("{{title}}");
      expect(html, name).not.toContain("{{bench.");
    }
  });

  it("lists only the public pages for search engines, and keeps private areas and the owner page out", () => {
    const robots = readFileSync(join(out, "robots.txt"), "utf8");
    for (const p of ["/app/", "/admin/", "/checkout/", "/api/"]) expect(robots).toContain(`Disallow: ${p}`);
    expect(robots).not.toContain("rbMnjpfjbYbfK49D");
    expect(robots).toMatch(/^Sitemap: https:\/\/.+\/sitemap\.xml$/m);
    const locs = [...readFileSync(join(out, "sitemap.xml"), "utf8").matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]!).pathname);
    expect(locs).toEqual(["/", "/getting-started/", "/questions/", "/terms/"]);
    expect(pages["404.html"]).toContain('<meta name="robots" content="noindex">');
  });

  it("the home page shows the published benchmark's own figures", async () => {
    const { summary } = JSON.parse(readFileSync("bench/results/latest.json", "utf8"));
    const home = pages["index.html"]!;
    expect(home).toContain(`<span class="compare-big">${Math.floor(100 * (1 - summary.tokens_with / summary.tokens_without))}% fewer tokens</span>`);
    expect(home).toContain(`${summary.correct} of ${summary.tasks}`);
    expect((home.match(/<tr><td>/g) ?? []).length).toBe(summary.tasks);
  });

  it("shows the no-refunds notice word for word as the server and Stripe's form state it", () => {
    for (const name of ["index.html", "checkout/index.html", "app/billing.html"]) {
      // The trial sentence shows only while plans are charged for (data-if-paid) and there's a trial (data-if-trial).
      const m = /<p class="no-refunds">([^<]+?) <span data-if-paid hidden><span data-if-trial data-tpl="([^"]+)">[^<]*<\/span><\/span><\/p>/.exec(pages[name]!);
      expect(m?.[1], name).toBe(NO_REFUNDS_NOTICE);
      // The trial sentence follows the trial length set on the admin area, and is hidden when there's no trial.
      expect(m?.[2]?.replace(/&#39;|&apos;/g, "'"), name).toBe(NO_REFUNDS_TRIAL_NOTE);
    }
  });

  it("on checkout, the notice and its box come before the payment form, which starts hidden", () => {
    const html = pages["checkout/index.html"]!;
    const notice = html.indexOf('class="no-refunds"');
    const box = html.indexOf('id="ack"');
    const form = html.indexOf('id="stripe-checkout"');
    expect(notice).toBeGreaterThan(0);
    expect(box).toBeGreaterThan(notice);
    expect(form).toBeGreaterThan(box);
    expect(html).toMatch(/<div id="stripe-checkout" hidden><\/div>/);
    expect(html).toMatch(/<button[^>]*id="continue" disabled>/);
    // Stripe.js isn't loaded by the page itself; the script adds it after the box is ticked.
    expect(html).not.toMatch(/<script[^>]+js\.stripe\.com/);
  });

  it("allows Stripe only on the checkout page", () => {
    for (const [name, html] of Object.entries(pages)) {
      const policy = csp(html);
      expect(policy, name).toContain("default-src 'self'");
      expect(policy, name).toContain("object-src 'none'");
      if (name === "checkout/index.html") expect(policy).toContain("https://js.stripe.com");
      else {
        expect(policy, name).not.toContain("stripe");
        expect(policy, name).toContain("frame-src 'none'");
      }
      expect(policy, name).not.toContain("'unsafe-inline'");
      expect(policy, name).not.toContain("'unsafe-eval'");
    }
  });

  it("runs no inline script and no inline event handlers", () => {
    for (const [name, html] of Object.entries(pages)) {
      for (const tag of html.match(/<script\b[^>]*>/g) ?? []) expect(tag, name).toMatch(/\bsrc="\/scripts\/[a-z-]+\.js"/);
      expect(html, name).not.toMatch(/\son[a-z]+\s*=/i);
      expect(html, name).not.toMatch(/style="/);
    }
  });

  it("keeps the admin area out of search engines and hides every admin link until the server says it's allowed", () => {
    for (const [name, html] of Object.entries(pages)) {
      if (!name.startsWith("admin/")) continue;
      expect(html, name).toContain('<meta name="robots" content="noindex">');
      for (const li of html.match(/<li data-perm="[^"]+"[^>]*>/g) ?? []) expect(li, name).toContain("hidden");
    }
  });

  it("never writes HTML strings into a page from a script", () => {
    for (const f of walk(join(out, "scripts"))) {
      const js = readFileSync(f, "utf8");
      expect(js, f).not.toMatch(/\.(innerHTML|outerHTML)\s*=|insertAdjacentHTML|document\.write/);
    }
  });
});
