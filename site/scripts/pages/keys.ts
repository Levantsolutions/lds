/** Connected apps: the apps allowed to use Less Usage (one key each), disconnect, and a hand-made key for command-line setups. */
import { ApiError, getJSON, postJSON } from "../lib/api";
import { $, h, notice, toast } from "../lib/dom";
import { copyText } from "../lib/copy";
import { date, dateTime } from "../lib/format";
import { startShell } from "../lib/shell";

interface Key {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
}

const MAX = 10;

function errorText(err: unknown): string {
  return err instanceof ApiError ? err.message : "Something went wrong. Please try again.";
}

async function main(): Promise<void> {
  await startShell();
  const list = $("#keys");
  const newBtn = $("#new-key") as HTMLButtonElement;
  const createDialog = $("#create-dialog") as HTMLDialogElement;
  const revokeDialog = $("#revoke-dialog") as HTMLDialogElement;
  let keys: Key[] = [];
  let revoking: Key | null = null;

  function render(): void {
    $("#keys-count").textContent = keys.length ? `${keys.length} connected (up to ${MAX}).` : "None yet.";
    newBtn.disabled = keys.length >= MAX;
    newBtn.title = keys.length >= MAX ? "You have 10 keys. Switch one off to create another." : "";
    if (keys.length === 0) {
      list.replaceChildren(h("div", { class: "empty" }, h("strong", {}, "No apps connected yet"), h("span", {}, "Add Less Usage to Claude or your code editor, then click Allow. ", h("a", { href: "/app/install.html" }, "Show me how"))));
      return;
    }
    list.replaceChildren(
      h(
        "table",
        { class: "table" },
        h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "App"), h("th", { scope: "col" }, "Key"), h("th", { scope: "col" }, "Connected"), h("th", { scope: "col" }, "Last used"), h("th", { scope: "col" }, h("span", { class: "visually-hidden" }, "Actions")))),
        h(
          "tbody",
          {},
          ...keys.map((k) => {
            const btn = h("button", { class: "btn btn-danger btn-sm", type: "button" }, "Disconnect");
            btn.setAttribute("aria-label", `Disconnect ${k.name}`);
            btn.addEventListener("click", () => {
              revoking = k;
              $("#revoke-text").textContent = `“${k.name}” (${k.prefix}…) stops using Less Usage straight away. The app itself carries on as normal. To use Less Usage there again, connect it again.`;
              $("#revoke-error").replaceChildren();
              revokeDialog.showModal();
            });
            return h(
              "tr",
              {},
              h("td", {}, h("strong", {}, k.name)),
              h("td", {}, h("code", {}, `${k.prefix}…`)),
              h("td", { class: "muted" }, date(k.createdAt)),
              h("td", { class: "muted" }, k.lastUsedAt ? dateTime(k.lastUsedAt) : "Not used yet"),
              h("td", { class: "num" }, btn),
            );
          }),
        ),
      ),
    );
  }

  async function refresh(): Promise<void> {
    try {
      keys = (await getJSON<{ keys: Key[] }>("/api/keys")).keys;
      render();
    } catch (err) {
      $("#page-msg").replaceChildren(notice("bad", "Couldn't load your keys", errorText(err)));
    }
  }

  newBtn.addEventListener("click", () => {
    ($("#key-name") as HTMLInputElement).value = "";
    $("#create-error").replaceChildren();
    createDialog.showModal();
  });
  $("#create-cancel").addEventListener("click", () => createDialog.close());
  ($("#create-form") as HTMLFormElement).addEventListener("submit", async (e) => {
    e.preventDefault();
    const submit = $("#create-submit") as HTMLButtonElement;
    submit.disabled = true;
    try {
      const name = ($("#key-name") as HTMLInputElement).value.trim();
      const created = await postJSON<{ key: string }>("/api/keys", { name });
      createDialog.close();
      $("#reveal-key").textContent = created.key;
      const reveal = $("#reveal");
      reveal.hidden = false;
      reveal.focus();
      await refresh();
    } catch (err) {
      $("#create-error").replaceChildren(notice("bad", "Couldn't create the key", errorText(err)));
    } finally {
      submit.disabled = false;
    }
  });
  $("#copy-key").addEventListener("click", (e) => void copyText($("#reveal-key").textContent ?? "", e.currentTarget as HTMLButtonElement, $("#reveal-key")));
  $("#reveal-done").addEventListener("click", () => {
    $("#reveal-key").textContent = "";
    $("#reveal").hidden = true;
    newBtn.focus();
  });

  $("#revoke-cancel").addEventListener("click", () => revokeDialog.close());
  $("#revoke-confirm").addEventListener("click", async () => {
    if (!revoking) return;
    const btn = $("#revoke-confirm") as HTMLButtonElement;
    btn.disabled = true;
    try {
      await postJSON("/api/keys/revoke", { id: revoking.id });
      revokeDialog.close();
      toast(`“${revoking.name}” is switched off.`);
      await refresh();
    } catch (err) {
      $("#revoke-error").replaceChildren(notice("bad", "Couldn't switch off the key", errorText(err)));
    } finally {
      btn.disabled = false;
    }
  });

  await refresh();
}

void main();
