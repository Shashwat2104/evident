import { cookies } from "next/headers";
import Link from "next/link";
import { acceptNoticeAction } from "@/app/actions";
import { getOwnerKey } from "@/server/auth/session";
import { limits } from "@/server/limits";
import { readCatalog, toPublic } from "@/server/store/catalog";
import { purgeDeleting } from "@/server/store/delete";
import { DeleteButton } from "./delete-button";
import { ProcessingDriver } from "./processing-driver";
import { UploadForm } from "./upload-form";

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

type PublicVersion = ReturnType<typeof toPublic>["versions"][number];
function statusText(v: PublicVersion) {
  switch (v.status) {
    case "uploaded":
      return "Uploaded, waiting to be processed";
    case "processing":
      return v.progress ? `Processing (${v.progress.done}/${v.progress.total})` : "Processing";
    case "waiting_quota":
      return "Waiting for AI quota";
    case "ready":
      return "Ready";
    case "failed":
      return `Failed: ${v.error ?? "unknown error"}`;
  }
}

export default async function DocumentsPage() {
  const owner = await getOwnerKey();
  if (!owner) return null; // the layout already redirects signed-out users
  const accepted = (await cookies()).has("evident_notice");

  if (!accepted) {
    return (
      <main className="mx-auto w-full max-w-3xl flex-1 px-6 py-10">
        <h1 className="mb-6 text-2xl font-semibold">Your documents</h1>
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
      </main>
    );
  }

  const maxMb = limits().maxBytes / 1024 / 1024;
  await purgeDeleting(owner); // finish any delete that stopped half way
  const { catalog } = await readCatalog(owner);
  const docs = catalog.documents.filter((d) => d.status === "active").map(toPublic);
  const unfinished = docs.flatMap((d) => d.versions).filter((v) => ["uploaded", "processing", "waiting_quota"].includes(v.status));

  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-6 py-10">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Your documents</h1>
        <div className="flex items-center gap-4">
          <Link href="/ask" className="underline">
            Ask a question
          </Link>
          <UploadForm ownerKey={owner} maxMb={maxMb} label="Upload a PDF" />
        </div>
      </div>
      <ProcessingDriver versionIds={unfinished.map((v) => v.id)} />
      {docs.length === 0 ? (
        <p>You have no documents yet. Upload a PDF (up to {maxMb} MB and {limits().maxPages} pages).</p>
      ) : (
        <ul className="flex flex-col gap-4">
          {docs.map((d) => (
            <li key={d.id} className="rounded border border-foreground/20 p-4">
              <div className="flex items-start justify-between gap-4">
                <h2 className="font-semibold break-all">{d.name}</h2>
                <div className="flex items-start gap-2">
                  <UploadForm ownerKey={owner} docId={d.id} maxMb={maxMb} label="Upload new version" />
                  <DeleteButton docId={d.id} name={d.name} />
                </div>
              </div>
              <ul className="mt-3 flex flex-col gap-1 text-sm">
                {[...d.versions].reverse().map((v) => (
                  <li key={v.id}>
                    Version {v.n}
                    {v.id === d.activeVersionId ? " (active)" : ""} · {mb(v.size)}
                    {v.pages ? ` · ${v.pages} pages` : ""} · {statusText(v)}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
