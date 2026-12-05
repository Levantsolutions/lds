/**
 * Help & support: the customer's own requests to the team, and the replies.
 * Each customer only ever sees their own (the server checks every request).
 */
import { ApiError, getJSON, postJSON } from "../lib/api";
import { $, h, notice, toast } from "../lib/dom";
import { dateTime } from "../lib/format";
import { startShell } from "../lib/shell";

const STATUS: Record<string, [string, string]> = {
  open: ["With the team", "info"],
  waiting: ["Replied: your turn", "warn"],
  closed: ["Closed", "plain"],
};
const errorText = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong. Please try again.");
const badge = (s: string) => h("span", { class: `badge badge-${STATUS[s]?.[1] ?? "plain"}` }, STATUS[s]?.[0] ?? s);

async function list(): Promise<void> {
  const box = $("#help-view");
  try {
    const r = await getJSON<{ tickets: any[] }>("/api/support");
    if (!r.tickets.length) {
      box.replaceChildren(h("section", { class: "card" }, h("div", { class: "empty" }, h("strong", {}, "No requests yet"), "Stuck on something? Press “Ask for help” and tell us what’s happening.")));
      return;
    }
    box.replaceChildren(
      h(
        "section",
        { class: "card" },
        h(
          "div",
          { class: "table-wrap" },
          h(
            "table",
            { class: "table" },
            h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Request"), h("th", { scope: "col" }, "Status"), h("th", { scope: "col" }, "Last update"))),
            h(
              "tbody",
              {},
              ...r.tickets.map((t) => h("tr", {}, h("td", {}, h("a", { href: `/app/help.html?id=${t.id}` }, `#${t.number} ${t.subject}`)), h("td", {}, badge(t.status)), h("td", {}, dateTime(t.updated_at)))),
            ),
          ),
        ),
      ),
    );
  } catch (err) {
    box.replaceChildren(notice("bad", "Couldn’t load your requests", errorText(err)));
  }
}

async function one(id: string): Promise<void> {
  const box = $("#help-view");
  try {
    const r = await getJSON<{ ticket: any; messages: any[] }>(`/api/support/${encodeURIComponent(id)}`);
    const t = r.ticket;
    const text = h("textarea", { class: "input", rows: "5", maxlength: "10000", "aria-label": "Your reply" });
    const send = h("button", { class: "btn btn-primary", type: "button" }, t.status === "closed" ? "Reopen and send" : "Send");
    const close = h("button", { class: "btn btn-ghost", type: "button", hidden: t.status === "closed" }, "Close this request");
    send.addEventListener("click", async () => {
      send.disabled = true;
      try {
        await postJSON(`/api/support/${id}`, { body: text.value });
        toast("Sent. We’ll reply here.");
        await one(id);
      } catch (err) {
        toast(errorText(err));
        send.disabled = false;
      }
    });
    close.addEventListener("click", async () => {
      await postJSON(`/api/support/${id}`, { close: true }).catch(() => {});
      await one(id);
    });
    box.replaceChildren(
      h(
        "div",
        { class: "stack" },
        h("p", {}, h("a", { href: "/app/help.html" }, "← All requests")),
        h(
          "section",
          { class: "card" },
          h("div", { class: "card-head" }, h("div", {}, h("h2", {}, `#${t.number} ${t.subject}`), h("p", {}, badge(t.status), ` Opened ${dateTime(t.created_at)}`))),
          h(
            "div",
            { class: "card-pad" },
            h(
              "ol",
              { class: "thread" },
              ...r.messages.map((m) =>
                h("li", { class: `msg ${m.from_staff ? "msg-staff" : "msg-customer"}` }, h("div", { class: "msg-head" }, h("strong", {}, m.from_staff ? "Less Usage team" : "You"), h("span", { class: "muted" }, dateTime(m.created_at))), h("p", { class: "msg-body" }, m.body)),
              ),
            ),
          ),
        ),
        h("section", { class: "card" }, h("div", { class: "card-pad stack-sm" }, h("h2", {}, "Reply"), text, h("div", { class: "actions wrap" }, send, close))),
      ),
    );
  } catch (err) {
    box.replaceChildren(notice("bad", "Couldn’t open this request", errorText(err)));
  }
}

function newTicket(): void {
  const subject = h("input", { class: "input", id: "t-subject", maxlength: "150", required: true });
  const category = h(
    "select",
    { class: "input", id: "t-cat" },
    h("option", { value: "technical" }, "Setting up or using Less Usage"),
    h("option", { value: "billing" }, "Plan, payments or credit"),
    h("option", { value: "account" }, "My account or signing in"),
    h("option", { value: "other" }, "Something else"),
  );
  const body = h("textarea", { class: "input", id: "t-body", rows: "7", maxlength: "10000", required: true });
  const err = h("div", {});
  const submit = h("button", { class: "btn btn-primary", type: "submit" }, "Send");
  const cancel = h("button", { class: "btn btn-ghost", type: "button" }, "Cancel");
  const form = h(
    "form",
    {},
    h(
      "div",
      { class: "dialog-body" },
      h("h2", {}, "Ask for help"),
      h("div", { class: "field" }, h("label", { for: "t-cat" }, "What’s it about?"), category),
      h("div", { class: "field" }, h("label", { for: "t-subject" }, "In a few words"), subject),
      h("div", { class: "field" }, h("label", { for: "t-body" }, "What’s happening?"), body, h("span", { class: "hint" }, "Please don’t paste passwords, access keys or your code. The team never needs them.")),
      err,
    ),
    h("div", { class: "dialog-actions" }, cancel, submit),
  );
  const d = h("dialog", { class: "dialog" }, form);
  const done = () => (d.close(), d.remove());
  cancel.addEventListener("click", done);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    submit.disabled = true;
    try {
      const r = await postJSON<{ id: string }>("/api/support", { subject: subject.value, category: category.value, body: body.value });
      done();
      location.assign(`/app/help.html?id=${r.id}`);
    } catch (x) {
      err.replaceChildren(notice("bad", "Not sent", errorText(x)));
      submit.disabled = false;
    }
  });
  document.body.append(d);
  d.showModal();
  subject.focus();
}

async function main(): Promise<void> {
  await startShell();
  $("#new-ticket").addEventListener("click", newTicket);
  const id = new URLSearchParams(location.search).get("id");
  await (id ? one(id) : list());
}

void main().catch(() => {});
