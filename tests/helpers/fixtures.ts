/**
 * Test accounts: a user with a hosted plan in a given state, a wallet with a
 * given balance (written through the ledger, as top-ups are) and one access key.
 */
import { randomBytes } from "node:crypto";
import { createApiKey, type Db } from "../../packages/core/src/index";

export const TEST_PEPPER = Buffer.alloc(32, 7);

export interface AccountSpec {
  status?: "active" | "suspended" | "banned";
  /** Hosted plan status (default: trialing, as after sign-up); null for no plan at all. */
  plan?: "trialing" | "active" | "past_due" | "unpaid" | "canceled" | "incomplete" | "incomplete_expired" | "paused" | null;
  /** Days until the trial ends; negative for a trial that has ended. */
  trialDays?: number;
  balanceMicros?: number;
}

export interface TestAccount {
  userId: string;
  key: string;
  keyId: string;
}

export async function createAccount(db: Db, spec: AccountSpec = {}): Promise<TestAccount> {
  const tag = randomBytes(6).toString("hex");
  const { rows } = await db.query<{ id: string }>("INSERT INTO users (auth0_sub, email, email_verified, status) VALUES ($1, $2, true, $3) RETURNING id", [
    `test|${tag}`,
    `user-${tag}@example.test`,
    spec.status ?? "active",
  ]);
  const userId = rows[0]!.id;
  const plan = spec.plan === undefined ? "trialing" : spec.plan;
  if (plan !== null) {
    await db.query(
      "INSERT INTO subscriptions (user_id, plan, status, trial_ends_at) VALUES ($1, 'hosted', $2, now() + $3::float8 * interval '1 day')",
      [userId, plan, plan === "trialing" ? (spec.trialDays ?? 90) : null],
    );
  }
  await db.query("INSERT INTO wallets (user_id, balance_micros) VALUES ($1, $2)", [userId, spec.balanceMicros ?? 0]);
  if (spec.balanceMicros) {
    await db.query("INSERT INTO credits (user_id, delta_micros, kind, ref) VALUES ($1, $2, 'topup', $3)", [userId, spec.balanceMicros, `test:${tag}`]);
  }
  const key = await createApiKey(db, userId, { name: "Test", env: "test", pepper: TEST_PEPPER });
  return { userId, key: key.key, keyId: key.id };
}

export async function walletOf(db: Db, userId: string): Promise<{ balance: number; ledger: number; openHolds: number }> {
  const { rows } = await db.query<{ balance: string; ledger: string; holds: string }>(
    `SELECT (SELECT balance_micros FROM wallets WHERE user_id = $1) AS balance,
            (SELECT COALESCE(SUM(delta_micros), 0) FROM credits WHERE user_id = $1) AS ledger,
            (SELECT COUNT(*) FROM wallet_holds WHERE user_id = $1 AND settled_at IS NULL) AS holds`,
    [userId],
  );
  const r = rows[0]!;
  return { balance: Number(r.balance), ledger: Number(r.ledger), openHolds: Number(r.holds) };
}
