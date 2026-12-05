/**
 * Accepting a team invitation. The link's secret is after the # (never sent
 * to any server by the browser), kept in this tab while the person signs in,
 * then sent once to accept.
 */
import { ApiError, getJSON, type Me } from "../lib/api";
import { h, notice } from "../lib/dom";
import { wireMenus } from "../lib/shell";
import { api, errorText, view } from "../lib/admin";

const KEY = "lu.invite";

function store(v: string | null): void {
  try {
    if (v) sessionStorage.setItem(KEY, v);
    else sessionStorage.removeItem(KEY);
  } catch {
    /* private mode: the link must be opened after signing in */
  }
}
function stored(): string | null {
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  wireMenus();
  document.getElementById("side-role-meta")!.textContent = "Invitation";
  const fromLink = location.hash.slice(1);
  if (/^[A-Za-z0-9_-]{43}$/.test(fromLink)) {
    store(fromLink);
    history.replaceState(null, "", location.pathname);
  }
  const token = stored();
  if (!token) {
    view().replaceChildren(notice("warn", "This invitation link isn’t complete", "Open the whole link from the message you were sent, or ask for a new one."));
    return;
  }
  let me: Me;
  try {
    me = await getJSON<Me>("/api/me");
  } catch (err) {
    view().replaceChildren(notice("bad", "Couldn’t check your sign-in", errorText(err)));
    return;
  }
  const back = encodeURIComponent("/admin/accept.html");
  if (!me.signed_in) {
    view().replaceChildren(
      h(
        "div",
        { class: "stack" },
        h("h1", {}, "You’ve been invited to help run Less Usage"),
        h("p", {}, "Sign in (or create your sign-in) with the email address the invitation was sent to. You’ll be asked to set up two-step verification."),
        h("div", { class: "actions wrap" }, h("a", { class: "btn btn-primary", href: `/api/auth/login?mfa=1&screen_hint=signup&return_to=${back}` }, "Create my sign-in"), h("a", { class: "btn btn-secondary", href: `/api/auth/login?mfa=1&screen_hint=login&return_to=${back}` }, "I already have one")),
      ),
    );
    return;
  }
  const join = h("button", { class: "btn btn-primary", type: "button" }, "Join the team");
  const out = h("div", {});
  join.addEventListener("click", async () => {
    join.disabled = true;
    try {
      await api.post("/invites/accept", { token });
      store(null);
      location.assign("/admin/");
    } catch (err) {
      out.replaceChildren(notice("bad", "Couldn’t join", err instanceof ApiError ? err.message : errorText(err)));
      join.disabled = false;
    }
  });
  view().replaceChildren(h("div", { class: "stack" }, h("h1", {}, "Join the Less Usage team"), h("p", {}, `You’re signed in as ${me.email}.`), h("div", {}, join), out));
}

void main();
