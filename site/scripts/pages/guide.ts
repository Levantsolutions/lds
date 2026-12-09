/** Getting started: the public setup guide. One tab per app, copy buttons, and wording for free or paid plans. */
import { getJSON, type Me } from "../lib/api";
import { wireCopyButtons } from "../lib/copy";
import { startPublic } from "../lib/public";

/** One tab per app. Without this script every panel shows, one under another. */
function appTabs(): void {
  const list = document.querySelector<HTMLElement>(".g-tabs");
  if (!list) return;
  const tabs = [...list.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  const first = tabs[0];
  if (!first) return;
  const select = (tab: HTMLButtonElement, focus: boolean) => {
    for (const t of tabs) {
      const on = t === tab;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
      const panel = document.getElementById(t.getAttribute("aria-controls") ?? "");
      if (panel) panel.hidden = !on;
    }
    if (focus) tab.focus();
  };
  tabs.forEach((tab, i) => {
    tab.addEventListener("click", () => select(tab, false));
    tab.addEventListener("keydown", (e) => {
      const to = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : null;
      if (to === null) return;
      e.preventDefault();
      select(tabs[(to + tabs.length) % tabs.length] ?? first, true);
    });
  });
  list.hidden = false;
  // Start on the visitor's likely app: an editor link (#editor, #cli) opens that tab.
  const wanted = tabs.find((t) => t.id === `gt-${location.hash.slice(1)}`);
  select(wanted ?? first, false);
}

async function main(): Promise<void> {
  startPublic();
  appTabs();
  const cli = document.getElementById("g-cli");
  if (cli) cli.textContent = `curl -fsSL ${location.origin}/install.sh | bash`;
  wireCopyButtons();
  try {
    const me = await getJSON<Me>("/api/me");
    if (!me.signed_in) return;
    // Signed in: step 1 is done, so the buttons lead into the account instead.
    const head = document.getElementById("head-link");
    if (head) head.textContent = "Open your account";
    const start = document.getElementById("cta-start") as HTMLAnchorElement | null;
    if (start) {
      start.textContent = "Open your account";
      start.href = "/app/";
    }
    document.getElementById("cta-console")?.setAttribute("hidden", "");
    for (const a of document.querySelectorAll<HTMLAnchorElement>('main a.btn[href="/#start"]')) {
      a.textContent = "Open your account";
      a.href = "/app/";
    }
  } catch {
    /* signed-out wording stays */
  }
}

void main();
