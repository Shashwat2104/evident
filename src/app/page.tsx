import Link from "next/link";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center gap-6 px-6 py-16">
      <h1 className="text-4xl font-semibold tracking-tight">Evident</h1>
      <p className="text-lg">
        Upload your PDFs and ask questions in plain language. Every answer cites the document, version and page it
        came from. If your documents do not contain the answer, Evident says so.
      </p>
      <div className="flex gap-3">
        <Link href="/register" className="rounded bg-foreground px-4 py-2 text-background">
          Create account
        </Link>
        <Link href="/login" className="rounded border border-foreground/30 px-4 py-2">
          Sign in
        </Link>
      </div>
    </main>
  );
}
