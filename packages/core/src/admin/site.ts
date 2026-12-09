/**
 * The control plane: website pages, editable text on fixed pages, the
 * announcement banner, and visitor analytics.
 *
 * Editing changes a draft; publishing copies the draft to what visitors see
 * and keeps a version, so any published version can be brought back.
 */
import { LIVE_TOTALS_SQL } from "../analytics";
import { json } from "../http";
import { renderMarkdown } from "../markdown";
import { BadInput, bad, isUuid, notFound, ok, oneOf, str, type Ctx, type Route } from "./router";
import { range } from "./reports";

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const NAV = ["none", "header", "footer"] as const;
const MAX_PAGES = 200;

/** Text on fixed pages that can be edited. Anything else is refused. */
export const CONTENT_KEYS: Record<string, { label: string; help: string; max: number; group: string }> = {
  "home.eyebrow": { label: "Small line above the headline", help: "Shown above the big headline on the home page.", max: 120, group: "Home page" },
  "home.headline": { label: "Headline", help: "The big line at the top of the home page.", max: 120, group: "Home page" },
  "home.lede": { label: "Introduction", help: "The paragraph under the headline.", max: 600, group: "Home page" },
  "home.caveat": { label: "Small print under the introduction", help: "", max: 400, group: "Home page" },
  "home.free_title": { label: "Sign-up box title, while Less Usage is free", help: "For example: Get started free. Shown while plans are switched off on the Plans page.", max: 80, group: "Home page" },
  "home.free_sub": { label: "Sign-up box subtitle, while Less Usage is free", help: "", max: 160, group: "Home page" },
  "home.trial_title": { label: "Sign-up box title, while plans are charged for", help: "For example: Start your free {trial_adj} trial. {trial_adj} and {trial} fill in the first plan's trial length; {price} its monthly price", max: 80, group: "Home page" },
  "home.trial_sub": { label: "Sign-up box subtitle, while plans are charged for", help: "", max: 160, group: "Home page" },
  "footer.text": { label: "Footer text", help: "Shown at the bottom of public pages.", max: 300, group: "Every page" },
  "banner.text": { label: "Announcement", help: "A strip across the top of public pages. Leave empty for none.", max: 200, group: "Announcement banner" },
  "banner.link": { label: "Announcement link", help: "Optional: a page on this site (/p/…) or an https:// address.", max: 300, group: "Announcement banner" },
  "banner.tone": { label: "Announcement style", help: "info, good or warn", max: 10, group: "Announcement banner" },
};

function pageFields(c: Ctx) {
  const title = str(c.body, "title", { max: 120, label: "The title" });
  const summary = str(c.body, "summary", { max: 300, label: "The summary", optional: true });
  const body = typeof c.body.body === "string" ? c.body.body : "";
  if (body.length > 100_000) throw new BadInput("The page is longer than 100,000 characters.");
  const nav = c.body.nav === undefined ? "none" : oneOf(c.body.nav, NAV, "Where the page is linked");
  const order = c.body.nav_order === undefined ? 100 : Number(c.body.nav_order);
  if (!Number.isInteger(order) || order < 0 || order > 1000) throw new BadInput("The menu position is a whole number from 0 to 1000.");
  return { title, summary, body, nav, order };
}

function slugOf(v: unknown): string {
  if (typeof v !== "string" || !SLUG.test(v) || v.length > 60) throw new BadInput("The web address may use lowercase letters, numbers and single dashes, up to 60 characters.");
  return v;
}

async function listPages(c: Ctx): Promise<Response> {
  const { rows } = await c.db.query(
    `SELECT p.id, p.slug, p.title, p.nav, p.nav_order, p.published_at, p.updated_at, u.email AS updated_by,
            (p.published_body IS NOT NULL) AS published,
            (p.published_body IS NOT NULL AND (p.title, p.summary, p.body) IS DISTINCT FROM (p.published_title, p.published_summary, p.published_body)) AS has_changes
       FROM site_pages p LEFT JOIN users u ON u.id = p.updated_by ORDER BY p.nav, p.nav_order, p.title`,
  );
  return json(200, { pages: rows });
}

async function getPage(c: Ctx): Promise<Response> {
  if (!isUuid(c.params.id)) return notFound("That page");
  const { rows } = await c.db.query("SELECT * FROM site_pages WHERE id = $1", [c.params.id]);
  if (!rows.length) return notFound("That page");
  const versions = await c.db.query(
    "SELECT v.id, v.title, v.published_at, u.email AS published_by FROM site_page_versions v LEFT JOIN users u ON u.id = v.published_by WHERE v.page_id = $1 ORDER BY v.id DESC LIMIT 50",
    [c.params.id],
  );
  return json(200, { page: rows[0], versions: versions.rows });
}

async function createPage(c: Ctx): Promise<Response> {
  const slug = slugOf(c.body.slug);
  const f = pageFields(c);
  const { rows: count } = await c.db.query<{ n: number }>("SELECT count(*)::int AS n FROM site_pages");
  if (count[0]!.n >= MAX_PAGES) return bad(`There are already ${MAX_PAGES} pages. Delete some first.`);
  const { rows } = await c.db.query<{ id: string }>(
    `INSERT INTO site_pages (slug, title, summary, body, nav, nav_order, updated_by) VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (slug) DO NOTHING RETURNING id`,
    [slug, f.title, f.summary, f.body, f.nav, f.order, c.staff.userId],
  );
  if (!rows.length) return bad("Another page already uses that web address.");
  await c.audit("site.page_create", null, { page: rows[0]!.id, slug });
  return ok({ ok: true, id: rows[0]!.id });
}

async function savePage(c: Ctx): Promise<Response> {
  if (!isUuid(c.params.id)) return notFound("That page");
  const slug = slugOf(c.body.slug);
  const f = pageFields(c);
  try {
    const { rowCount } = await c.db.query(
      "UPDATE site_pages SET slug = $2, title = $3, summary = $4, body = $5, nav = $6, nav_order = $7, updated_by = $8, updated_at = now() WHERE id = $1",
      [c.params.id, slug, f.title, f.summary, f.body, f.nav, f.order, c.staff.userId],
    );
    if (!rowCount) return notFound("That page");
  } catch (err) {
    if ((err as { code?: string }).code === "23505") return bad("Another page already uses that web address.");
    throw err;
  }
  await c.audit("site.page_save", null, { page: c.params.id, slug });
  return ok();
}

async function publish(c: Ctx): Promise<Response> {
  if (!isUuid(c.params.id)) return notFound("That page");
  const done = await c.db.tx(async (q) => {
    const { rows } = await q.query<{ slug: string; title: string; summary: string; body: string }>(
      `UPDATE site_pages SET published_title = title, published_summary = summary, published_body = body, published_at = now(), updated_at = now()
        WHERE id = $1 RETURNING slug, title, summary, body`,
      [c.params.id],
    );
    const p = rows[0];
    if (!p) return null;
    await q.query("INSERT INTO site_page_versions (page_id, title, summary, body, published_by) VALUES ($1, $2, $3, $4, $5)", [c.params.id, p.title, p.summary, p.body, c.staff.userId]);
    await c.audit("site.page_publish", null, { page: c.params.id, slug: p.slug }, q);
    return p.slug;
  });
  return done ? ok({ ok: true, url: `/p/${done}` }) : notFound("That page");
}

async function unpublish(c: Ctx): Promise<Response> {
  if (!isUuid(c.params.id)) return notFound("That page");
  const { rows } = await c.db.query<{ slug: string }>(
    "UPDATE site_pages SET published_title = NULL, published_summary = NULL, published_body = NULL, published_at = NULL, updated_at = now() WHERE id = $1 RETURNING slug",
    [c.params.id],
  );
  if (!rows.length) return notFound("That page");
  await c.audit("site.page_unpublish", null, { page: c.params.id, slug: rows[0]!.slug });
  return ok();
}

async function deletePage(c: Ctx): Promise<Response> {
  if (!isUuid(c.params.id)) return notFound("That page");
  const { rows } = await c.db.query<{ slug: string }>("DELETE FROM site_pages WHERE id = $1 RETURNING slug", [c.params.id]);
  if (!rows.length) return notFound("That page");
  await c.audit("site.page_delete", null, { page: c.params.id, slug: rows[0]!.slug });
  return ok();
}

/** Puts a published version back into the draft (publish again to make it live). */
async function restore(c: Ctx): Promise<Response> {
  if (!isUuid(c.params.id) || !/^\d{1,18}$/.test(c.params.version ?? "")) return notFound("That version");
  const { rowCount } = await c.db.query(
    `UPDATE site_pages p SET title = v.title, summary = v.summary, body = v.body, updated_by = $3, updated_at = now()
       FROM site_page_versions v WHERE p.id = $1 AND v.id = $2 AND v.page_id = p.id`,
    [c.params.id, c.params.version, c.staff.userId],
  );
  if (!rowCount) return notFound("That version");
  await c.audit("site.page_restore", null, { page: c.params.id, version: c.params.version });
  return ok();
}

/** The draft as visitors would see it. */
async function preview(c: Ctx): Promise<Response> {
  const body = typeof c.body.body === "string" ? c.body.body.slice(0, 100_000) : "";
  return json(200, { html: renderMarkdown(body) });
}

async function content(c: Ctx): Promise<Response> {
  const { rows } = await c.db.query<{ key: string; draft: string; published: string | null; updated_at: string; published_at: string | null }>(
    "SELECT key, draft, published, updated_at, published_at FROM site_content",
  );
  const byKey = new Map(rows.map((r) => [r.key, r]));
  return json(200, {
    items: Object.entries(CONTENT_KEYS).map(([key, def]) => ({ key, ...def, draft: byKey.get(key)?.draft ?? null, published: byKey.get(key)?.published ?? null, published_at: byKey.get(key)?.published_at ?? null })),
  });
}

function contentValue(key: string, v: unknown): string {
  const def = CONTENT_KEYS[key];
  if (!def) throw new BadInput("That isn't text that can be edited.");
  if (typeof v !== "string") throw new BadInput(`${def.label} is missing.`);
  const t = v.trim();
  if (t.length > def.max) throw new BadInput(`${def.label} is longer than ${def.max} characters.`);
  if (key === "banner.tone" && t && !["info", "good", "warn"].includes(t)) throw new BadInput("The style is info, good or warn.");
  if (key === "banner.link" && t && !/^\/(?![/\\])[A-Za-z0-9\-._~/?=&%#]*$/.test(t) && !/^https:\/\/[^\s<>"']+$/.test(t)) {
    throw new BadInput("The link must be a page on this site (starting with /) or an https:// address.");
  }
  return t;
}

/** Saves drafts: {items: {key: text}}. An empty text means "use the built-in wording". */
async function saveContent(c: Ctx): Promise<Response> {
  const items = c.body.items;
  if (!items || typeof items !== "object" || Array.isArray(items)) return bad("Nothing to save.");
  const entries = Object.entries(items as Record<string, unknown>).map(([k, v]) => [k, contentValue(k, v)] as const);
  if (!entries.length) return bad("Nothing to save.");
  await c.db.tx(async (q) => {
    for (const [k, v] of entries) {
      await q.query(
        "INSERT INTO site_content (key, draft, updated_by) VALUES ($1, $2, $3) ON CONFLICT (key) DO UPDATE SET draft = EXCLUDED.draft, updated_by = EXCLUDED.updated_by, updated_at = now()",
        [k, v, c.staff.userId],
      );
    }
    await c.audit("site.content_save", null, { keys: entries.map(([k]) => k) }, q);
  });
  return ok();
}

async function publishContent(c: Ctx): Promise<Response> {
  const { rows } = await c.db.query<{ key: string }>(
    "UPDATE site_content SET published = draft, published_at = now() WHERE published IS DISTINCT FROM draft RETURNING key",
  );
  await c.audit("site.content_publish", null, { keys: rows.map((r) => r.key) });
  return ok({ ok: true, published: rows.length });
}

// Analytics ------------------------------------------------------------------------

async function analytics(c: Ctx): Promise<Response> {
  const { from, to } = range(c.query);
  const { rows } = await c.db.query<{ day: string; dim: string; key: string; views: number; visitors: number; visits: number }>(
    `SELECT to_char(day, 'YYYY-MM-DD') AS day, dim, key, views, visitors, visits FROM site_view_daily WHERE day BETWEEN $1 AND $2
     UNION ALL
     SELECT to_char(day, 'YYYY-MM-DD'), dim, key, views, visitors, visits FROM (${LIVE_TOTALS_SQL}) live`,
    [from, to],
  );
  const daily = new Map<string, { views: number; visitors: number; visits: number }>();
  const sums: Record<string, Map<string, { views: number; visitors: number }>> = { path: new Map(), country: new Map(), device: new Map(), referrer: new Map(), hour: new Map() };
  const weekdayHour: number[][] = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  for (const r of rows) {
    if (r.dim === "total") {
      const d = daily.get(r.day) ?? { views: 0, visitors: 0, visits: 0 };
      d.views += r.views;
      d.visitors += r.visitors;
      d.visits += r.visits;
      daily.set(r.day, d);
      continue;
    }
    const m = sums[r.dim];
    if (!m) continue;
    const s = m.get(r.key) ?? { views: 0, visitors: 0 };
    s.views += r.views;
    s.visitors += r.visitors;
    m.set(r.key, s);
    if (r.dim === "hour" && r.key !== "") weekdayHour[new Date(`${r.day}T12:00:00Z`).getUTCDay()]![Number(r.key)]! += r.views;
  }
  const top = (m: Map<string, { views: number; visitors: number }>, n: number) =>
    [...m.entries()].map(([key, v]) => ({ key, ...v })).sort((a, b) => b.views - a.views).slice(0, n);
  const days = [...daily.entries()].map(([day, v]) => ({ day, ...v })).sort((a, b) => a.day.localeCompare(b.day));
  const total = days.reduce((a, d) => ({ views: a.views + d.views, visitor_days: a.visitor_days + d.visitors, visits: a.visits + d.visits }), { views: 0, visitor_days: 0, visits: 0 });
  return json(200, {
    from,
    to,
    total,
    daily: days,
    pages: top(sums.path!, 50),
    countries: top(sums.country!, 100),
    devices: top(sums.device!, 3),
    referrers: top(sums.referrer!, 30),
    hours: Array.from({ length: 24 }, (_, h) => ({ hour: h, views: sums.hour!.get(String(h))?.views ?? 0 })),
    weekday_hour: weekdayHour,
  });
}

const EDIT = ["site.edit", "site.publish"] as ("site.edit" | "site.publish")[];

export const siteRoutes: Route[] = [
  { method: "GET", path: "/site/pages", perm: EDIT, handler: listPages },
  { method: "POST", path: "/site/pages", perm: "site.edit", maxBody: 256 * 1024, handler: createPage },
  { method: "POST", path: "/site/preview", perm: EDIT, maxBody: 256 * 1024, handler: preview },
  { method: "GET", path: "/site/pages/:id", perm: EDIT, handler: getPage },
  { method: "POST", path: "/site/pages/:id", perm: "site.edit", maxBody: 256 * 1024, handler: savePage },
  { method: "POST", path: "/site/pages/:id/publish", perm: "site.publish", handler: publish },
  { method: "POST", path: "/site/pages/:id/unpublish", perm: "site.publish", handler: unpublish },
  { method: "POST", path: "/site/pages/:id/delete", perm: "site.publish", handler: deletePage },
  { method: "POST", path: "/site/pages/:id/restore/:version", perm: "site.edit", handler: restore },
  { method: "GET", path: "/site/content", perm: EDIT, handler: content },
  { method: "POST", path: "/site/content", perm: "site.edit", handler: saveContent },
  { method: "POST", path: "/site/content/publish", perm: "site.publish", handler: publishContent },
  { method: "GET", path: "/analytics", perm: "analytics.view", handler: analytics },
];
