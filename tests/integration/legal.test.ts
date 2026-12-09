/**
 * The legal drafts (Terms, Privacy Policy, Acceptable Use) arrive as
 * unpublished Website pages: nobody sees them until the owner publishes them
 * from the admin area. Their text renders safely and agrees with what the
 * site says elsewhere.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NO_REFUNDS_NOTICE, createSiteRoutes, renderMarkdown } from "../../packages/core/src/index";
import { freshDb, type TestDb } from "../helpers/db";

let t: TestDb;
beforeAll(async () => {
  t = await freshDb();
});
afterAll(async () => {
  await t?.drop();
});

const SLUGS = ["terms", "privacy-policy", "acceptable-use"];

async function drafts() {
  const { rows } = await t.db.query<{ slug: string; body: string; published_body: string | null; nav: string }>(
    "SELECT slug, body, published_body, nav FROM site_pages WHERE slug = ANY($1) ORDER BY nav_order",
    [SLUGS],
  );
  return rows;
}

describe("legal drafts", () => {
  it("are waiting as unpublished drafts, so visitors see nothing until the owner publishes them", async () => {
    const rows = await drafts();
    expect(rows.map((r) => r.slug)).toEqual(SLUGS);
    const site = createSiteRoutes({ db: t.db });
    for (const r of rows) {
      expect(r.published_body).toBeNull();
      expect(r.nav).toBe("footer");
      expect((await site.page(new Request(`https://lessusage.test/api/site/page?slug=${r.slug}`))).status).toBe(404);
      // Each says it's a draft, and marks what the owner must confirm.
      expect(r.body).toMatch(/^\*\*Draft for review\.\*\*/);
      expect(r.body).toContain("[TO CONFIRM:");
    }
  });

  it("render to safe HTML with working links between them", async () => {
    for (const r of await drafts()) {
      const html = renderMarkdown(r.body);
      if (r.slug !== "acceptable-use") expect(html).toContain("<h2>");
      expect(html).not.toMatch(/<script|javascript:|on\w+=/i);
      for (const [, href] of html.matchAll(/href="([^"]+)"/g)) {
        if (href!.startsWith("/p/")) expect(SLUGS).toContain(href!.slice(3));
      }
    }
  });

  it("the Terms' no-refunds section says exactly what checkout and the website say", async () => {
    const terms = (await drafts()).find((r) => r.slug === "terms")!;
    expect(terms.body).toContain("# 8. No refunds");
    expect(terms.body).toContain(NO_REFUNDS_NOTICE);
  });

  it("the Terms draft says Less Usage is free now, and paid plans only if they're switched on", async () => {
    const terms = (await drafts()).find((r) => r.slug === "terms")!;
    expect(terms.body).toContain("# 4. The price of Less Usage");
    expect(terms.body).toContain("Less Usage itself is free at the moment: there is no plan to pay for.");
    expect(terms.body).toContain("You will never be charged for a plan you didn't choose.");
    expect(terms.body).not.toContain("# 4. Free trial and plan");
    expect(terms.body).not.toContain("Plan & billing");
    // Only the draft changed: visitors see nothing new until the owner publishes.
    expect(terms.published_body).toBeNull();
  });
});
