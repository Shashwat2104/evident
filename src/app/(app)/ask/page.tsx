import Link from "next/link";
import { AskForm } from "./ask-form";

export default function AskPage() {
  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-6 py-10">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Ask your documents</h1>
        <Link href="/documents" className="underline">
          Your documents
        </Link>
      </div>
      <AskForm />
    </main>
  );
}
