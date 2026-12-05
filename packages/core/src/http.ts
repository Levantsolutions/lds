/** Response helpers. Function responses carry the same security headers as static files. */
import { RelayError } from "./errors";

const SECURITY_HEADERS: Record<string, string> = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "strict-transport-security": "max-age=63072000; includeSubDomains; preload",
  "referrer-policy": "no-referrer",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
  "x-frame-options": "DENY",
};

export function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...SECURITY_HEADERS, ...headers },
  });
}

/** A file to save (a CSV export), with the same security headers. */
export function download(body: string, filename: string, type = "text/csv; charset=utf-8"): Response {
  return new Response(body, {
    status: 200,
    headers: { ...SECURITY_HEADERS, "content-type": type, "content-disposition": `attachment; filename="${filename.replace(/[^A-Za-z0-9._-]/g, "_")}"` },
  });
}

/** A redirect carrying the same security headers, plus any cookies to set. */
export function redirect(location: string, status: 302 | 303 = 302, cookies: string[] = []): Response {
  const headers = new Headers({ ...SECURITY_HEADERS, location });
  for (const c of cookies) headers.append("set-cookie", c);
  return new Response(null, { status, headers });
}

export function errorResponse(err: RelayError, requestId: string, headers: Record<string, string> = {}): Response {
  return json(
    err.status,
    { error: { code: err.code, message: err.humanMessage }, request_id: requestId },
    { "x-request-id": requestId, ...headers },
  );
}

/**
 * Read a request body as text, refusing more than maxBytes even when
 * Content-Length is missing or wrong. The body is held in memory only.
 */
export async function readBodyLimited(req: Request, maxBytes: number): Promise<string> {
  const declared = Number(req.headers.get("content-length") ?? "NaN");
  if (Number.isFinite(declared) && declared > maxBytes) throw new RelayError("payload_too_large");
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new RelayError("payload_too_large");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}
