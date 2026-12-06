/** Allow a chat app (Claude.ai and others) to use Less Usage: one click sends it back with a one-time code. */
import { ApiError, getJSON, postJSON } from "../lib/api";
import { $, h, notice } from "../lib/dom";
import { startShell } from "../lib/shell";

interface Info {
  app_name: string;
  goes_back_to: string;
  expires_at: string;
  key_name: string;
  github_accounts: number;
}

const errorText = (err: unknown) => (err instanceof ApiError ? err.message : "Something went wrong. Please try again.");

async function main(): Promise<void> {
  await startShell();
  const r = new URLSearchParams(location.search).get("r") ?? "";
  if (!/^[A-Za-z0-9_-]{22}$/.test(r)) {
    $("#page-msg").replaceChildren(notice("warn", "This link isn’t complete", "Go back to the chat app and click Connect again. It opens the right page for you."));
    return;
  }
  let info: Info;
  try {
    info = await getJSON<Info>(`/api/oauth/info?r=${encodeURIComponent(r)}`);
  } catch (err) {
    $("#page-msg").replaceChildren(notice("warn", "Nothing to allow", errorText(err)));
    return;
  }
  $("#ask-app").textContent = info.app_name;
  $("#ask-host").textContent = info.goes_back_to;
  $("#ask-key").textContent = info.key_name;
  $("#ask-expires").textContent = new Date(info.expires_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (!info.github_accounts) {
    $("#ask-github").replaceChildren(
      notice("info", "No GitHub repositories shared yet", h("span", {}, "You can allow this now and share them afterwards on ", h("a", { href: "/app/github.html", target: "_blank", rel: "noopener" }, "Use in Claude.ai"), ".")),
    );
  }
  $("#ask").hidden = false;

  const allow = $("#allow") as HTMLButtonElement;
  const deny = $("#deny") as HTMLButtonElement;
  async function decide(yes: boolean): Promise<void> {
    allow.disabled = deny.disabled = true;
    try {
      const res = await postJSON<{ redirect: string }>("/api/oauth/decide", { r, allow: yes });
      $("#ask").hidden = true;
      $("#done-title").textContent = yes ? `${info.app_name} is connected` : "Not connected";
      $("#done-text").textContent = yes ? `Taking you back to ${info.goes_back_to}…` : `Taking you back to ${info.goes_back_to}. ${info.app_name} was not given access.`;
      $("#done").hidden = false;
      location.assign(res.redirect);
    } catch (err) {
      $("#page-msg").replaceChildren(notice("bad", yes ? "Couldn’t connect" : "Couldn’t record that", errorText(err)));
      allow.disabled = deny.disabled = false;
    }
  }
  allow.addEventListener("click", () => void decide(true));
  deny.addEventListener("click", () => void decide(false));
}

void main();
