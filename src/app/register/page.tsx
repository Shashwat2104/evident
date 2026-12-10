import Link from "next/link";
import { registerAction } from "@/app/actions";

const MESSAGES: Record<string, string> = {
  invalid: "Enter a valid email and a password of 10 to 128 characters.",
  taken: "This email is already registered.",
  rate_limited: "Too many sign-ups right now. Try again later.",
};

export default async function RegisterPage({ searchParams }: PageProps<"/register">) {
  const { error } = await searchParams;
  const message = typeof error === "string" ? MESSAGES[error] : undefined;
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-4 px-6 py-16">
      <h1 className="text-2xl font-semibold">Create account</h1>
      {message && (
        <p role="alert" className="text-red-600">
          {message}
        </p>
      )}
      <form action={registerAction} className="flex flex-col gap-3">
        <label className="flex flex-col gap-1">
          Email
          <input name="email" type="email" required autoComplete="email" className="rounded border px-3 py-2" />
        </label>
        <label className="flex flex-col gap-1">
          Password (10 to 128 characters)
          <input
            name="password"
            type="password"
            required
            minLength={10}
            maxLength={128}
            autoComplete="new-password"
            className="rounded border px-3 py-2"
          />
        </label>
        <button className="rounded bg-foreground px-4 py-2 text-background">Create account</button>
      </form>
      <p className="text-sm">There is no password reset in this version. Keep your password safe.</p>
      <p>
        Already registered? <Link href="/login" className="underline">Sign in</Link>
      </p>
    </main>
  );
}
