/** Use in Claude.ai: share GitHub repositories, then add the connector in Claude. */
import { ApiError, getJSON, postJSON } from "../lib/api";
import { wireCopyButtons } from "../lib/copy";
import { $, h, notice } from "../lib/dom";
import { startShell } from "../lib/shell";

interface Status {
  enabled: boolean;
  ready?: boolean;
  accounts?: Array<{ login: string }>;
  connector_url?: string;
  manage_url?: string;
}

const BACK: Record<string, ["good" | "warn" | "bad" | "info", string, string]> = {
  connected: ["good", "GitHub is connected", "Your shared repositories are ready. Now add Less Usage to Claude (step 2)."],
  cancelled: ["info", "GitHub wasn’t connected", "You cancelled on GitHub. Click Connect GitHub to try again."],
  failed: ["bad", "GitHub didn’t finish connecting", "Please click Connect GitHub to try again."],
  busy: ["warn", "GitHub is busy", "GitHub asked us to slow down. Please try again in a few minutes."],
  not_ready: ["warn", "Not ready yet", "The GitHub connection is still being set up on our side. Please try again later."],
  off: ["info", "Not available right now", "This feature is switched off at the moment."],
};

async function main(): Promise<void> {
  await startShell();
  const back = new URLSearchParams(location.search).get("github");
  if (back && BACK[back]) {
    const [kind, title, text] = BACK[back];
    $("#page-msg").replaceChildren(notice(kind, title, text));
    history.replaceState(null, "", location.pathname);
  }

  let s: Status;
  try {
    s = await getJSON<Status>("/api/github/status");
  } catch (err) {
    $("#page-msg").replaceChildren(notice("bad", "Couldn’t load this page", err instanceof ApiError ? err.message : "Please refresh to try again."));
    return;
  }
  if (!s.enabled) {
    $("#off").replaceChildren(notice("info", "Not available right now", "Using Less Usage inside Claude.ai is switched off at the moment. Your other apps work as usual."));
    $("#off").hidden = false;
    return;
  }
  for (const id of ["#step-github", "#step-claude", "#step-ask", "#step-off"]) $(id).hidden = false;
  if (s.connector_url) $("#mcp-url").textContent = s.connector_url;
  wireCopyButtons();

  const accounts = s.accounts ?? [];
  const badge = $("#gh-badge");
  if (accounts.length) {
    badge.className = "badge badge-good";
    badge.textContent = "Connected";
    $("#gh-accounts").replaceChildren(
      h("p", {}, "Shared from: ", ...accounts.flatMap((a, i) => [i ? ", " : "", h("strong", {}, a.login)])),
    );
    $("#gh-connect").textContent = "Refresh from GitHub";
    $("#gh-connect").className = "btn btn-secondary";
    $("#gh-manage").hidden = false;
    $("#gh-disconnect").hidden = false;
  } else {
    badge.className = "badge badge-info";
    badge.textContent = "Not connected";
  }
  if (s.ready === false) {
    ($("#gh-connect") as HTMLAnchorElement).removeAttribute("href");
    $("#gh-connect").setAttribute("aria-disabled", "true");
    $("#gh-accounts").replaceChildren(notice("warn", "Almost ready", "The GitHub connection is still being set up on our side. Please check back soon."));
  }

  const disc = $("#gh-disconnect") as HTMLButtonElement;
  disc.addEventListener("click", async () => {
    if (!confirm("Stop sharing your GitHub repositories with Less Usage? Claude can’t read them through Less Usage until you connect again.")) return;
    disc.disabled = true;
    try {
      await postJSON("/api/github/disconnect", {});
      location.reload();
    } catch (err) {
      $("#page-msg").replaceChildren(notice("bad", "Couldn’t disconnect", err instanceof ApiError ? err.message : "Please try again."));
      disc.disabled = false;
    }
  });
}

void main();
