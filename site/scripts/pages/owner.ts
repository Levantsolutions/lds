/** The owner's hidden sign-in page: sign in, or set it up the first time. */
import { ApiError, getJSON, postJSON } from "../lib/api";
import { $, h, notice } from "../lib/dom";

interface Status {
  set_up: boolean;
  can_set_up: boolean;
  recovery: boolean;
}

const msg = (kind: "info" | "warn" | "good" | "bad", title: string, body?: string) => {
  $("#o-msg").replaceChildren(notice(kind, title, body));
};
const clearMsg = () => $("#o-msg").replaceChildren();
const val = (id: string) => ($(id) as HTMLInputElement).value;
const busy = (id: string, on: boolean) => (($(id) as HTMLButtonElement).disabled = on);
const reason = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong. Please try again.");

function showLogin(): void {
  $("#o-title").textContent = "Sign in";
  $("#o-lede").textContent = "Owner access to the Less Usage control panel.";
  $("#login").hidden = false;
  ($("#l-user") as HTMLInputElement).focus();
  $("#login").addEventListener("submit", async (e) => {
    e.preventDefault();
    clearMsg();
    const username = val("#l-user");
    const password = val("#l-pass");
    const code = val("#l-code");
    if (!username || !password || !code) return msg("warn", "Please fill in all three boxes.");
    busy("#l-go", true);
    try {
      const r = await postJSON<{ go: string; recovery_codes_left: number | null }>("/api/owner/login", { username, password, code });
      if (r.recovery_codes_left === null) return location.assign(r.go);
      // Signed in with a recovery code: say how many are left before going on.
      $("#login").hidden = true;
      msg("warn", `You have ${r.recovery_codes_left} recovery codes left.`, "To get a new set, set LESSUSAGE_OWNER_RECOVERY to auth0 in Netlify, sign in the usual way, and open this page again to set it up afresh.");
      $("#o-msg").append(h("a", { class: "btn btn-primary", href: r.go }, "Open the control panel"));
    } catch (err) {
      ($("#l-code") as HTMLInputElement).value = "";
      msg("bad", reason(err));
      busy("#l-go", false);
    }
  });
}

function showNeed(): void {
  $("#o-title").textContent = "Owner sign-in";
  $("#o-lede").textContent = "This page isn’t set up yet.";
  $("#need").hidden = false;
  ($("#need-go") as HTMLAnchorElement).href = `/api/auth/login?mfa=1&return_to=${encodeURIComponent(location.pathname)}`;
}

function showSetup(again: boolean): void {
  $("#o-title").textContent = again ? "Set up your owner sign-in again" : "Set up your owner sign-in";
  $("#o-lede").textContent = again
    ? "This replaces your username, password, authenticator and recovery codes."
    : "Once it’s set up, this page is the only way to open the control panel as owner.";
  $("#setup").hidden = false;
  let started = false;
  $("#setup").addEventListener("submit", async (e) => {
    e.preventDefault();
    clearMsg();
    const username = val("#s-user").trim().toLowerCase();
    const password = val("#s-pass");
    if (!/^[a-z0-9._-]{3,64}$/.test(username)) return msg("warn", "Use 3 to 64 letters, numbers, dots, dashes or underscores for the username.");
    if (password.length < 12) return msg("warn", "Use a password of at least 12 characters.");
    if (password.toLowerCase().includes(username)) return msg("warn", "The password can’t contain the username.");
    if (password !== val("#s-pass2")) return msg("warn", "The two passwords don’t match.");
    busy("#s-go", true);
    try {
      if (!started) {
        const r = await postJSON<{ qr: string; key: string }>("/api/owner/setup/start");
        ($("#s-qr") as HTMLImageElement).src = r.qr;
        $("#s-key").textContent = r.key;
        $("#s-qr-step").hidden = false;
        $("#s-go").textContent = "Finish setup";
        started = true;
        ($("#s-code") as HTMLInputElement).focus();
        return;
      }
      const code = val("#s-code").replace(/\s/g, "");
      if (!/^\d{6}$/.test(code)) return msg("warn", "Type the 6-digit code your authenticator app shows.");
      const r = await postJSON<{ recovery_codes: string[] }>("/api/owner/setup/confirm", { username, password, code });
      $("#setup").hidden = true;
      $("#codes-list").replaceChildren(...r.recovery_codes.map((c) => h("li", {}, h("code", {}, c))));
      $("#codes").hidden = false;
      $("#o-title").textContent = "You’re set up";
      $("#o-lede").textContent = "From now on, sign in as owner here, with your username, password and a 6-digit code.";
    } catch (err) {
      msg("bad", reason(err));
    } finally {
      busy("#s-go", false);
    }
  });
}

async function main(): Promise<void> {
  try {
    const s = await getJSON<Status>("/api/owner/status");
    if (s.can_set_up) return showSetup(s.set_up);
    if (s.set_up) {
      return showLogin();
    }
    showNeed();
  } catch (err) {
    msg("bad", reason(err));
  }
}

void main();
