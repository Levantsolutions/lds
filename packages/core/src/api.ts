/** Guards shared by the console's JSON endpoints. */
import { isSameOrigin } from "./auth-routes";
import type { Db } from "./db";
import { json } from "./http";
import { readSession, type Session } from "./sessions";

/** Every state-changing console call sends this header; a form or link on another site can't. */
export const CSRF_HEADER = "x-requested-with";
export const CSRF_VALUE = "lessusage";

export function apiError(status: number, code: string, message: string): Response {
  return json(status, { error: { code, message } });
}

/**
 * A POST from our own pages by a signed-in person: the method, the Origin, the
 * custom header and the session. Returns the session, or the response to send.
 */
export async function requirePost(db: Db, req: Request, siteUrl: string): Promise<Session | Response> {
  if (req.method !== "POST") return apiError(405, "method_not_allowed", "This action needs a button in your Less Usage account.");
  if (!isSameOrigin(req, siteUrl) || req.headers.get(CSRF_HEADER) !== CSRF_VALUE) {
    return apiError(403, "forbidden", "This action can only be taken from your Less Usage account page.");
  }
  const session = await readSession(db, req);
  if (!session) return apiError(401, "signed_out", "You've been signed out. Please sign in again.");
  return session;
}
