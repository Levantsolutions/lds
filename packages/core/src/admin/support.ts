/**
 * Support tickets. Customers open them from the Help page in their account
 * (packages/core/src/support-routes.ts); staff answer here. Internal notes on
 * a ticket are never shown to the customer.
 *
 * There's no email service, so customers see replies when they next open the
 * Help page (the console shows a badge when a ticket is waiting for them).
 */
import { json } from "../http";
import { BadInput, bad, isUuid, notFound, ok, oneOf, paging, str, type Ctx, type Route } from "./router";

export const TICKET_STATUSES = ["open", "waiting", "closed"] as const;
export const TICKET_PRIORITIES = ["low", "normal", "high"] as const;
export const TICKET_CATEGORIES = ["account", "billing", "technical", "other"] as const;

async function list(c: Ctx): Promise<Response> {
  const { limit, offset } = paging(c.query);
  const where: string[] = [];
  const args: unknown[] = [];
  const status = c.query.get("status");
  if (status && (TICKET_STATUSES as readonly string[]).includes(status)) {
    args.push(status);
    where.push(`t.status = $${args.length}`);
  } else if (status !== "all") {
    where.push("t.status <> 'closed'");
  }
  const assigned = c.query.get("assigned");
  if (assigned === "me") {
    args.push(c.staff.userId);
    where.push(`t.assigned_to = $${args.length}`);
  } else if (assigned === "none") {
    where.push("t.assigned_to IS NULL");
  }
  const q = (c.query.get("q") ?? "").trim().slice(0, 200);
  if (q) {
    if (/^#?\d{1,12}$/.test(q)) {
      args.push(Number(q.replace("#", "")));
      where.push(`t.number = $${args.length}`);
    } else {
      args.push(`%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`);
      where.push(`(t.subject ILIKE $${args.length} OR u.email ILIKE $${args.length})`);
    }
  }
  if (isUuid(c.query.get("customer"))) {
    args.push(c.query.get("customer"));
    where.push(`t.user_id = $${args.length}`);
  }
  args.push(limit, offset);
  const { rows } = await c.db.query(
    `SELECT t.id, t.number, t.subject, t.category, t.status, t.priority, t.created_at, t.updated_at,
            u.id AS customer_id, u.email AS customer_email, a.email AS assigned_email,
            (SELECT m.from_staff FROM support_messages m WHERE m.ticket_id = t.id AND NOT m.internal ORDER BY m.id DESC LIMIT 1) AS last_from_staff,
            count(*) OVER ()::int AS total
       FROM support_tickets t JOIN users u ON u.id = t.user_id LEFT JOIN users a ON a.id = t.assigned_to
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY CASE t.priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END, t.updated_at DESC
      LIMIT $${args.length - 1} OFFSET $${args.length}`,
    args,
  );
  const total = (rows[0] as { total?: number } | undefined)?.total ?? 0;
  const counts = await c.db.query("SELECT status, count(*)::int AS n FROM support_tickets GROUP BY status");
  return json(200, { tickets: rows.map(({ total: _t, ...r }) => r), total, limit, offset, counts: counts.rows });
}

async function ticket(c: Ctx): Promise<Response> {
  if (!isUuid(c.params.id)) return notFound("That ticket");
  const { rows } = await c.db.query(
    `SELECT t.*, u.email AS customer_email, u.status AS customer_status, a.email AS assigned_email
       FROM support_tickets t JOIN users u ON u.id = t.user_id LEFT JOIN users a ON a.id = t.assigned_to WHERE t.id = $1`,
    [c.params.id],
  );
  if (!rows.length) return notFound("That ticket");
  const [messages, staff] = await Promise.all([
    c.db.query(
      `SELECT m.id, m.from_staff, m.internal, m.body, m.created_at, a.email AS author
         FROM support_messages m LEFT JOIN users a ON a.id = m.author_id WHERE m.ticket_id = $1 ORDER BY m.id`,
      [c.params.id],
    ),
    c.db.query(
      `SELECT u.id, u.email FROM staff_members m JOIN users u ON u.id = m.user_id JOIN staff_roles r ON r.id = m.role_id
        WHERE m.status = 'active' AND 'support.reply' = ANY (r.permissions) ORDER BY u.email`,
    ),
  ]);
  return json(200, { ticket: rows[0], messages: messages.rows, assignable: staff.rows, me: c.staff.userId });
}

async function reply(c: Ctx): Promise<Response> {
  if (!isUuid(c.params.id)) return notFound("That ticket");
  const body = str(c.body, "body", { max: 10000, label: "The reply" });
  const internal = c.body.internal === true;
  // A reply to the customer usually means it's their turn; a note changes nothing.
  const next = c.body.status === undefined ? (internal ? null : "waiting") : oneOf(c.body.status, TICKET_STATUSES, "The status");
  const done = await c.db.tx(async (q) => {
    const { rows } = await q.query<{ user_id: string; status: string; number: string; subject: string; email: string }>(
      "SELECT t.user_id, t.status, t.number, t.subject, u.email FROM support_tickets t JOIN users u ON u.id = t.user_id WHERE t.id = $1 FOR UPDATE OF t",
      [c.params.id],
    );
    const t = rows[0];
    if (!t) return null;
    await q.query("INSERT INTO support_messages (ticket_id, author_id, from_staff, internal, body) VALUES ($1, $2, true, $3, $4)", [c.params.id, c.staff.userId, internal, body]);
    await q.query(
      `UPDATE support_tickets SET status = coalesce($2, status), updated_at = now(),
              closed_at = CASE WHEN coalesce($2, status) = 'closed' THEN coalesce(closed_at, now()) ELSE NULL END,
              assigned_to = coalesce(assigned_to, $3)
        WHERE id = $1`,
      [c.params.id, next, internal ? null : c.staff.userId],
    );
    await c.audit(internal ? "ticket.note" : "ticket.reply", t.user_id, { ticket: c.params.id, status: next ?? t.status }, q);
    return t;
  });
  if (!done) return notFound("That ticket");
  // The email only says a reply is waiting; the reply itself stays on the site.
  const emailed =
    !internal && c.deps.mailer
      ? await c.deps.mailer.send(done.email, {
          subject: `Less Usage replied to your request #${done.number}`,
          heading: "You have a reply from Less Usage support",
          message: `The team replied to your request #${done.number}, "${done.subject}". Sign in to read it and answer.`,
          link: `${c.deps.siteUrl}/app/help.html?id=${c.params.id}`,
          linkText: "Read the reply",
        })
      : false;
  return ok({ ok: true, emailed });
}

async function update(c: Ctx): Promise<Response> {
  if (!isUuid(c.params.id)) return notFound("That ticket");
  const sets: string[] = [];
  const args: unknown[] = [c.params.id];
  const changes: Record<string, unknown> = {};
  if (c.body.status !== undefined) {
    const s = oneOf(c.body.status, TICKET_STATUSES, "The status");
    args.push(s);
    sets.push(`status = $${args.length}`, `closed_at = CASE WHEN $${args.length} = 'closed' THEN coalesce(closed_at, now()) ELSE NULL END`);
    changes.status = s;
  }
  if (c.body.priority !== undefined || c.body.assigned_to !== undefined) {
    if (!c.can("support.manage")) return bad("Your role can't change priority or assignment. Ask the owner if you need it.");
  }
  if (c.body.priority !== undefined) {
    args.push(oneOf(c.body.priority, TICKET_PRIORITIES, "The priority"));
    sets.push(`priority = $${args.length}`);
    changes.priority = c.body.priority;
  }
  if (c.body.assigned_to !== undefined) {
    const to = c.body.assigned_to;
    if (to !== null && !isUuid(to)) throw new BadInput("Pick someone from the list.");
    if (to) {
      const { rows } = await c.db.query("SELECT 1 FROM staff_members WHERE user_id = $1 AND status = 'active'", [to]);
      if (!rows.length && to !== c.staff.userId) throw new BadInput("That person isn't on the team.");
    }
    args.push(to);
    sets.push(`assigned_to = $${args.length}`);
    changes.assigned_to = to;
  }
  if (!sets.length) return bad("Nothing to change.");
  const { rows } = await c.db.query<{ user_id: string }>(`UPDATE support_tickets SET ${sets.join(", ")}, updated_at = now() WHERE id = $1 RETURNING user_id`, args);
  if (!rows.length) return notFound("That ticket");
  await c.audit("ticket.update", rows[0]!.user_id, { ticket: c.params.id, ...changes });
  return ok();
}

async function canned(c: Ctx): Promise<Response> {
  const { rows } = await c.db.query("SELECT id, title, body, updated_at FROM support_canned ORDER BY title");
  return json(200, { replies: rows });
}

async function saveCanned(c: Ctx): Promise<Response> {
  const title = str(c.body, "title", { max: 80, label: "The title" });
  const body = str(c.body, "body", { max: 5000, label: "The reply text" });
  const id = c.params.id;
  if (id) {
    if (!isUuid(id)) return notFound("That saved reply");
    const { rowCount } = await c.db.query("UPDATE support_canned SET title = $2, body = $3, updated_at = now() WHERE id = $1", [id, title, body]);
    if (!rowCount) return notFound("That saved reply");
  } else {
    const { rows } = await c.db.query<{ n: number }>("SELECT count(*)::int AS n FROM support_canned");
    if (rows[0]!.n >= 200) return bad("There are already 200 saved replies. Delete some first.");
    await c.db.query("INSERT INTO support_canned (title, body, created_by) VALUES ($1, $2, $3)", [title, body, c.staff.userId]);
  }
  await c.audit("canned.save", null, { title });
  return ok();
}

async function deleteCanned(c: Ctx): Promise<Response> {
  if (!isUuid(c.params.id)) return notFound("That saved reply");
  const { rows } = await c.db.query<{ title: string }>("DELETE FROM support_canned WHERE id = $1 RETURNING title", [c.params.id]);
  if (!rows.length) return notFound("That saved reply");
  await c.audit("canned.delete", null, { title: rows[0]!.title });
  return ok();
}

export const supportRoutes: Route[] = [
  { method: "GET", path: "/tickets", perm: "support.view", handler: list },
  { method: "GET", path: "/tickets/:id", perm: "support.view", handler: ticket },
  { method: "POST", path: "/tickets/:id/reply", perm: "support.reply", handler: reply },
  { method: "POST", path: "/tickets/:id/update", perm: "support.reply", handler: update },
  { method: "GET", path: "/canned", perm: "support.view", handler: canned },
  { method: "POST", path: "/canned", perm: "support.manage", handler: saveCanned },
  { method: "POST", path: "/canned/:id", perm: "support.manage", handler: saveCanned },
  { method: "POST", path: "/canned/:id/delete", perm: "support.manage", handler: deleteCanned },
];
