import { runStep } from "@/server/processing/steps";
import type { MemoryBlobStore } from "@/server/store/blob-memory";
import { registerVersion } from "@/server/store/catalog";
import { filePath } from "@/server/store/paths";
import { fakeEmbed } from "./fake-embedder";
import { lines, makePdf, type Placed } from "./make-pdf";

/** Uploads a PDF for `owner` and registers it (a new document, or a new version of `docId`). Does not process it. */
export async function addUploaded(store: MemoryBlobStore, owner: string, pages: Placed[][], docId?: string, name = "doc.pdf") {
  const pdf = makePdf(pages);
  const versionId = crypto.randomUUID();
  await store.create(filePath(owner, versionId), pdf, "application/pdf");
  const r = await registerVersion(owner, { versionId, docId, name, sha256: crypto.randomUUID(), size: pdf.length });
  if (r.kind !== "created") throw new Error("registerVersion failed");
  return { versionId, docId: r.docId };
}

/** Same as addUploaded, then runs processing to the end with the fake embedder. */
export async function addProcessed(store: MemoryBlobStore, owner: string, pages: Placed[][], docId?: string, name = "doc.pdf") {
  const added = await addUploaded(store, owner, pages, docId, name);
  for (let i = 0; i < 20; i++) {
    const r = await runStep(owner, added.versionId, { embed: fakeEmbed, batchSize: 64 });
    if (r.done) {
      if (r.status !== "ready") throw new Error(`processing ended as ${r.status}: ${r.error}`);
      return added;
    }
  }
  throw new Error("processing did not finish");
}

/** One page per entry; each entry is the lines of that page. */
export const textPages = (...pages: string[][]) => pages.map((p) => lines(p));
