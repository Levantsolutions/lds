/**
 * Building DOM safely: every piece of text goes in with textContent, never as
 * HTML, so nothing from the server (an email, a key name) can become markup.
 */
type Child = Node | string | number | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | boolean | undefined> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (k === "class") el.className = String(v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  append(el, ...children);
  return el;
}

export function append(el: Element, ...children: Child[]): void {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function $(selector: string, root: ParentNode = document): HTMLElement {
  const el = root.querySelector<HTMLElement>(selector);
  if (!el) throw new Error(`missing ${selector}`);
  return el;
}

export function setText(selector: string, text: string): void {
  $(selector).textContent = text;
}

const SVG = "http://www.w3.org/2000/svg";

export function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, ...children: (SVGElement | string)[]): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  for (const c of children) el.append(typeof c === "string" ? document.createTextNode(c) : c);
  return el;
}

const ICONS: Record<string, string[]> = {
  info: ["M12 11v5", "M12 8h.01", "circle:12,12,9"],
  warn: ["M12 3.5 2.5 20h19z", "M12 10v4", "M12 17h.01"],
  good: ["circle:12,12,9", "m8 12.2 2.8 2.8L16 9.5"],
  bad: ["circle:12,12,9", "m9 9 6 6", "m15 9-6 6"],
};

export function icon(name: keyof typeof ICONS): SVGSVGElement {
  const el = svg("svg", { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" });
  for (const d of ICONS[name] ?? []) {
    if (d.startsWith("circle:")) {
      const [cx, cy, r] = d.slice(7).split(",");
      el.append(svg("circle", { cx: cx!, cy: cy!, r: r! }));
    } else el.append(svg("path", { d }));
  }
  return el;
}

/** A notice with an icon and words (never colour alone). */
export function notice(kind: "info" | "warn" | "good" | "bad", title: string, body?: string | Node): HTMLElement {
  return h("div", { class: `notice notice-${kind}`, role: kind === "bad" || kind === "warn" ? "alert" : "status" }, icon(kind), h("div", {}, h("strong", {}, title), body ?? null));
}

export function toast(message: string): void {
  const region = document.getElementById("toasts");
  if (!region) return;
  const t = h("div", { class: "toast" }, message);
  region.append(t);
  setTimeout(() => t.remove(), 5_000);
}
