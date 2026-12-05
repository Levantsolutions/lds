/** Team & roles: who helps you and exactly what each of them can do. */
import { h, notice } from "../lib/dom";
import { copyText } from "../lib/copy";
import { date } from "../lib/format";
import { actionButton, api, badge, card, errorText, failed, pad, pageHead, startAdmin, statusBadge, table, view, type AdminMe } from "../lib/admin";

async function main(): Promise<void> {
  const me = await startAdmin("staff.manage");
  await render(me);
}

/** The role editor: a name, a description and a tick box for every permission, grouped. */
function roleDialog(me: AdminMe, role: any | null, after: () => void): void {
  const name = h("input", { class: "input", value: role?.name ?? "", maxlength: "60", required: true, id: "role-name" });
  const desc = h("input", { class: "input", value: role?.description ?? "", maxlength: "300", id: "role-desc" });
  const boxes: HTMLInputElement[] = [];
  const groups = Object.entries(me.catalog).map(([group, perms]) =>
    h(
      "fieldset",
      { class: "perm-group" },
      h("legend", {}, group),
      ...Object.entries(perms).map(([p, text]) => {
        const box = h("input", { type: "checkbox", value: p, checked: role?.permissions.includes(p) ?? false });
        if (p === "staff.manage" && !me.owner) box.disabled = true;
        boxes.push(box);
        return h("label", { class: "check" }, box, h("span", {}, text));
      }),
    ),
  );
  const err = h("div", {});
  const save = h("button", { class: "btn btn-primary", type: "submit" }, role ? "Save role" : "Create role");
  const cancel = h("button", { class: "btn btn-ghost", type: "button" }, "Cancel");
  const form = h(
    "form",
    {},
    h(
      "div",
      { class: "dialog-body" },
      h("h2", {}, role ? `Edit “${role.name}”` : "New role"),
      h("p", {}, "Tick only what this person needs. Changes apply the next time they load a page."),
      h("div", { class: "field" }, h("label", { for: "role-name" }, "Role name"), name),
      h("div", { class: "field" }, h("label", { for: "role-desc" }, "What this role is for"), desc),
      h("div", { class: "perm-grid" }, ...groups),
      err,
    ),
    h("div", { class: "dialog-actions" }, cancel, save),
  );
  const d = h("dialog", { class: "dialog dialog-wide" }, form);
  const close = () => (d.close(), d.remove());
  cancel.addEventListener("click", close);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    save.disabled = true;
    try {
      await api.post(role ? `/roles/${role.id}` : "/roles", { name: name.value, description: desc.value, permissions: boxes.filter((b) => b.checked).map((b) => b.value) });
      close();
      after();
    } catch (x) {
      err.replaceChildren(notice("bad", "Not saved", errorText(x)));
    } finally {
      save.disabled = false;
    }
  });
  document.body.append(d);
  d.showModal();
}

async function render(me: AdminMe): Promise<void> {
  let t: any;
  try {
    t = await api.get("/team");
  } catch (err) {
    failed(err);
    return;
  }
  const again = () => void render(me);
  const roleOptions = (selected?: string) => t.roles.map((r: any) => h("option", { value: r.id, selected: r.id === selected }, r.name));
  const permText = (p: string) => Object.values(me.catalog).reduce<string | undefined>((a, g) => a ?? (g as Record<string, string>)[p], undefined) ?? p;

  // Invite form.
  const email = h("input", { class: "input", type: "email", placeholder: "helper@example.com", "aria-label": "Their email address", required: true });
  const role = h("select", { class: "input", "aria-label": "Role" }, ...roleOptions());
  const inviteOut = h("div", {});
  const inviteForm = h("form", { class: "filters" }, email, role, h("button", { class: "btn btn-primary btn-sm", type: "submit" }, "Create invitation"));
  inviteForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const r = await api.post("/invites", { email: email.value, role_id: role.value });
      const copy = h("button", { type: "button" }, "Copy");
      const code = h("code", {}, r.link);
      copy.addEventListener("click", () => void copyText(r.link, copy, code));
      inviteOut.replaceChildren(
        notice(
          "good",
          "Invitation ready: send this link to them",
          h(
            "div",
            { class: "stack-sm" },
            h("span", {}, r.emailed ? `We’ve emailed it to ${email.value}. It works once, for 7 days, and only when they sign in with that address and two-step verification. You can also send this copy yourself; it’s shown only now.` : `It works once, for 7 days, and only when they sign in as ${email.value}. They’ll also need two-step verification. Send it by email or chat; it’s shown only now.`),
            h("div", { class: "copy" }, code, copy),
          ),
        ),
      );
      email.value = "";
      void refreshLists();
    } catch (x) {
      inviteOut.replaceChildren(notice("bad", "Not created", errorText(x)));
    }
  });

  const membersBox = h("div", {});
  const invitesBox = h("div", {});
  async function refreshLists(): Promise<void> {
    const fresh = await api.get("/team");
    t.members = fresh.members;
    t.invites = fresh.invites;
    drawLists();
  }
  function drawLists(): void {
    membersBox.replaceChildren(
      table(
        t.members,
        [
          { label: "Person", cell: (m: any) => m.email },
          {
            label: "Role",
            cell: (m: any) => {
              const s = h("select", { class: "input input-sm", "aria-label": `Role for ${m.email}` }, ...roleOptions(m.role_id));
              s.addEventListener("change", () => void api.post(`/members/${m.user_id}`, { role_id: s.value }).then(again, (x) => alert(errorText(x))));
              return s;
            },
          },
          { label: "Status", cell: (m: any) => statusBadge(m.status) },
          { label: "Joined", cell: (m: any) => date(m.created_at) },
          {
            label: "",
            cell: (m: any) =>
              h(
                "span",
                { class: "actions" },
                m.status === "active"
                  ? actionButton("Switch off", "btn-secondary btn-sm", () => api.post(`/members/${m.user_id}`, { status: "disabled" }), {
                      after: again,
                      confirm: { title: `Switch off ${m.email}?`, body: "They’re signed out at once and can’t open the admin area until you switch them back on.", yes: "Switch off" },
                    })
                  : actionButton("Switch on", "btn-secondary btn-sm", () => api.post(`/members/${m.user_id}`, { status: "active" }), { after: again }),
                actionButton("Remove", "btn-danger btn-sm", () => api.post(`/members/${m.user_id}`, { remove: true }), {
                  after: again,
                  confirm: { title: `Remove ${m.email} from the team?`, body: "They keep their own customer account, but lose all admin access.", yes: "Remove", danger: true },
                }),
              ),
          },
        ],
        "Nobody yet. Invite someone below.",
      ),
    );
    invitesBox.replaceChildren(
      table(
        t.invites,
        [
          { label: "Email", cell: (i: any) => i.email },
          { label: "Role", cell: (i: any) => i.role_name },
          { label: "Expires", cell: (i: any) => date(i.expires_at) },
          { label: "", cell: (i: any) => actionButton("Cancel invitation", "btn-ghost btn-sm", () => api.post(`/invites/${i.id}/revoke`), { after: again }) },
        ],
        "No invitations waiting.",
      ),
    );
  }
  drawLists();

  view().replaceChildren(
    h(
      "div",
      { class: "stack" },
      pageHead("Team & roles", "Give helpers access to only what they need. You, the owner, always have every permission; that’s set in the site’s settings and can’t be changed here."),
      card("Team members", null, membersBox),
      card("Invite someone", "They need their own Less Usage sign-in with that email address.", pad(inviteForm, inviteOut), invitesBox),
      card(
        "Roles",
        "A role is a list of permissions. Change one and everyone with it gets the change.",
        table(
          t.roles,
          [
            { label: "Role", cell: (r: any) => h("span", {}, h("strong", {}, r.name), r.description ? h("span", { class: "muted block" }, r.description) : null) },
            { label: "Can", cell: (r: any) => h("ul", { class: "perm-list" }, ...r.permissions.map((p: string) => h("li", {}, permText(p)))) },
            { label: "People", num: true, cell: (r: any) => r.members },
            {
              label: "",
              cell: (r: any) =>
                h(
                  "span",
                  { class: "actions" },
                  actionButton("Edit", "btn-secondary btn-sm", async () => roleDialog(me, r, again)),
                  actionButton("Delete", "btn-danger btn-sm", () => api.post(`/roles/${r.id}/delete`), {
                    after: again,
                    confirm: { title: `Delete the “${r.name}” role?`, body: "Only possible when nobody has it.", yes: "Delete", danger: true },
                  }),
                ),
            },
          ],
          "No roles.",
        ),
        pad(h("div", {}, actionButton("New role", "btn-primary btn-sm", async () => roleDialog(me, null, again)))),
      ),
      me.owner ? null : notice("info", "Only the owner can give out team management", badge("Owner only")),
    ),
  );
}

void main().catch(() => {});
