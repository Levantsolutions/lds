/**
 * Who may do what in the control panel and control plane.
 *
 * The owner is named in the environment (LESSUSAGE_OWNER_EMAILS), never in a
 * table, so no one can promote themselves to owner through the database or
 * the admin pages. The owner has every permission. Everyone else is staff: a
 * member with one role, and a role is the list of permissions the owner ticked.
 *
 * Every admin request is checked here on the server; the pages only hide what
 * a person can't use.
 */
import type { Db } from "../db";
import { readSession } from "../sessions";

/** Every permission, grouped as the roles page shows them. */
export const PERMISSIONS = {
  "Customers": {
    "customers.view": "See customers, their accounts, keys, usage and history",
    "customers.notes": "Write private notes about customers",
    "customers.sign_out": "Sign a customer out of every device",
    "customers.password_reset": "Send a customer a password reset email",
    "customers.keys": "Switch off a customer's access keys",
    "customers.status": "Suspend, ban or reactivate accounts",
    "customers.delete": "Delete a customer's account for good",
  },
  "Support": {
    "support.view": "See support tickets",
    "support.reply": "Reply to tickets and change their status",
    "support.manage": "Assign tickets and manage saved replies",
  },
  "Payments": {
    "billing.view": "See plans, payments and invoices",
    "billing.manage": "Cancel or resume a customer's plan",
    "credits.adjust": "Add or remove prepaid credit (with a reason)",
    "billing.refund": "Refund a customer's payment, case by case (moves real money)",
    "pricing.manage": "Change prices and promotions (plans and whether they are charged for, free AI usage, top-ups, margin)",
  },
  "Reports": {
    "reports.view": "See customer and usage reports",
    "finance.view": "See revenue, provider costs and margin",
    "exports.download": "Download reports as spreadsheets (CSV)",
  },
  "Safety": {
    "abuse.view": "See abuse flags and blocked addresses",
    "abuse.manage": "Resolve flags and manage blocked addresses",
    "audit.view": "See the record of every admin action",
  },
  "Website": {
    "site.edit": "Edit website pages and text (drafts)",
    "site.publish": "Publish, unpublish and delete website pages",
    "analytics.view": "See website visitor analytics",
  },
  "Team": {
    "staff.manage": "Invite staff, and create and change roles",
  },
  "Features": {
    "features.manage": "Switch features on and off for every customer (the GitHub connector)",
  },
} as const;

type Groups = typeof PERMISSIONS;
export type Permission = { [G in keyof Groups]: keyof Groups[G] }[keyof Groups] & string;

export const ALL_PERMISSIONS: Permission[] = Object.values(PERMISSIONS).flatMap((g) => Object.keys(g)) as Permission[];

export function isPermission(p: unknown): p is Permission {
  return typeof p === "string" && (ALL_PERMISSIONS as string[]).includes(p);
}

export interface Staff {
  userId: string;
  email: string;
  owner: boolean;
  roleName: string;
  permissions: Set<Permission>;
  mfa: boolean;
  tokenHash: Buffer;
}

/** The owner's email addresses, from the environment, lower-cased. */
export function ownerEmails(env: Record<string, string | undefined> = process.env): string[] {
  return (env.LESSUSAGE_OWNER_EMAILS ?? env.LESSUSAGE_OWNER_EMAIL ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e.includes("@"));
}

export type StaffCheck = { ok: true; staff: Staff } | { ok: false; reason: "signed_out" | "not_staff" | "mfa_required" };

/**
 * The signed-in person, if they're the owner or active staff. Staff must have
 * signed in with two-step verification unless `requireMfa` is off.
 */
export async function loadStaff(db: Db, req: Request, opts: { owners: string[]; requireMfa: boolean; ownerSignin?: boolean }): Promise<StaffCheck> {
  const session = await readSession(db, req);
  if (!session) return { ok: false, reason: "signed_out" };
  const { rows } = await db.query<{
    email: string;
    email_verified: boolean;
    status: string | null;
    role_name: string | null;
    permissions: string[] | null;
  }>(
    `SELECT u.email, u.email_verified, m.status, r.name AS role_name, r.permissions
       FROM users u
       LEFT JOIN staff_members m ON m.user_id = u.id
       LEFT JOIN staff_roles r ON r.id = m.role_id
      WHERE u.id = $1`,
    [session.userId],
  );
  const row = rows[0];
  if (!row) return { ok: false, reason: "signed_out" };
  // Only a verified address counts as the owner's. While the owner's username and
  // password are set, only a session from the hidden sign-in page counts.
  const ownerEmail = row.email_verified && opts.owners.includes(row.email.toLowerCase());
  const fromOwnerPage = session.method === "owner_password";
  const owner = ownerEmail && (!opts.ownerSignin || fromOwnerPage);
  if (!owner && row.status !== "active") return { ok: false, reason: "not_staff" };
  // The owner's page is a username and password by the owner's choice; everyone else needs two-step sign-in.
  if (opts.requireMfa && !session.mfa && !(owner && fromOwnerPage)) return { ok: false, reason: "mfa_required" };
  const permissions = new Set<Permission>(owner ? ALL_PERMISSIONS : (row.permissions ?? []).filter(isPermission));
  return {
    ok: true,
    staff: { userId: session.userId, email: row.email, owner, roleName: owner ? "Owner" : row.role_name ?? "", permissions, mfa: session.mfa, tokenHash: session.tokenHash },
  };
}
