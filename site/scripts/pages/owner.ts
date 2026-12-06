/** The owner's hidden sign-in page: username and password. */
import { ApiError, postJSON } from "../lib/api";
import { $, notice } from "../lib/dom";

const input = (id: string) => $(id) as HTMLInputElement;

$("#login").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("#o-msg").replaceChildren();
  const username = input("#l-user").value;
  const password = input("#l-pass").value;
  if (!username || !password) return void $("#o-msg").replaceChildren(notice("warn", "Please type your username and password."));
  const go = $("#l-go") as HTMLButtonElement;
  go.disabled = true;
  try {
    const r = await postJSON<{ go: string }>("/api/owner/login", { username, password });
    location.assign(r.go);
  } catch (err) {
    input("#l-pass").value = "";
    $("#o-msg").replaceChildren(notice("bad", err instanceof ApiError ? err.message : "Something went wrong. Please try again."));
    go.disabled = false;
  }
});
