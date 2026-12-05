/**
 * One JSON POST to a provider, for the adapters that call a provider's HTTP
 * API directly (OpenAI, Google). No retries: the relay's deadline bounds the
 * total, and a quick second try rarely fits in it.
 *
 * Zero retention: nothing here logs. Network and parse failures become a
 * ProviderError carrying only a kind; the response body goes back to the
 * adapter, which reads counts, status codes and error codes from it and drops
 * the rest. A provider's error message is never passed on.
 */
import { ProviderError } from "./types";

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface JsonReply {
  status: number;
  ok: boolean;
  /** Parsed body, or undefined when it wasn't JSON. */
  data: unknown;
}

export async function postJson(fetchImpl: FetchLike, url: string, headers: Record<string, string>, body: unknown, signal: AbortSignal): Promise<JsonReply> {
  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json", ...headers },
      body: JSON.stringify(body),
      signal,
    });
  } catch {
    throw new ProviderError(signal.aborted ? "timeout" : "unavailable");
  }
  let data: unknown;
  try {
    data = await res.json();
  } catch {
    if (signal.aborted) throw new ProviderError("timeout");
    data = undefined;
  }
  return { status: res.status, ok: res.ok, data };
}

/** `obj[key]` when obj is an object, else undefined. */
export function field(obj: unknown, key: string): unknown {
  return obj !== null && typeof obj === "object" ? (obj as Record<string, unknown>)[key] : undefined;
}

export function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

export function str(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

export function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
