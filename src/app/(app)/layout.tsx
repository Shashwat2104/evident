import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { logoutAction } from "@/app/actions";

// Every page in this group needs a session. API routes check the session themselves (requireOwner).
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  return (
    <>
      <header className="flex items-center justify-between border-b border-foreground/20 px-6 py-3">
        <span className="font-semibold">Evident</span>
        <form action={logoutAction} className="flex items-center gap-3">
          <span className="text-sm">{session.user.email}</span>
          <button className="rounded border border-foreground/30 px-3 py-1 text-sm">Sign out</button>
        </form>
      </header>
      {children}
    </>
  );
}
