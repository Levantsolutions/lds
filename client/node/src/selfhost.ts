/**
 * Self-host: the same reading and writing as the hosted relay, run on this
 * computer with the customer's own AI provider key. Files go straight from
 * here to their provider; nothing about them reaches Less Usage.
 *
 * The only thing sent to Less Usage is this computer's Less Usage key, about
 * once a day, to fetch a signed licence (GET /api/license). The licence is
 * kept in the settings folder, so work carries on offline until it expires.
 * If there's no valid licence, self-host stops and says so: it never falls
 * back to sending files to the hosted relay.
 */
import fs from "node:fs";
import path from "node:path";
import { createDelegateHandler, type DelegateDeps } from "../../../packages/core/src/delegate";
import { loadRelayConfig } from "../../../packages/core/src/config";
import type { Logger } from "../../../packages/core/src/logger";
import { verifyLicense, type LicensePayload, type PublicJwk } from "../../../packages/core/src/license";
import type { ModelChoice } from "../../../packages/core/src/routing";
import { AnthropicAdapter, GoogleAdapter, OpenAIAdapter, ProviderError, type HostedProviderId, type ProviderAdapter } from "../../../packages/providers/src/index";
import { configDir } from "./config";
import type { DelegateBody, RelayResult } from "./relay";

type Env = Record<string, string | undefined>;
type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export const LICENSE_FILE = "license.json";
/** How often a still-valid licence is refreshed. */
const REFRESH_MS = 24 * 3_600_000;
/** After a failed refresh, wait this long before trying again (the old licence keeps working meanwhile). */
const RETRY_MS = 3_600_000;

export interface CachedLicense {
  license: string;
  public_key: PublicJwk;
  expires_at: string;
  checked_at: string;
  choice: ModelChoice | null;
  /** Last failed refresh, so a flaky network isn't retried on every request. */
  failed_at?: string;
}

/** Which provider a key belongs to, from its shape. Null when it isn't one we know. */
export function providerForKey(key: string): HostedProviderId | null {
  const k = key.trim();
  if (/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(k)) return "anthropic";
  if (/^sk-[A-Za-z0-9_-]{20,}$/.test(k)) return "openai";
  if (/^AIza[A-Za-z0-9_-]{30,}$/.test(k)) return "google";
  return null;
}

export const PROVIDER_NAMES: Record<HostedProviderId, string> = { anthropic: "Anthropic (Claude)", openai: "OpenAI", google: "Google (Gemini)" };

export function adapterFor(provider: HostedProviderId, apiKey: string, fetchImpl?: FetchLike): ProviderAdapter {
  if (provider === "openai") return new OpenAIAdapter({ apiKey, fetch: fetchImpl });
  if (provider === "google") return new GoogleAdapter({ apiKey, fetch: fetchImpl });
  return new AnthropicAdapter({ apiKey });
}

export function readLicense(env: Env = process.env): CachedLicense | null {
  try {
    const v = JSON.parse(fs.readFileSync(path.join(configDir(env), LICENSE_FILE), "utf8")) as CachedLicense;
    return typeof v.license === "string" && v.public_key ? v : null;
  } catch {
    return null;
  }
}

function writeLicense(v: CachedLicense, env: Env): void {
  try {
    fs.mkdirSync(configDir(env), { recursive: true, mode: 0o700 });
    const file = path.join(configDir(env), LICENSE_FILE);
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(v), { mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch {
    /* the licence is fetched again next time */
  }
}

export function forgetLicense(env: Env = process.env): void {
  try {
    fs.rmSync(path.join(configDir(env), LICENSE_FILE), { force: true });
  } catch {
    /* nothing to remove */
  }
}

export type LicenseState = { ok: true; payload: LicensePayload; cached: CachedLicense } | { ok: false; code: string; message: string };

/**
 * A valid licence: the cached one while it's fresh, otherwise a new one from
 * Less Usage. When Less Usage can't be reached, the cached one is used until it expires.
 */
export async function ensureLicense(
  endpoint: string,
  key: string,
  opts: { userAgent: string; fetch?: FetchLike; env?: Env; now?: () => Date },
): Promise<LicenseState> {
  const env = opts.env ?? process.env;
  const now = (opts.now ?? (() => new Date()))();
  const cached = readLicense(env);
  const valid = cached ? verifyLicense(cached.public_key, cached.license, now) : null;
  const age = cached ? now.getTime() - Date.parse(cached.checked_at) : Infinity;
  const recentlyFailed = cached?.failed_at ? now.getTime() - Date.parse(cached.failed_at) < RETRY_MS : false;
  if (valid && cached && (age < REFRESH_MS || recentlyFailed)) return { ok: true, payload: valid, cached };

  const fetchImpl = opts.fetch ?? ((u, i) => fetch(u, i));
  let res: Response;
  try {
    res = await fetchImpl(`${endpoint}/api/license`, {
      method: "GET",
      headers: { authorization: `Bearer ${key}`, accept: "application/json", "user-agent": opts.userAgent },
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    if (valid && cached) {
      writeLicense({ ...cached, failed_at: now.toISOString() }, env);
      return { ok: true, payload: valid, cached };
    }
    return { ok: false, code: "network", message: "Couldn't reach Less Usage to check that your account is active (needed to use your own AI key). Check the internet connection." };
  }
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    /* not JSON */
  }
  if (res.ok && data && typeof data.license === "string" && data.public_key) {
    const fresh: CachedLicense = { license: data.license, public_key: data.public_key, expires_at: data.expires_at, checked_at: now.toISOString(), choice: data.choice ?? null };
    const payload = verifyLicense(fresh.public_key, fresh.license, now);
    if (payload) {
      writeLicense(fresh, env);
      return { ok: true, payload, cached: fresh };
    }
    return { ok: false, code: "bad_license", message: "Less Usage sent a licence this add-on couldn't check. Please update the add-on." };
  }
  // Less Usage answered no (plan ended, key switched off): stop using the old licence.
  if (res.status === 401 || res.status === 402 || res.status === 403) {
    forgetLicense(env);
    return { ok: false, code: res.status === 401 ? "unauthorized" : "no_license", message: data?.error?.message ?? "Your Less Usage plan isn't active." };
  }
  if (valid && cached) {
    writeLicense({ ...cached, failed_at: now.toISOString() }, env);
    return { ok: true, payload: valid, cached };
  }
  return { ok: false, code: "license_unavailable", message: data?.error?.message ?? "Couldn’t check that your account is active just now." };
}

/** A provider that is never meant to answer (the route always uses the customer's own). */
const UNUSED: ProviderAdapter = {
  id: "anthropic",
  send: async () => {
    throw new ProviderError("misconfigured");
  },
};

/**
 * Runs one request through the relay's own code, in this process, with the
 * customer's key. Returns the same shape as a hosted call.
 */
export async function delegateLocally(
  providerKey: string,
  body: DelegateBody,
  opts: { choice: ModelChoice | null; fetch?: FetchLike; deadlineMs?: number },
): Promise<RelayResult> {
  const provider = providerForKey(providerKey);
  if (!provider) return { ok: false, code: "provider_key", status: 0, message: "The AI provider key you saved doesn't look like an Anthropic, OpenAI or Google key." };
  const adapter = adapterFor(provider, providerKey, opts.fetch);
  // The account's model choice applies when it's for the same provider as the key; otherwise that provider's recommended models.
  const choice: ModelChoice = opts.choice?.provider === provider ? opts.choice : { provider, readModel: null, readEffort: null, writeModel: null, writeEffort: null };
  const config = { ...loadRelayConfig({}), deadlineMs: opts.deadlineMs ?? 110_000, maxBodyBytes: 20 * 1024 * 1024 };
  let failure: string | null = null;
  const logger: Logger = { log: (_event, fields) => void (failure = typeof fields.error_code === "string" ? fields.error_code : null) };
  const deps: DelegateDeps = {
    provider: UNUSED,
    providers: { [provider]: adapter },
    authenticate: async () => ({ keyId: "local", userId: null, choice }),
    // Nothing is written anywhere: only the failure code is kept in memory, to explain a failure.
    logger,
    config,
  };
  const handler = createDelegateHandler(deps);
  const res = await handler(
    new Request("http://localhost/v1/delegate", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer local" }, body: JSON.stringify(body) }),
    { requestId: crypto.randomUUID() },
  );
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    /* not JSON */
  }
  if (res.ok && data && typeof data.answer === "string") return { ok: true, reply: data };
  const code = typeof data?.error?.code === "string" ? data.error.code : "bad_response";
  let message = typeof data?.error?.message === "string" ? data.error.message : "The AI provider didn't answer.";
  if (failure === "provider_misconfigured") message = `${PROVIDER_NAMES[provider]} didn't accept the AI provider key you saved, or doesn't offer the chosen model to it. Check the key in your provider's account and save it again.`;
  if (failure === "provider_quota") message = `Your ${PROVIDER_NAMES[provider]} account has run out of credit or reached its spending limit. Add credit there, then ask again.`;
  return { ok: false, code, status: res.status, message };
}
