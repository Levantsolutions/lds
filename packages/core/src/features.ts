/**
 * The owner's on/off switches, set on the admin area's "Features" page.
 *
 * Kept in app_settings next to the prices and read through a short cache, so
 * a change reaches every function within a minute without a deploy. A switch
 * that can't be read counts as off: a new feature never turns itself on.
 */
import type { Db, Queryable } from "./db";

export interface Features {
  /** The GitHub connector: Claude.ai (and other chat apps) ask about a customer's GitHub repositories through Less Usage. */
  github_connector: boolean;
}

export const DEFAULT_FEATURES: Features = { github_connector: false };

export const FEATURE_LABELS: Record<keyof Features, { title: string; detail: string }> = {
  github_connector: {
    title: "GitHub connector for Claude.ai",
    detail:
      "Customers share GitHub repositories (read only) and add Less Usage to Claude.ai as a connector. When it's off, the connector stops answering, chat apps can't sign in, and the console hides it. Nothing is deleted: turning it back on carries on where it stopped.",
  },
};

const CACHE_MS = 30_000;
const cache = new WeakMap<object, { at: number; value: Features }>();

function clean(v: Record<string, unknown> | undefined): Features {
  const out = { ...DEFAULT_FEATURES };
  for (const k of Object.keys(DEFAULT_FEATURES) as (keyof Features)[]) {
    if (typeof v?.[k] === "boolean") out[k] = v[k] as boolean;
  }
  return out;
}

export async function loadFeatures(db: Queryable, opts: { fresh?: boolean } = {}): Promise<Features> {
  const hit = cache.get(db);
  if (!opts.fresh && hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  let value = DEFAULT_FEATURES;
  try {
    const { rows } = await db.query<{ value: Record<string, unknown> }>("SELECT value FROM app_settings WHERE key = 'features'");
    value = clean(rows[0]?.value);
  } catch {
    value = DEFAULT_FEATURES; // unreadable: everything new stays off
  }
  cache.set(db, { at: Date.now(), value });
  return value;
}

export async function saveFeatures(db: Db | Queryable, f: Features, actorId: string): Promise<void> {
  await db.query(
    `INSERT INTO app_settings (key, value, updated_at, updated_by) VALUES ('features', $1, now(), $2)
     ON CONFLICT (key) DO UPDATE SET value = $1, updated_at = now(), updated_by = $2`,
    [JSON.stringify(clean(f as unknown as Record<string, unknown>)), actorId],
  );
  cache.delete(db);
}

/** Forgets the cached switches (tests, and right after a change in this instance). */
export function forgetFeatures(db: object): void {
  cache.delete(db);
}
