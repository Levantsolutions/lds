/**
 * Shows website-page HTML made by the server's Markdown renderer. The server
 * already escapes everything; this checks again in the browser, keeping only
 * a short list of tags and safe links, and copying text as text. Nothing is
 * ever assigned to innerHTML of the live page.
 */
const TAGS = new Set(["H2", "H3", "H4", "P", "STRONG", "EM", "CODE", "A", "UL", "OL", "LI", "BLOCKQUOTE", "HR", "BR"]);

function safeHref(href: string): boolean {
  return /^\/(?![/\\])/.test(href) || /^#/.test(href) || /^mailto:/i.test(href) || /^https:\/\//i.test(href);
}

function copy(from: Node, to: Node): void {
  for (const n of Array.from(from.childNodes)) {
    if (n.nodeType === Node.TEXT_NODE) {
      to.appendChild(document.createTextNode(n.textContent ?? ""));
    } else if (n.nodeType === Node.ELEMENT_NODE) {
      const el = n as Element;
      if (!TAGS.has(el.tagName)) {
        copy(el, to); // keep the words, drop the tag
        continue;
      }
      const out = document.createElement(el.tagName.toLowerCase());
      if (el.tagName === "A") {
        const href = el.getAttribute("href") ?? "";
        if (safeHref(href)) out.setAttribute("href", href);
        if (/^https:/i.test(href)) out.setAttribute("rel", "noopener noreferrer");
      }
      copy(el, out);
      to.appendChild(out);
    }
  }
}

export function showSafeHtml(target: HTMLElement, html: string): void {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  const frag = document.createDocumentFragment();
  copy(doc.body, frag);
  target.replaceChildren(frag);
}
