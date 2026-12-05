/**
 * Netlify Edge Function for /app/* and /admin/*: without a session cookie, go to the home
 * page to sign in, and come back here afterwards. It only checks that the
 * cookie is present (the edge has no database); every API the page calls
 * checks the session for real.
 */
export default async (request: Request, context: { next: () => Promise<Response> }): Promise<Response> => {
  const cookie = request.headers.get("cookie") ?? "";
  if (/(?:^|;\s*)__Host-lu_session=[A-Za-z0-9_-]{43}(?:;|$)/.test(cookie)) return context.next();
  const url = new URL(request.url);
  const back = encodeURIComponent(url.pathname + url.search);
  return Response.redirect(new URL(`/?auth=signin_required&return_to=${back}`, url), 302);
};
