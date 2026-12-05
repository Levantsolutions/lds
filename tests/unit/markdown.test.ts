/** The website page format: only a fixed set of tags comes out, and links are limited to safe addresses. */
import { describe, expect, it } from "vitest";
import { cleanPath, csvCell, deviceFrom, localHour, referrerHost, renderMarkdown, safeHref } from "../../packages/core/src/index";

describe("website page text", () => {
  it("formats headings, lists, emphasis, quotes and links", () => {
    const html = renderMarkdown("# Title\n\nHello **bold** and *it*.\n\n- a\n- b\n\n1. one\n\n> quoted\n\n---\n\n[site](https://example.com) `x<y`");
    expect(html).toContain("<h2>Title</h2>");
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("<em>it</em>");
    expect(html).toContain("<ul><li>a</li><li>b</li></ul>");
    expect(html).toContain("<ol><li>one</li></ol>");
    expect(html).toContain("<blockquote><p>quoted</p></blockquote>");
    expect(html).toContain("<hr>");
    expect(html).toContain('<a href="https://example.com/" rel="noopener noreferrer">site</a>');
    expect(html).toContain("<code>x&lt;y</code>");
  });

  it.each([
    "<script>alert(1)</script>",
    '<img src=x onerror="alert(1)">',
    "[x](javascript:alert(1))",
    "[x](data:text/html,<script>alert(1)</script>)",
    "[x](//evil.example)",
    '[x](https://ok.example" onmouseover="alert(1))',
    "<a href='https://evil'>x</a>",
  ])("can't carry markup or scripts: %s", (src) => {
    const html = renderMarkdown(src);
    const tags = html.match(/<\/?([a-z0-9]+)/g)?.map((t) => t.replace(/[</]/g, "")) ?? [];
    for (const t of tags) expect(["p", "h2", "h3", "h4", "strong", "em", "code", "a", "ul", "ol", "li", "blockquote", "hr"]).toContain(t);
    // Anything dangerous comes out as visible, escaped text: no tag carries an event, a source or a style,
    // and no link goes anywhere unsafe.
    expect(html).not.toMatch(/<[^>]*\s(on[a-z]+|src|style)=/i);
    for (const href of html.match(/href="[^"]*"/g) ?? []) expect(href).toMatch(/^href="(https:\/\/|\/[^/]|mailto:|#)/);
  });

  it("allows only https, mailto and same-site links", () => {
    expect(safeHref("/p/faq")).toBe("/p/faq");
    expect(safeHref("mailto:help@example.com")).toBe("mailto:help@example.com");
    expect(safeHref("http://example.com")).toBeNull();
    expect(safeHref("https://user:pw@example.com")).toBeNull();
    expect(safeHref("//evil.example")).toBeNull();
  });
});

describe("analytics helpers", () => {
  it("counts public pages only, without query strings", () => {
    expect(cleanPath("/privacy.html?x=1")).toBe("/privacy");
    expect(cleanPath("/index.html")).toBe("/");
    expect(cleanPath("/app/keys.html")).toBeNull();
    expect(cleanPath("/admin/")).toBeNull();
    expect(cleanPath("//evil")).toBeNull();
    expect(cleanPath("/<script>")).toBeNull();
  });
  it("keeps only the referring site's name, never the full address", () => {
    expect(referrerHost("https://www.google.com/search?q=secret", "lessusage.netlify.app")).toBe("google.com");
    expect(referrerHost("https://lessusage.netlify.app/x", "lessusage.netlify.app")).toBeNull();
    expect(referrerHost("javascript:alert(1)", "x")).toBeNull();
  });
  it("works out the visitor's local hour and device", () => {
    expect(localHour("Asia/Dubai", new Date("2026-12-01T15:30:00Z"))).toBe(19);
    expect(localHour("Not/AZone", new Date())).toBeNull();
    expect(deviceFrom(390, "Mozilla/5.0 (iPhone; Mobile)")).toBe("mobile");
    expect(deviceFrom(1400, "Mozilla/5.0 (Macintosh)")).toBe("desktop");
    expect(deviceFrom(820, "Mozilla/5.0 (iPad)")).toBe("tablet");
  });
});

describe("spreadsheet downloads", () => {
  it("defuses cells a spreadsheet would run as formulas", () => {
    expect(csvCell("=SUM(A1)")).toBe("'=SUM(A1)");
    expect(csvCell("+1")).toBe("'+1");
    expect(csvCell("@x")).toBe("'@x");
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
    expect(csvCell(null)).toBe("");
  });
});
