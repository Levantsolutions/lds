/**
 * The public side of the website editor. Only published text is ever served.
 *
 *   GET /api/site               menu links and published text for public pages
 *   GET /api/site/page?slug=…   one published page, already turned into safe HTML
 *   POST /api/collect           the analytics beacon (see analytics.ts)
 */
import { loadFeatures } from "./features";
import { loadPlans, publicPlans } from "./plans";
import { loadPricing, publicPricing } from "./pricing-settings";
import type { Db } from "./db";
import { json } from "./http";
import { renderMarkdown } from "./markdown";

const CACHE = { "cache-control": "public, max-age=60" };
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export function createSiteRoutes(deps: { db: Db }) {
  const { db } = deps;

  async function site(req: Request): Promise<Response> {
    if (req.method !== "GET") return json(405, { error: { code: "method_not_allowed", message: "Not available." } });
    const [nav, content, pricing, plans, features] = await Promise.all([
      db.query<{ slug: string; title: string; nav: string }>(
        "SELECT slug, published_title AS title, nav FROM site_pages WHERE published_body IS NOT NULL AND nav <> 'none' ORDER BY nav_order, published_title LIMIT 40",
      ),
      db.query<{ key: string; published: string }>("SELECT key, published FROM site_content WHERE published IS NOT NULL AND published <> ''"),
      loadPricing(db),
      loadPlans(db),
      loadFeatures(db),
    ]);
    return json(
      200,
      {
        header: nav.rows.filter((r) => r.nav === "header").map(({ slug, title }) => ({ href: `/p/${slug}`, title })),
        footer: nav.rows.filter((r) => r.nav === "footer").map(({ slug, title }) => ({ href: `/p/${slug}`, title })),
        content: Object.fromEntries(content.rows.map((r) => [r.key, r.published])),
        // Prices and promotions from the admin area; the pages fill them into their wording.
        pricing: publicPricing(pricing),
        // Whether Less Usage charges for plans (off = free), and the plans on offer.
        plans: publicPlans(plans),
        // Which owner switches are on, so a page can show or hide what they cover (only on/off, nothing else).
        features: { github_connector: features.github_connector },
      },
      CACHE,
    );
  }

  async function page(req: Request): Promise<Response> {
    if (req.method !== "GET") return json(405, { error: { code: "method_not_allowed", message: "Not available." } });
    const slug = new URL(req.url).searchParams.get("slug") ?? "";
    if (!SLUG.test(slug) || slug.length > 60) return json(404, { error: { code: "not_found", message: "This page doesn't exist." } });
    const { rows } = await db.query<{ title: string; summary: string; body: string; published_at: string }>(
      "SELECT published_title AS title, published_summary AS summary, published_body AS body, published_at FROM site_pages WHERE slug = $1 AND published_body IS NOT NULL",
      [slug],
    );
    const p = rows[0];
    if (!p) return json(404, { error: { code: "not_found", message: "This page doesn't exist." } });
    return json(200, { title: p.title, summary: p.summary, html: renderMarkdown(p.body), published_at: p.published_at }, CACHE);
  }

  return { site, page };
}
