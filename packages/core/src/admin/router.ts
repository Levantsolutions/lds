/**
 * The admin API: every control-panel and control-plane call is
 * `/api/admin/<path>`, served by one function. Before any handler runs:
 *  - the person is signed in, is the owner or active staff, and (unless
 *    switched off) signed in with two-step verification;
 *  - they hold the route's permission;
 *  - a POST comes from our own pages (Origin + custom header), with a JSON body.
 * Handlers then write an audit_log row for every change.
 */
import { CSRF_HEADER, CSRF_VALUE, apiError } from "../api";
import { isSameOrigin } from "../auth-routes";
import type { Db, Queryable } from "../db";
import type { Mailer } from "../email";
import { json, readBodyLimited } from "../http";
import { readSession } from "../sessions";
import { loadStaff, type Permission, type Staff } from "./rbac";

export interface AdminDeps {
  db: Db;
  siteUrl: string;
  owners: string[];
  requireMfa: boolean;
  /** The owner's recovery switch: the usual sign-in opens the admin area as owner again. */
  /** Whether the owner's username and password are set: then only the hidden page signs the owner in. */
  ownerSignin?: boolean;
  /** Optional services: features that need them say so when they're missing. */
  stripe?: AdminStripe | null;
  passwordReset?: ((email: string) => Promise<boolean>) | null;
  /** Emails through EmailJS; null when it isn't set up. */
  mailer?: Mailer | null;
  pepper: Buffer;
  now?: () => Date;
  /** Whether the GitHub App's settings are in the environment (names of any missing, never values). */
  githubApp?: { configured: boolean; missing: string[] } | null;
}

/** The Stripe calls the control panel makes. */
export interface AdminStripe {
  testMode: boolean;
  listInvoices(customerId: string): Promise<AdminInvoice[]>;
  setCancelAtPeriodEnd(subscriptionId: string, cancel: boolean): Promise<void>;
  /** The customer's card payments, newest first. */
  listCharges(customerId: string): Promise<AdminCharge[]>;
  /** Refunds part or all of one payment. `key` makes a repeated click harmless. */
  refund(chargeId: string, amountCents: number, key: string, metadata: Record<string, string>): Promise<{ id: string; amount: number; status: string | null }>;
  /** Makes `cents` a month the plan's price for new subscriptions (existing ones keep theirs). Returns the price id. */
  setPlanPrice?(cents: number, plan?: { lookupKey: string; name: string }): Promise<string>;
  /** What new subscriptions are charged right now, in cents (null if there's no price yet). */
  getPlanPrice?(lookupKey?: string): Promise<number | null>;
}

export interface AdminCharge {
  id: string;
  amount: number;
  amount_refunded: number;
  currency: string;
  created: string;
  status: string;
  paid: boolean;
  /** What it paid for: the plan, prepaid credit, or something else. */
  purpose: "plan" | "topup" | "other";
  description: string | null;
  receipt_url: string | null;
}

export interface AdminInvoice {
  id: string;
  number: string | null;
  status: string | null;
  amount_due: number;
  amount_paid: number;
  currency: string;
  created: string;
  hosted_invoice_url: string | null;
  invoice_pdf: string | null;
  description: string | null;
}

export interface Ctx {
  deps: AdminDeps;
  db: Db;
  staff: Staff;
  req: Request;
  params: Record<string, string>;
  query: URLSearchParams;
  body: Record<string, unknown>;
  meta: { ip?: string };
  /** Writes one audit_log row (inside the caller's transaction when given). */
  audit(action: string, target: string | null, details?: Record<string, unknown>, q?: Queryable): Promise<void>;
  can(p: Permission): boolean;
}

export interface Route {
  method: "GET" | "POST";
  path: string;
  /** Any one of these; null means any staff member. */
  perm: Permission | Permission[] | null;
  /** Bigger bodies for website pages. */
  maxBody?: number;
  /** Open to anyone signed in (accepting a staff invitation): no staff check, no permissions. */
  sessionOnly?: boolean;
  handler(c: Ctx): Promise<Response>;
}

/** A plain-English 400. */
export class BadInput extends Error {}

export const bad = (message: string) => apiError(400, "invalid_request", message);
export const notFound = (what = "That") => apiError(404, "not_found", `${what} wasn't found. It may have been removed.`);
export const ok = (body: unknown = { ok: true }) => json(200, body);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

export function str(body: Record<string, unknown>, key: string, opts: { min?: number; max: number; label: string; optional?: boolean }): string {
  const v = body[key];
  if ((v === undefined || v === null || v === "") && opts.optional) return "";
  if (typeof v !== "string") throw new BadInput(`${opts.label} is missing.`);
  const t = v.trim();
  if (t.length < (opts.min ?? 1)) throw new BadInput(`${opts.label} is missing.`);
  if (t.length > opts.max) throw new BadInput(`${opts.label} is longer than ${opts.max.toLocaleString("en-US")} characters.`);
  return t;
}

export function oneOf<T extends string>(v: unknown, allowed: readonly T[], label: string): T {
  if (typeof v === "string" && (allowed as readonly string[]).includes(v)) return v as T;
  throw new BadInput(`${label} isn't one of the choices.`);
}

/** Page and page size from the query string. */
export function paging(q: URLSearchParams, max = 100): { limit: number; offset: number } {
  const limit = Math.min(max, Math.max(1, Number(q.get("limit")) || 50));
  const offset = Math.max(0, Math.min(100_000, Number(q.get("offset")) || 0));
  return { limit, offset };
}

function compile(path: string): { re: RegExp; keys: string[] } {
  const keys: string[] = [];
  const re = new RegExp(`^${path.replace(/:([a-z_]+)/g, (_, k: string) => (keys.push(k), "([^/]+)"))}$`);
  return { re, keys };
}

export function createAdminRouter(deps: AdminDeps, routes: Route[]) {
  const compiled = routes.map((r) => ({ ...r, ...compile(r.path) }));

  return async function handle(req: Request, meta: { ip?: string } = {}): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname.replace(/^\/api\/admin/, "") || "/";
    const candidates = compiled.filter((r) => r.re.test(path));
    if (!candidates.length) return apiError(404, "not_found", "Not available.");
    const route = candidates.find((r) => r.method === req.method);
    if (!route) return apiError(405, "method_not_allowed", "Not available.");

    if (req.method === "POST" && (!isSameOrigin(req, deps.siteUrl) || req.headers.get(CSRF_HEADER) !== CSRF_VALUE)) {
      return apiError(403, "forbidden", "This action can only be taken from the Less Usage admin pages.");
    }
    let who: Awaited<ReturnType<typeof loadStaff>>;
    if (route.sessionOnly) {
      const s = await readSession(deps.db, req);
      who = s
        ? { ok: true, staff: { userId: s.userId, email: s.email, owner: false, roleName: "", permissions: new Set(), mfa: s.mfa, tokenHash: s.tokenHash } }
        : { ok: false, reason: "signed_out" };
    } else {
      who = await loadStaff(deps.db, req, { owners: deps.owners, requireMfa: deps.requireMfa, ownerSignin: deps.ownerSignin });
    }
    if (!who.ok) {
      if (who.reason === "signed_out") return apiError(401, "signed_out", "You've been signed out. Please sign in again.");
      if (who.reason === "mfa_required") {
        return apiError(403, "mfa_required", "The admin area needs two-step sign-in. Sign in again with two-step verification to continue.");
      }
      return apiError(403, "not_staff", "This account doesn't have access to the admin area.");
    }
    const staff = who.staff;
    const perms = route.perm === null ? [] : Array.isArray(route.perm) ? route.perm : [route.perm];
    if (perms.length && !perms.some((p) => staff.permissions.has(p))) {
      return apiError(403, "no_permission", "Your role doesn't include this. Ask the owner if you need it.");
    }

    let body: Record<string, unknown> = {};
    if (req.method === "POST") {
      try {
        const raw = await readBodyLimited(req, route.maxBody ?? 64 * 1024);
        const v = raw ? (JSON.parse(raw) as unknown) : {};
        if (!v || typeof v !== "object" || Array.isArray(v)) return bad("The request wasn't understood. Please reload the page and try again.");
        body = v as Record<string, unknown>;
      } catch {
        return bad("The request was too large or wasn't understood.");
      }
    }
    const params: Record<string, string> = {};
    const m = route.re.exec(path)!;
    route.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1]!)));

    const ctx: Ctx = {
      deps,
      db: deps.db,
      staff,
      req,
      params,
      query: url.searchParams,
      body,
      meta,
      can: (p) => staff.permissions.has(p),
      async audit(action, target, details = {}, q) {
        await (q ?? deps.db).query("INSERT INTO audit_log (actor_user_id, action, target_user_id, details) VALUES ($1, $2, $3, $4)", [
          staff.userId,
          action,
          target,
          JSON.stringify(details),
        ]);
      },
    };
    try {
      return await route.handler(ctx);
    } catch (err) {
      if (err instanceof BadInput) return bad(err.message);
      throw err;
    }
  };
}
