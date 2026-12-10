/** Home: the sign-in panel, its plain-English outcomes, and the signed-in state. */
import { getJSON, type Me } from "../lib/api";
import { $, notice } from "../lib/dom";
import { date } from "../lib/format";
import { isFree } from "../lib/pricing";
import { startPublic } from "../lib/public";

const OUTCOMES: Record<string, ["info" | "warn" | "bad", string, string]> = {
  cancelled: ["info", "Sign-in cancelled", "No problem. You can start again whenever you like."],
  expired: ["warn", "That sign-in timed out", "It took longer than 10 minutes, or started in another browser. Please try again."],
  failed: ["bad", "We couldn’t sign you in", "Please try again. If it keeps happening, try the other sign-in option."],
  unavailable: ["bad", "Sign-in is unavailable right now", "Please try again in a few minutes. Your account and settings are safe."],
  verify_email: ["warn", "Please verify your email address", "We’ve sent you a link. Open it, then sign in again here."],
  no_email: ["bad", "We need an email address", "Your sign-in didn’t share one. Try another way to sign in."],
  suspended: ["bad", "This account is suspended", "Please contact Less Usage support to find out why and what to do next."],
  blocked: ["bad", "We can’t create an account from this network", "If you think this is a mistake, please contact Less Usage support."],
  signin_required: ["info", "Please sign in", "Sign in to open your Less Usage console."],
};

function safeReturn(v: string | null): string | null {
  return v && /^\/(?![/\\])[A-Za-z0-9\-._~/?=&%]*$/.test(v) && !v.startsWith("/api/") ? v : null;
}

/**
 * Tab rows on the home page ("Set up in three steps", and the journey section once it's on the page):
 * one panel at a time, arrow keys between tabs. Without this script every panel shows, one under another.
 */
function tabRows(): void {
  for (const list of document.querySelectorAll<HTMLElement>(".j-tabs")) {
    const tabs = [...list.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    const first = tabs[0];
    if (!first) continue;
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
    select(first, false);
  }
  // A button inside a panel can switch to another tab ("Show the desktop app steps").
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-show-tab]")) {
    b.addEventListener("click", () => {
      const tab = document.getElementById(b.dataset.showTab!);
      tab?.click();
      tab?.focus();
    });
  }
}

async function main(): Promise<void> {
  startPublic();
  tabRows();
  const q = new URLSearchParams(location.search);
  const outcome = q.get("auth");
  const msg = outcome ? OUTCOMES[outcome] : undefined;
  if (msg) {
    $("#auth-message").replaceChildren(notice(msg[0], msg[1], msg[2]));
    $("#auth-message").style.marginBottom = "18px";
    $("#start").focus();
  }

  // After signing in, go back to the console page that asked for it.
  const back = safeReturn(q.get("return_to"));
  if (back) {
    const suffix = `&return_to=${encodeURIComponent(back)}`;
    for (const id of ["#google", "#signin-link"]) {
      const a = $(id) as HTMLAnchorElement;
      a.href += suffix;
    }
    const form = $("#email-form") as HTMLFormElement;
    const input = document.createElement("input");
    input.type = "hidden";
    input.name = "return_to";
    input.value = back;
    form.append(input);
  }

  try {
    const me = await getJSON<Me>("/api/me");
    if (!me.signed_in) return;
    $("#signed-out").hidden = true;
    $("#signed-in").hidden = false;
    const link = $("#head-link") as HTMLAnchorElement;
    link.textContent = "Open console";
    link.href = "/app/";
    const p = me.plan;
    $("#welcome").textContent = "You’re in";
    $("#welcome-sub").textContent =
      isFree(me)
        ? `Signed in as ${me.email}. Less Usage is free.`
        : p?.status === "trialing" && p.trial_ends_at
        ? `Signed in as ${me.email}. Your free trial is active until ${date(p.trial_ends_at)}.`
        : p?.status === "active" || p?.status === "past_due"
          ? `Signed in as ${me.email}. Your plan is active.`
          : `Signed in as ${me.email}.`;
    if (outcome === null && !back) return;
    if (back && !msg) location.assign(back);
  } catch {
    /* signed-out view stays */
  }
}

void main();
