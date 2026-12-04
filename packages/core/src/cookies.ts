/**
 * Cookies for the sign-in flow and the console session.
 *
 * Every cookie is `__Host-` prefixed: Secure, Path=/, no Domain, so it is
 * sent only over HTTPS to this exact host and can't be set by a subdomain.
 * Browsers treat http://localhost as secure, so local development works too.
 */

export function parseCookies(header: string | null): Map<string, string> {
  const out = new Map<string, string>();
  if (!header) return out;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i < 1) continue;
    const name = part.slice(0, i).trim();
    const value = part.slice(i + 1).trim();
    if (!out.has(name)) out.set(name, value);
  }
  return out;
}

export function readCookie(req: Request, name: string): string | null {
  return parseCookies(req.headers.get("cookie")).get(name) ?? null;
}

/** A `__Host-` cookie: HttpOnly, Secure, SameSite=Lax, Path=/. maxAge 0 deletes it. */
export function hostCookie(name: string, value: string, maxAgeSeconds: number): string {
  if (!name.startsWith("__Host-")) throw new Error("Session cookies must use the __Host- prefix");
  if (!/^[A-Za-z0-9._~-]*$/.test(value)) throw new Error("Cookie values must be URL-safe");
  return `${name}=${value}; Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}; Path=/; HttpOnly; Secure; SameSite=Lax`;
}

export function clearCookie(name: string): string {
  return hostCookie(name, "", 0);
}
