import { z } from "zod";
import { rateLimit } from "../rate-limit";
import { EmailTakenError, createUser, findUserByEmail, type User } from "../store/users";
import { hashPassword, verifyDummy, verifyPassword } from "./password";

const email = z.string().trim().toLowerCase().pipe(z.email().max(254));

export const registerSchema = z.object({ email, password: z.string().min(10).max(128) });
export const loginSchema = z.object({ email, password: z.string().min(1).max(128) });

export type RegisterResult = { ok: true; user: User } | { ok: false; error: "invalid" | "taken" | "rate_limited" };

const HOUR = 60 * 60 * 1000;
const LOGIN_WINDOW = 15 * 60 * 1000;

export async function registerUser(input: unknown): Promise<RegisterResult> {
  const parsed = registerSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  // Every new user costs Blob operations on a free quota, so cap sign-ups per instance.
  if (!rateLimit("register", 30, HOUR)) return { ok: false, error: "rate_limited" };
  try {
    const user = await createUser(parsed.data.email, await hashPassword(parsed.data.password));
    return { ok: true, user };
  } catch (e) {
    if (e instanceof EmailTakenError) return { ok: false, error: "taken" };
    throw e;
  }
}

/** Returns the user on success. Returns null for every failure, so callers cannot tell the reason. */
export async function verifyLogin(input: unknown): Promise<User | null> {
  const parsed = loginSchema.safeParse(input);
  if (!parsed.success) return null;
  const { email, password } = parsed.data;
  if (!rateLimit(`login:${email}`, 10, LOGIN_WINDOW)) return null;
  const user = await findUserByEmail(email);
  if (!user) {
    await verifyDummy(password);
    return null;
  }
  return (await verifyPassword(password, user.passwordHash)) ? user : null;
}
