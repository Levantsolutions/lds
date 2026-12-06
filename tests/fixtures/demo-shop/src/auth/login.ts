import { z } from "zod";
import { checkPassword } from "./passwords";
import { createSessionCookie } from "./session";
import { findUserByEmail, recordFailedLogin, failedLoginsSince } from "../db";

const LoginBody = z.object({ email: z.string().email(), password: z.string().min(1) });

/** After 5 wrong passwords in 15 minutes, the account waits 15 minutes. */
export const MAX_FAILED = 5;
export const LOCK_MINUTES = 15;

export async function login(body: unknown, secret: string): Promise<{ status: number; cookie?: string; message: string }> {
  const parsed = LoginBody.safeParse(body);
  if (!parsed.success) return { status: 400, message: "Enter your email and password." };
  const { email, password } = parsed.data;

  const since = new Date(Date.now() - LOCK_MINUTES * 60_000);
  if ((await failedLoginsSince(email, since)) >= MAX_FAILED) {
    return { status: 429, message: `Too many attempts. Try again in ${LOCK_MINUTES} minutes.` };
  }

  const user = await findUserByEmail(email.toLowerCase());
  // The same message either way, so nobody can find out which emails have accounts.
  if (!user || !(await checkPassword(user.passwordHash, password))) {
    await recordFailedLogin(email);
    return { status: 401, message: "That email and password don't match." };
  }
  return { status: 200, cookie: createSessionCookie(user.id, secret), message: "Signed in." };
}
