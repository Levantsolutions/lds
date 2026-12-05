/**
 * The customer's side of support: the Help page in their account.
 *
 *   GET  /api/support                 their tickets (newest first)
 *   POST /api/support                 {subject, category, body} opens one
 *   GET  /api/support/:id             one ticket and its replies (staff notes are never included)
 *   POST /api/support/:id             {body} replies, or {close: true}
 *
 * Limits stop a script from filling the desk: 5 new tickets a day, 10 open at
 * once, and 30 messages a day.
 */
import { apiError, requirePost } from "./api";
import type { Db } from "./db";
import { sendToMany, type Mailer } from "./email";
import { json, readBodyLimited } from "./http";
import { readSession } from "./sessions";

const CATEGORIES = ["account", "billing", "technical", "other"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const BAD = "Something was wrong with that request. Please reload the page and try again.";

export interface SupportDeps {
  db: Db;
  siteUrl: string;
  /** Emails the team about new requests and replies; null when email isn't set up. */
  mailer?: Mailer | null;
  /** Who hears about a request nobody is assigned to (the owner's addresses). */
  teamEmails?: string[];
}

export function createSupportRoutes(deps: SupportDeps) {
  const { db } = deps;

  /** Tells the assigned team member, or the owner when nobody is assigned. Only a link: the text stays on the site. */
  async function notifyTeam(ticketId: string, what: "new" | "reply"): Promise<void> {
    if (!deps.mailer) return;
    const { rows } = await db.query<{ number: string; subject: string; assigned: string | null }>(
      `SELECT t.number, t.subject, CASE WHEN m.user_id IS NOT NULL THEN a.email END AS assigned FROM support_tickets t
         LEFT JOIN users a ON a.id = t.assigned_to
         LEFT JOIN staff_members m ON m.user_id = t.assigned_to AND m.status = 'active'
        WHERE t.id = $1`,
      [ticketId],
    );
    const t = rows[0];
    if (!t) return;
    const to = t.assigned ? [t.assigned] : (deps.teamEmails ?? []);
    await sendToMany(deps.mailer, to, {
      subject: what === "new" ? `New support request #${t.number}` : `Customer replied on request #${t.number}`,
      heading: what === "new" ? "A customer asked for help" : "A customer replied",
      message: `Request #${t.number}, "${t.subject}". Open it in the admin area to answer.`,
      link: `${deps.siteUrl}/admin/ticket.html?id=${ticketId}`,
      linkText: "Open the request",
    });
  }

  async function readJson(req: Request): Promise<Record<string, unknown> | null> {
    try {
      const v = JSON.parse((await readBodyLimited(req, 32 * 1024)) || "{}") as unknown;
      return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }

  const text = (v: unknown, max: number) => (typeof v === "string" && v.trim().length >= 1 && v.trim().length <= max ? v.trim() : null);

  async function messagesToday(userId: string): Promise<number> {
    const { rows } = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM support_messages m JOIN support_tickets t ON t.id = m.ticket_id
        WHERE t.user_id = $1 AND NOT m.from_staff AND m.created_at > now() - interval '1 day'`,
      [userId],
    );
    return rows[0]!.n;
  }

  /** GET lists; POST opens a ticket. */
  async function tickets(req: Request): Promise<Response> {
    if (req.method === "GET") {
      const s = await readSession(db, req);
      if (!s) return apiError(401, "signed_out", "You've been signed out. Please sign in again.");
      const { rows } = await db.query(
        `SELECT t.id, t.number, t.subject, t.category, t.status, t.created_at, t.updated_at,
                (SELECT m.from_staff FROM support_messages m WHERE m.ticket_id = t.id AND NOT m.internal ORDER BY m.id DESC LIMIT 1) AS answered
           FROM support_tickets t WHERE t.user_id = $1 ORDER BY t.updated_at DESC LIMIT 100`,
        [s.userId],
      );
      return json(200, { tickets: rows });
    }
    const s = await requirePost(db, req, deps.siteUrl);
    if (s instanceof Response) return s;
    const body = await readJson(req);
    if (!body) return apiError(400, "invalid_request", BAD);
    const subject = text(body.subject, 150);
    const message = text(body.body, 10000);
    const category = typeof body.category === "string" && CATEGORIES.includes(body.category) ? body.category : "other";
    if (!subject) return apiError(400, "invalid_request", "Add a short subject (up to 150 characters).");
    if (!message) return apiError(400, "invalid_request", "Describe the problem (up to 10,000 characters).");
    const { rows: limits } = await db.query<{ today: number; open: number }>(
      `SELECT count(*) FILTER (WHERE created_at > now() - interval '1 day')::int AS today,
              count(*) FILTER (WHERE status <> 'closed')::int AS open
         FROM support_tickets WHERE user_id = $1`,
      [s.userId],
    );
    if (limits[0]!.today >= 5) return apiError(429, "too_many", "You've opened 5 requests today. Please add to an existing one, or try again tomorrow.");
    if (limits[0]!.open >= 10) return apiError(429, "too_many", "You have 10 open requests. Please add to an existing one.");
    const id = await db.tx(async (q) => {
      const { rows } = await q.query<{ id: string; number: string }>(
        "INSERT INTO support_tickets (user_id, subject, category) VALUES ($1, $2, $3) RETURNING id, number",
        [s.userId, subject, category],
      );
      await q.query("INSERT INTO support_messages (ticket_id, author_id, from_staff, body) VALUES ($1, $2, false, $3)", [rows[0]!.id, s.userId, message]);
      return rows[0]!;
    });
    await notifyTeam(id.id, "new");
    return json(200, { ok: true, id: id.id, number: Number(id.number) });
  }

  /** GET shows one ticket; POST replies or closes it. */
  async function ticket(req: Request, id: string): Promise<Response> {
    if (!UUID.test(id)) return apiError(404, "not_found", "That request wasn't found.");
    if (req.method === "GET") {
      const s = await readSession(db, req);
      if (!s) return apiError(401, "signed_out", "You've been signed out. Please sign in again.");
      const { rows } = await db.query("SELECT id, number, subject, category, status, created_at, updated_at FROM support_tickets WHERE id = $1 AND user_id = $2", [id, s.userId]);
      if (!rows.length) return apiError(404, "not_found", "That request wasn't found.");
      const msgs = await db.query(
        "SELECT id, from_staff, body, created_at FROM support_messages WHERE ticket_id = $1 AND NOT internal ORDER BY id",
        [id],
      );
      return json(200, { ticket: rows[0], messages: msgs.rows });
    }
    const s = await requirePost(db, req, deps.siteUrl);
    if (s instanceof Response) return s;
    const body = await readJson(req);
    if (!body) return apiError(400, "invalid_request", BAD);
    const { rows } = await db.query<{ status: string }>("SELECT status FROM support_tickets WHERE id = $1 AND user_id = $2", [id, s.userId]);
    if (!rows.length) return apiError(404, "not_found", "That request wasn't found.");
    if (body.close === true) {
      await db.query("UPDATE support_tickets SET status = 'closed', closed_at = now(), updated_at = now() WHERE id = $1", [id]);
      return json(200, { ok: true });
    }
    const message = text(body.body, 10000);
    if (!message) return apiError(400, "invalid_request", "Write a message (up to 10,000 characters).");
    if ((await messagesToday(s.userId)) >= 30) return apiError(429, "too_many", "You've sent 30 messages today. Please try again tomorrow.");
    await db.tx(async (q) => {
      await q.query("INSERT INTO support_messages (ticket_id, author_id, from_staff, body) VALUES ($1, $2, false, $3)", [id, s.userId, message]);
      // A customer's reply reopens a closed or waiting request.
      await q.query("UPDATE support_tickets SET status = 'open', closed_at = NULL, updated_at = now() WHERE id = $1", [id]);
    });
    await notifyTeam(id, "reply");
    return json(200, { ok: true });
  }

  /** One entry point for the function: /api/support and /api/support/<id>. */
  return async function handle(req: Request): Promise<Response> {
    const path = new URL(req.url).pathname.replace(/^\/api\/support\/?/, "");
    if (req.method !== "GET" && req.method !== "POST") return apiError(405, "method_not_allowed", "Not available.");
    if (!path) return tickets(req);
    if (/^[^/]+$/.test(path)) return ticket(req, path);
    return apiError(404, "not_found", "Not available.");
  };
}
