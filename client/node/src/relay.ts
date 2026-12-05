/**
 * One request to the Less Usage relay (POST /v1/delegate). The files travel
 * over HTTPS; the relay passes them to the AI model the account chose and
 * keeps no copy. Nothing here logs.
 */

export interface DelegateFile {
  path: string;
  content: string;
}

export type DelegateBody =
  | { mode: "bulk-read"; question: string; files: DelegateFile[] }
  | { mode: "code-write"; spec: string; reference: string; target: string; files: DelegateFile[] };

export interface DelegateReply {
  answer: string;
  model?: string;
  check?: { passed: boolean; issues: string[] };
  /** provider_cost_cents: Self-host only, what the customer's own AI provider bills for the calls. */
  usage?: { input_units?: number; output_units?: number; cost_cents?: number; provider_cost_cents?: number };
}

export type RelayResult = { ok: true; reply: DelegateReply } | { ok: false; code: string; message: string; status: number };

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/** Plain http would carry code across the network unencrypted; only this computer is allowed. */
export function isSafeEndpoint(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    return u.protocol === "https:" || (u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1"));
  } catch {
    return false;
  }
}

export async function delegate(
  endpoint: string,
  key: string,
  body: DelegateBody,
  opts: { userAgent: string; timeoutMs?: number; fetch?: FetchLike },
): Promise<RelayResult> {
  if (!isSafeEndpoint(endpoint)) return { ok: false, code: "not_configured", status: 0, message: "The Less Usage address isn't an encrypted (https) address, so nothing was sent." };
  const fetchImpl = opts.fetch ?? ((u, i) => fetch(u, i));
  let res: Response;
  try {
    res = await fetchImpl(`${endpoint}/v1/delegate`, {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json", accept: "application/json", "user-agent": opts.userAgent },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 40_000),
    });
  } catch (err) {
    const timedOut = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
    return timedOut
      ? { ok: false, code: "timeout", status: 0, message: "Less Usage took too long to answer." }
      : { ok: false, code: "network", status: 0, message: "Couldn't reach Less Usage. Check the internet connection." };
  }
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    /* not JSON */
  }
  if (res.ok && data && typeof data.answer === "string") return { ok: true, reply: data as DelegateReply };
  const code = typeof data?.error?.code === "string" ? data.error.code : "bad_response";
  const message =
    typeof data?.error?.message === "string"
      ? data.error.message
      : res.status === 404 || res.status === 405
        ? "The Less Usage address looks wrong."
        : res.status >= 500
          ? "Less Usage is busy or took too long to answer."
          : `Less Usage gave an answer this tool couldn't read (HTTP ${res.status}).`;
  return { ok: false, code, message, status: res.status };
}

export function commas(n: number): string {
  return Math.round(n).toLocaleString("en-US");
}

export function dollars(cents: number): string {
  const d = cents / 100;
  return `$${d < 0.01 ? d.toFixed(4) : d < 1 ? d.toFixed(3) : d.toFixed(2)}`;
}
