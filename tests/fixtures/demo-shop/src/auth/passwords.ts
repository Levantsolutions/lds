import argon2 from "argon2";

/** Minimum length for a new password. Longer is always allowed. */
export const MIN_PASSWORD_LENGTH = 12;

/** Hashes a new password with Argon2id before it is stored. */
export async function hashPassword(plain: string): Promise<string> {
  if (plain.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`Passwords need at least ${MIN_PASSWORD_LENGTH} characters.`);
  }
  return argon2.hash(plain, { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 });
}

/** Checks a password against its stored hash. Never throws for a wrong password. */
export async function checkPassword(hash: string, plain: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, plain);
  } catch {
    return false;
  }
}
