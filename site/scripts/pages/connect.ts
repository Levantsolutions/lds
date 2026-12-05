/** Connect an app: one click on Allow hands the app its own key; nothing to copy. */
import { ApiError, getJSON, postJSON } from "../lib/api";
import { $, notice } from "../lib/dom";
import { startShell } from "../lib/shell";

interface Info {
  app_label: string;
  platform_label: string;
  key_name: string;
  expires_at: string;
  different_network: boolean;
  also_offered?: Array<{ id: string; label: string }>;
}

const CODE = /^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/;

function errorText(err: unknown): string {
  return err instanceof ApiError ? err.message : "Something went wrong. Please try again.";
}

function finish(title: string, text: string): void {
  $("#ask").hidden = true;
  $("#done-title").textContent = title;
  $("#done-text").textContent = text;
  $("#done").hidden = false;
}

async function main(): Promise<void> {
  await startShell();
  const code = (new URLSearchParams(location.search).get("code") ?? "").toUpperCase();
  if (!CODE.test(code)) {
    $("#page-msg").replaceChildren(notice("warn", "This link isn’t complete", "Go back to the app and click Connect again. It opens the right page for you."));
    return;
  }

  let info: Info;
  try {
    info = await getJSON<Info>(`/api/connect/info?code=${encodeURIComponent(code)}`);
  } catch (err) {
    $("#page-msg").replaceChildren(notice("warn", "Nothing to connect", errorText(err)));
    return;
  }

  $("#ask-app").textContent = `${info.app_label} on your ${info.platform_label}`;
  $("#ask-key").textContent = info.key_name;
  $("#ask-expires").textContent = new Date(info.expires_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (info.different_network) {
    $("#ask-warn").replaceChildren(
      notice("warn", "This request came from a different network", "That can happen with a VPN or a phone hotspot. If you didn’t just click Connect on your own computer, choose Don’t allow."),
    );
  }
  // Other apps the asking app can set up on the same computer: ticked by default.
  const offered = info.also_offered ?? [];
  if (offered.length) {
    $("#ask-also-list").replaceChildren(
      ...offered.map((o) => {
        const label = document.createElement("label");
        label.className = "check";
        const box = document.createElement("input");
        box.type = "checkbox";
        box.checked = false; // the customer opts in to each app themselves
        box.value = o.id;
        box.name = "also";
        const text = document.createElement("span");
        text.textContent = o.label;
        label.append(box, text);
        return label;
      }),
    );
    $("#ask-also").hidden = false;
  }
  $("#ask").hidden = false;

  const allow = $("#allow") as HTMLButtonElement;
  const deny = $("#deny") as HTMLButtonElement;
  async function decide(yes: boolean): Promise<void> {
    allow.disabled = deny.disabled = true;
    try {
      const also = [...document.querySelectorAll<HTMLInputElement>('input[name="also"]:checked')].map((b) => b.value);
      await postJSON("/api/connect/decide", { code, allow: yes, also: yes ? also : [] });
      const more = yes && also.length ? ` It also turns on Less Usage for ${offered.filter((o) => also.includes(o.id)).map((o) => o.label.replace(/ \(.*\)$/, "")).join(" and ")}: start a new session there to begin saving.` : "";
      if (yes) {
        finish(`${info.app_label} is connected`, `Go back to ${info.app_label}: it finishes setting up by itself in a few seconds.${more}`);
        $("#done-next").hidden = false;
      }
      else finish("Not connected", `${info.app_label} was not given access. You can close this tab.`);
    } catch (err) {
      $("#page-msg").replaceChildren(notice("bad", yes ? "Couldn’t connect" : "Couldn’t record that", errorText(err)));
      allow.disabled = deny.disabled = false;
    }
  }
  allow.addEventListener("click", () => void decide(true));
  deny.addEventListener("click", () => void decide(false));
}

void main();
