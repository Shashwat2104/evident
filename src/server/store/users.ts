import { createHash } from "node:crypto";
import { z } from "zod";
import { AlreadyExistsError, getStore } from "./blob";

export const UserSchema = z.object({
  id: z.string().uuid(), // random; this is the ownerKey. Never derived from the email.
  email: z.string(),
  passwordHash: z.string(),
  createdAt: z.string(),
});
export type User = z.infer<typeof UserSchema>;

export class EmailTakenError extends Error {}

// `email` must already be normalised (trimmed, lower-case) by the caller.
const userPath = (email: string) => `users/${createHash("sha256").update(email).digest("hex")}.json`;

const enc = new TextEncoder();
const dec = new TextDecoder();

export async function createUser(email: string, passwordHash: string): Promise<User> {
  const user: User = { id: crypto.randomUUID(), email, passwordHash, createdAt: new Date().toISOString() };
  try {
    await getStore().create(userPath(email), enc.encode(JSON.stringify(user)), "application/json");
  } catch (e) {
    if (e instanceof AlreadyExistsError) throw new EmailTakenError();
    throw e;
  }
  return user;
}

export async function findUserByEmail(email: string): Promise<User | null> {
  const stored = await getStore().get(userPath(email));
  if (!stored) return null;
  return UserSchema.parse(JSON.parse(dec.decode(stored.data)));
}
