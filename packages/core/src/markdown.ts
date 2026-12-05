/**
 * The text format for website pages the owner writes in the admin area: a
 * small, safe part of Markdown. Every character of the input is escaped; the
 * only HTML that comes out is the fixed set of tags below, and links may only
 * go to https:// addresses, mailto: or a path on this site. So a page can't
 * carry a script, even if an editor's account were misused.
 *
 *   # Heading / ## Heading / ### Heading
 *   **bold**, *italic*, `code`, [text](https://… or /path or mailto:…)
 *   - list item      1. numbered item      > quote      --- (a line)
 *   A blank line starts a new paragraph.
 */

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]!);

/** A link target we allow, or null. */
export function safeHref(raw: string): string | null {
  const u = raw.trim();
  if (/^\/(?![/\\])[A-Za-z0-9\-._~/?=&%#]*$/.test(u)) return u;
  if (/^#[A-Za-z0-9\-_]*$/.test(u)) return u;
  if (/^mailto:[^\s<>"']+@[^\s<>"']+$/i.test(u)) return u;
  try {
    const p = new URL(u);
    if (p.protocol === "https:" && !p.username && !p.password) return p.toString();
  } catch {
    /* not a URL */
  }
  return null;
}

function inline(text: string): string {
  // Code spans first, so nothing inside them is formatted.
  const parts = text.split(/(`[^`]+`)/g);
  return parts
    .map((part) => {
      if (/^`[^`]+`$/.test(part)) return `<code>${escapeHtml(part.slice(1, -1))}</code>`;
      let out = "";
      let rest = part;
      const link = /\[([^\]]{1,300})\]\(([^)\s]{1,500})\)/;
      for (let m = link.exec(rest); m; m = link.exec(rest)) {
        out += emphasis(escapeHtml(rest.slice(0, m.index)));
        const href = safeHref(m[2]!);
        const label = emphasis(escapeHtml(m[1]!));
        if (href) {
          const external = href.startsWith("https://");
          out += `<a href="${escapeHtml(href)}"${external ? ' rel="noopener noreferrer"' : ""}>${label}</a>`;
        } else out += label;
        rest = rest.slice(m.index + m[0].length);
      }
      return out + emphasis(escapeHtml(rest));
    })
    .join("");
}

/** Bold and italic on already-escaped text. */
function emphasis(s: string): string {
  return s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>");
}

export function renderMarkdown(src: string): string {
  const lines = src.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let para: string[] = [];
  let list: { tag: "ul" | "ol"; items: string[] } | null = null;
  let quote: string[] = [];

  const flushPara = () => {
    if (para.length) out.push(`<p>${inline(para.join(" "))}</p>`);
    para = [];
  };
  const flushList = () => {
    if (list) out.push(`<${list.tag}>${list.items.map((i) => `<li>${inline(i)}</li>`).join("")}</${list.tag}>`);
    list = null;
  };
  const flushQuote = () => {
    if (quote.length) out.push(`<blockquote><p>${inline(quote.join(" "))}</p></blockquote>`);
    quote = [];
  };
  const flush = () => {
    flushPara();
    flushList();
    flushQuote();
  };

  for (const raw of lines) {
    const line = raw.trimEnd();
    let m: RegExpExecArray | null;
    if (!line.trim()) {
      flush();
    } else if ((m = /^(#{1,3})\s+(.+)$/.exec(line))) {
      flush();
      const level = m[1]!.length + 1; // # → h2: the page title is the h1.
      out.push(`<h${level}>${inline(m[2]!)}</h${level}>`);
    } else if (/^(-{3,}|\*{3,})$/.test(line.trim())) {
      flush();
      out.push("<hr>");
    } else if ((m = /^\s*[-*]\s+(.+)$/.exec(line))) {
      flushPara();
      flushQuote();
      if (list?.tag !== "ul") flushList();
      list ??= { tag: "ul", items: [] };
      list.items.push(m[1]!);
    } else if ((m = /^\s*\d{1,3}[.)]\s+(.+)$/.exec(line))) {
      flushPara();
      flushQuote();
      if (list?.tag !== "ol") flushList();
      list ??= { tag: "ol", items: [] };
      list.items.push(m[1]!);
    } else if ((m = /^>\s?(.*)$/.exec(line))) {
      flushPara();
      flushList();
      quote.push(m[1]!);
    } else {
      flushList();
      flushQuote();
      para.push(line.trim());
    }
  }
  flush();
  return out.join("\n");
}
