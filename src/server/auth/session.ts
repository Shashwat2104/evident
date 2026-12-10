import { auth } from "@/auth";

/** The signed-in user's ownerKey, or null. The ONLY source of ownerKey: never read it from request input. */
export async function getOwnerKey(): Promise<string | null> {
  const session = await auth();
  return session?.user?.id ?? null;
}

/** For API routes: `const owner = await requireOwner(); if (owner instanceof Response) return owner;` */
export async function requireOwner(): Promise<string | Response> {
  const owner = await getOwnerKey();
  return owner ?? Response.json({ error: "Not signed in" }, { status: 401 });
}
