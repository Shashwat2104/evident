import { cookies } from "next/headers";
import { acceptNoticeAction } from "@/app/actions";

export default async function DocumentsPage() {
  const accepted = (await cookies()).has("evident_notice");
  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-6 py-10">
      <h1 className="mb-6 text-2xl font-semibold">Your documents</h1>
      {!accepted ? (
        <section className="flex flex-col gap-4 rounded border border-amber-500 p-5">
          <h2 className="text-lg font-semibold">Before you upload</h2>
          <p>
            Evident sends parts of your documents to Google Gemini to find and write answers. Evident uses
            Gemini&apos;s <strong>free tier</strong>. Under the free-tier terms, Google may use this content to improve
            its products, and people at Google may read it. This does not apply if you are in the European Economic
            Area, Switzerland or the United Kingdom.
          </p>
          <p>
            <strong>Do not upload confidential documents.</strong> Deleting a document removes it from Evident
            immediately. Evident cannot remove copies that Google already holds.
          </p>
          <form action={acceptNoticeAction}>
            <button className="rounded bg-foreground px-4 py-2 text-background">I understand</button>
          </form>
        </section>
      ) : (
        <p>You have no documents yet. Uploads are coming in the next step.</p>
      )}
    </main>
  );
}
