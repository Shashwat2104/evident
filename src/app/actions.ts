"use server";

import { AuthError } from "next-auth";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { signIn, signOut } from "@/auth";
import { registerUser } from "@/server/auth/credentials";

const field = (f: FormData, name: string) => String(f.get(name) ?? "");

async function signInAndGo(email: string, password: string, failTo: string) {
  try {
    await signIn("credentials", { email, password, redirectTo: "/documents" });
  } catch (e) {
    if (e instanceof AuthError) redirect(failTo);
    throw e; // signIn redirects by throwing; that must pass through
  }
}

export async function loginAction(formData: FormData) {
  await signInAndGo(field(formData, "email"), field(formData, "password"), "/login?error=1");
}

export async function registerAction(formData: FormData) {
  const email = field(formData, "email");
  const password = field(formData, "password");
  const result = await registerUser({ email, password });
  if (!result.ok) redirect(`/register?error=${result.error}`);
  await signInAndGo(email, password, "/login?error=1");
}

export async function logoutAction() {
  await signOut({ redirectTo: "/" });
}

export async function acceptNoticeAction() {
  (await cookies()).set("evident_notice", "1", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 60 * 60 * 24 * 365,
    path: "/",
  });
  redirect("/documents");
}
