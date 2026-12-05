/** A website page written in the admin area, at /p/<address>. */
import { $, h } from "../lib/dom";
import { date } from "../lib/format";
import { startPublic } from "../lib/public";
import { showSafeHtml } from "../lib/safe-html";

async function main(): Promise<void> {
  startPublic();
  const slug = location.pathname.replace(/^\/p\//, "").replace(/\/$/, "");
  const body = $("#page-body");
  try {
    const res = await fetch(`/api/site/page?slug=${encodeURIComponent(slug)}`, { credentials: "omit" });
    if (!res.ok) throw new Error(String(res.status));
    const p = (await res.json()) as { title: string; summary: string; html: string; published_at: string };
    document.title = `${p.title} · Less Usage`;
    if (p.summary) document.querySelector('meta[name="description"]')?.setAttribute("content", p.summary);
    $("#page-title").textContent = p.title;
    $("#page-summary").textContent = p.summary;
    $("#page-summary").hidden = !p.summary;
    showSafeHtml(body, p.html);
    body.append(h("p", { class: "hint" }, `Last updated ${date(p.published_at)}`));
  } catch {
    document.title = "Page not found · Less Usage";
    $("#page-title").textContent = "Page not found";
    body.replaceChildren(h("p", {}, "This page doesn’t exist or has been taken down. ", h("a", { href: "/" }, "Go to the home page"), "."));
  }
}

void main();
