/**
 * Per-user access keys ("lu_test_…", "lu_live_…").
 *
 * A key is shown to its owner once. The database keeps its visible prefix and
 * an HMAC-SHA256 of the whole key under a server-side pepper
 * (LESSUSAGE_KEY_PEPPER), so a copy of the table can't be used to call the
 * relay, and lookups are one indexed equality match.
 */
import { createHmac, randomInt } from "node:crypto";
import { bearerToken, type Authenticator } from "./auth";
import type { Db, Queryable } from "./db";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const KEY_FORMAT = /^lu_(live|test|dev)_[A-Za-z0-9]{20,100}$/;
export const KEY_BODY_LENGTH = 40;
export const PREFIX_LENGTH = 12;

export type KeyEnv = "live" | "test";

/** Most active keys an account can have at once. */
export const MAX_ACTIVE_KEYS = 10;

export function generateKey(env: KeyEnv): string {
  let body = "";
  for (let i = 0; i < KEY_BODY_LENGTH; i++) body += ALPHABET[randomInt(ALPHABET.length)];
  return `lu_${env}_${body}`;
}

export function isKeyShaped(key: string): boolean {
  return KEY_FORMAT.test(key);
}

/** The pepper, from LESSUSAGE_KEY_PEPPER (hex, at least 32 bytes). Throws when missing or weak. */
export function loadPepper(env: Record<string, string | undefined> = process.env): Buffer {
  const hex = env.LESSUSAGE_KEY_PEPPER ?? "";
  if (!/^[0-9a-f]{64,}$/i.test(hex)) throw new Error("LESSUSAGE_KEY_PEPPER must be at least 32 random bytes, as hex");
  return Buffer.from(hex, "hex");
}

export function hashKey(key: string, pepper: Buffer): Buffer {
  return createHmac("sha256", pepper).update(key).digest();
}

export interface CreatedKey {
  id: string;
  /** The full key. Returned once, never stored. */
  key: string;
  prefix: string;
  name: string;
  createdAt: string;
}

export async function createApiKey(db: Queryable, userId: string, opts: { name?: string; env: KeyEnv; pepper: Buffer }): Promise<CreatedKey> {
  const key = generateKey(opts.env);
  const prefix = key.slice(0, PREFIX_LENGTH);
  const name = (opts.name ?? "").trim().slice(0, 60) || "Access key";
  const { rows } = await db.query<{ id: string; created_at: Date }>(
    "INSERT INTO api_keys (user_id, name, prefix, key_hash) VALUES ($1, $2, $3, $4) RETURNING id, created_at",
    [userId, name, prefix, hashKey(key, opts.pepper)],
  );
  const row = rows[0]!;
  return { id: row.id, key, prefix, name, createdAt: row.created_at.toISOString() };
}

export interface KeySummary {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export async function listApiKeys(db: Db, userId: string): Promise<KeySummary[]> {
  const { rows } = await db.query<{ id: string; name: string; prefix: string; created_at: Date; last_used_at: Date | null }>(
    "SELECT id, name, prefix, created_at, last_used_at FROM api_keys WHERE user_id = $1 AND revoked_at IS NULL ORDER BY created_at",
    [userId],
  );
  return rows.map((r) => ({ id: r.id, name: r.name, prefix: r.prefix, createdAt: r.created_at.toISOString(), lastUsedAt: r.last_used_at?.toISOString() ?? null }));
}

/** Revokes one of the user's own keys. Returns false when there was no such active key. */
export async function revokeApiKey(db: Db, userId: string, keyId: string): Promise<boolean> {
  const { rowCount } = await db.query("UPDATE api_keys SET revoked_at = now() WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL", [keyId, userId]);
  return (rowCount ?? 0) > 0;
}

/**
 * The relay's authenticator: a bearer key that is well formed, known and not
 * revoked. The account's own state (suspended, plan, money) is checked later,
 * where the refusal can say what is wrong.
 */
export function dbAuthenticator(db: Db, pepper: Buffer): Authenticator {
  return async (req) => {
    const token = bearerToken(req);
    if (!token || !isKeyShaped(token)) return null;
    const { rows } = await db.query<{
      id: string;
      user_id: string;
      provider: string | null;
      bulk_read_model: string | null;
      bulk_read_effort: string | null;
      code_write_model: string | null;
      code_write_effort: string | null;
    }>(
      `SELECT k.id, k.user_id, p.provider, p.bulk_read_model, p.bulk_read_effort, p.code_write_model, p.code_write_effort
         FROM api_keys k LEFT JOIN provider_configs p ON p.user_id = k.user_id
        WHERE k.key_hash = $1 AND k.revoked_at IS NULL`,
      [hashKey(token, pepper)],
    );
    const row = rows[0];
    if (!row) return null;
    // Recorded at most once a minute per key, without holding up the request.
    void db
      .query("UPDATE api_keys SET last_used_at = now() WHERE id = $1 AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute')", [row.id])
      .catch(() => {});
    const choice = row.provider
      ? { provider: row.provider, readModel: row.bulk_read_model, readEffort: row.bulk_read_effort, writeModel: row.code_write_model, writeEffort: row.code_write_effort }
      : null;
    return { keyId: row.id, userId: row.user_id, choice };
  };
}
