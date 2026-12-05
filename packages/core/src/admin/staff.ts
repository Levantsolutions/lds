/**
 * Team: roles (named lists of permissions), staff members and invitations.
 *
 * An invitation is a link the owner sends by any means (no email service is
 * needed). It works once, for seven days, and only for someone signed in with
 * the invited address, verified. Accepting makes them staff with that role.
 */
import { createHash, randomBytes } from "node:crypto";
import { json } from "../http";
import { revokeUserSessions } from "../sessions";
import { ALL_PERMISSIONS, PERMISSIONS, isPermission, type Permission } from "./rbac";
import { BadInput, bad, isUuid, notFound, ok, str, type Ctx, type Route } from "./router";

const INVITE_DAYS = 7;
const hashToken = (t: string) => createHash("sha256").update(`invite:${t}`).digest();
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function permissionList(v: unknown): Permission[] {
  if (!Array.isArray(v) || v.length > ALL_PERMISSIONS.length) throw new BadInput("Pick the permissions from the list.");
  if (!v.every(isPermission)) throw new BadInput("One of the permissions isn't one Less Usage knows.");
  // Only the owner may hand out the right to manage the team.
  return [...new Set(v)];
}

async function me(c: Ctx): Promise<Response> {
  return json(200, {
    email: c.staff.email,
    owner: c.staff.owner,
    role: c.staff.roleName,
    permissions: [...c.staff.permissions],
    catalog: PERMISSIONS,
    features: { stripe: Boolean(c.deps.stripe), stripe_test_mode: c.deps.stripe?.testMode ?? true, password_reset: Boolean(c.deps.passwordReset), email: Boolean(c.deps.mailer) },
  });
}

async function team(c: Ctx): Promise<Response> {
  const [roles, members, invites] = await Promise.all([
    c.db.query(
      `SELECT r.id, r.name, r.description, r.permissions, r.updated_at,
              (SELECT count(*)::int FROM staff_members m WHERE m.role_id = r.id) AS members
         FROM staff_roles r ORDER BY r.name`,
    ),
    c.db.query(
      `SELECT m.user_id, u.email, m.role_id, r.name AS role_name, m.status, m.created_at, a.email AS added_by
         FROM staff_members m JOIN users u ON u.id = m.user_id JOIN staff_roles r ON r.id = m.role_id
         LEFT JOIN users a ON a.id = m.added_by
        ORDER BY u.email`,
    ),
    c.db.query(
      `SELECT i.id, i.email, i.role_id, r.name AS role_name, i.created_at, i.expires_at
         FROM staff_invites i JOIN staff_roles r ON r.id = i.role_id
        WHERE i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()
        ORDER BY i.created_at DESC`,
    ),
  ]);
  return json(200, { roles: roles.rows, members: members.rows, invites: invites.rows, owners_note: "The owner isn't listed: the owner is set in the site's settings and always has every permission." });
}

async function saveRole(c: Ctx): Promise<Response> {
  const name = str(c.body, "name", { max: 60, label: "The role's name" });
  const description = str(c.body, "description", { max: 300, label: "The description", optional: true });
  const permissions = permissionList(c.body.permissions);
  if (permissions.includes("staff.manage") && !c.staff.owner) return bad("Only the owner can give a role the right to manage the team.");
  const id = c.params.id;
  return c.db.tx(async (q) => {
    const clash = await q.query("SELECT 1 FROM staff_roles WHERE lower(name) = lower($1) AND ($2::uuid IS NULL OR id <> $2)", [name, id ?? null]);
    if (clash.rows.length) throw new BadInput("There's already a role with that name.");
    if (id) {
      if (!isUuid(id)) return notFound("That role");
      const before = await q.query<{ permissions: string[] }>("SELECT permissions FROM staff_roles WHERE id = $1 FOR UPDATE", [id]);
      if (!before.rows[0]) return notFound("That role");
      if (!c.staff.owner && before.rows[0].permissions.includes("staff.manage")) return bad("Only the owner can change a role that manages the team.");
      await q.query("UPDATE staff_roles SET name = $2, description = $3, permissions = $4, updated_at = now() WHERE id = $1", [id, name, description, permissions]);
      await c.audit("staff.role_changed", null, { role_id: id, name, before: before.rows[0].permissions, after: permissions }, q);
      return ok({ id });
    }
    const { rows } = await q.query<{ id: string }>("INSERT INTO staff_roles (name, description, permissions) VALUES ($1, $2, $3) RETURNING id", [name, description, permissions]);
    await c.audit("staff.role_created", null, { role_id: rows[0]!.id, name, permissions }, q);
    return ok({ id: rows[0]!.id });
  });
}

async function deleteRole(c: Ctx): Promise<Response> {
  const id = c.params.id!;
  if (!isUuid(id)) return notFound("That role");
  return c.db.tx(async (q) => {
    const { rows } = await q.query<{ name: string; permissions: string[]; members: number }>(
      "SELECT name, permissions, (SELECT count(*)::int FROM staff_members WHERE role_id = $1) AS members FROM staff_roles WHERE id = $1 FOR UPDATE",
      [id],
    );
    const r = rows[0];
    if (!r) return notFound("That role");
    if (r.members > 0) return bad("Move the people in this role to another role first.");
    if (!c.staff.owner && r.permissions.includes("staff.manage")) return bad("Only the owner can delete a role that manages the team.");
    await q.query("DELETE FROM staff_roles WHERE id = $1", [id]);
    await c.audit("staff.role_deleted", null, { role_id: id, name: r.name }, q);
    return ok();
  });
}

async function invite(c: Ctx): Promise<Response> {
  const email = str(c.body, "email", { max: 254, label: "The email address" }).toLowerCase();
  if (!EMAIL.test(email)) return bad("That doesn't look like an email address.");
  const roleId = c.body.role_id;
  if (!isUuid(roleId)) return bad("Pick a role.");
  const role = await c.db.query<{ name: string; permissions: string[] }>("SELECT name, permissions FROM staff_roles WHERE id = $1", [roleId]);
  if (!role.rows[0]) return bad("Pick a role.");
  if (!c.staff.owner && role.rows[0].permissions.includes("staff.manage")) return bad("Only the owner can invite someone to a role that manages the team.");
  const already = await c.db.query("SELECT 1 FROM staff_members m JOIN users u ON u.id = m.user_id WHERE lower(u.email) = $1", [email]);
  if (already.rows.length) return bad("That person is already on the team. Change their role instead.");
  const token = randomBytes(32).toString("base64url");
  const { rows } = await c.db.query<{ id: string; expires_at: Date }>(
    "INSERT INTO staff_invites (email, role_id, token_hash, invited_by, expires_at) VALUES ($1, $2, $3, $4, now() + $5::int * interval '1 day') RETURNING id, expires_at",
    [email, roleId, hashToken(token), c.staff.userId, INVITE_DAYS],
  );
  const link = `${c.deps.siteUrl}/admin/accept.html#${token}`;
  const emailed = c.deps.mailer
    ? await c.deps.mailer.send(email, {
        subject: "You're invited to help run Less Usage",
        heading: "You've been invited to the Less Usage team",
        message: `${c.staff.email} invited you to join as "${role.rows[0].name}". Open the link to accept. It works once, for ${INVITE_DAYS} days, and only when you sign in as ${email}. You'll be asked to set up two-step verification.`,
        link,
        linkText: "Accept the invitation",
      })
    : false;
  await c.audit("staff.invited", null, { invite_id: rows[0]!.id, email, role: role.rows[0].name, emailed });
  return ok({ id: rows[0]!.id, link, expires_at: rows[0]!.expires_at, emailed });
}

async function revokeInvite(c: Ctx): Promise<Response> {
  const id = c.params.id!;
  if (!isUuid(id)) return notFound("That invitation");
  const { rowCount } = await c.db.query("UPDATE staff_invites SET revoked_at = now() WHERE id = $1 AND accepted_at IS NULL AND revoked_at IS NULL", [id]);
  if (!rowCount) return notFound("That invitation");
  await c.audit("staff.invite_revoked", null, { invite_id: id });
  return ok();
}

/** Signed in, not yet staff: accept an invitation sent to this account's verified address. */
async function acceptInvite(c: Ctx): Promise<Response> {
  const token = typeof c.body.token === "string" ? c.body.token : "";
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return bad("This invitation link isn't complete. Ask for a new one.");
  return c.db.tx(async (q) => {
    const { rows } = await q.query<{ id: string; email: string; role_id: string; role_name: string; invited_by: string | null }>(
      `SELECT i.id, i.email, i.role_id, r.name AS role_name, i.invited_by FROM staff_invites i JOIN staff_roles r ON r.id = i.role_id
        WHERE i.token_hash = $1 AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now() FOR UPDATE OF i`,
      [hashToken(token)],
    );
    const inv = rows[0];
    if (!inv) return notFound("This invitation (it may have expired, been used, or been withdrawn)");
    const u = await q.query<{ email: string; email_verified: boolean }>("SELECT email, email_verified FROM users WHERE id = $1", [c.staff.userId]);
    if (!u.rows[0] || u.rows[0].email.toLowerCase() !== inv.email || !u.rows[0].email_verified) {
      return json(403, { error: { code: "wrong_account", message: `This invitation is for ${inv.email}. Sign in with that address (verified), then open the link again.` } });
    }
    await q.query(
      `INSERT INTO staff_members (user_id, role_id, added_by) VALUES ($1, $2, $3)
       ON CONFLICT (user_id) DO UPDATE SET role_id = EXCLUDED.role_id, status = 'active', updated_at = now()`,
      [c.staff.userId, inv.role_id, inv.invited_by],
    );
    await q.query("UPDATE staff_invites SET accepted_at = now(), accepted_by = $2 WHERE id = $1", [inv.id, c.staff.userId]);
    await c.audit("staff.joined", c.staff.userId, { invite_id: inv.id, role: inv.role_name }, q);
    return ok({ role: inv.role_name });
  });
}

async function updateMember(c: Ctx): Promise<Response> {
  const id = c.params.id!;
  if (!isUuid(id)) return notFound("That person");
  if (id === c.staff.userId) return bad("You can't change your own access. Ask the owner.");
  return c.db.tx(async (q) => {
    const cur = await q.query<{ role_id: string; status: string; permissions: string[] }>(
      "SELECT m.role_id, m.status, r.permissions FROM staff_members m JOIN staff_roles r ON r.id = m.role_id WHERE m.user_id = $1 FOR UPDATE OF m",
      [id],
    );
    const m = cur.rows[0];
    if (!m) return notFound("That person");
    if (!c.staff.owner && m.permissions.includes("staff.manage")) return bad("Only the owner can change someone who manages the team.");
    const remove = c.body.remove === true;
    if (remove) {
      await q.query("DELETE FROM staff_members WHERE user_id = $1", [id]);
      await c.audit("staff.removed", id, {}, q);
      return ok();
    }
    const roleId = c.body.role_id === undefined ? m.role_id : c.body.role_id;
    const status = c.body.status === undefined ? m.status : c.body.status;
    if (!isUuid(roleId)) return bad("Pick a role.");
    if (status !== "active" && status !== "disabled") return bad("Pick active or disabled.");
    const role = await q.query<{ permissions: string[] }>("SELECT permissions FROM staff_roles WHERE id = $1", [roleId]);
    if (!role.rows[0]) return bad("Pick a role.");
    if (!c.staff.owner && role.rows[0].permissions.includes("staff.manage")) return bad("Only the owner can give someone the right to manage the team.");
    await q.query("UPDATE staff_members SET role_id = $2, status = $3, updated_at = now() WHERE user_id = $1", [id, roleId, status]);
    await c.audit("staff.changed", id, { role_id: roleId, status }, q);
    // Disabled staff lose access at once; signing them out also closes their open admin pages.
    if (status === "disabled") await revokeUserSessions(q as never, id);
    return ok();
  });
}

export const staffRoutes: Route[] = [
  { method: "GET", path: "/me", perm: null, handler: me },
  { method: "GET", path: "/team", perm: "staff.manage", handler: team },
  { method: "POST", path: "/roles", perm: "staff.manage", handler: saveRole },
  { method: "POST", path: "/roles/:id", perm: "staff.manage", handler: saveRole },
  { method: "POST", path: "/roles/:id/delete", perm: "staff.manage", handler: deleteRole },
  { method: "POST", path: "/invites", perm: "staff.manage", handler: invite },
  { method: "POST", path: "/invites/:id/revoke", perm: "staff.manage", handler: revokeInvite },
  { method: "POST", path: "/invites/accept", perm: null, sessionOnly: true, handler: acceptInvite },
  { method: "POST", path: "/members/:id", perm: "staff.manage", handler: updateMember },
];
