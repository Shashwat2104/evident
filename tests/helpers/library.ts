import "fake-indexeddb/auto";
import { addVersion, deleteAll, processVersion } from "@/client/library";
import { fakeEmbed } from "./fake-embedder";
import { makePdf, type Placed } from "./make-pdf";

export { deleteAll };

/** Adds a generated PDF. `pages` is one entry per page. */
export async function add(pages: Placed[][], docId?: string, name = "doc.pdf") {
  const r = await addVersion({ name, bytes: makePdf(pages), docId });
  if (r.kind !== "created") throw new Error(`addVersion gave ${r.kind}`);
  return r;
}

/** Adds a PDF and processes it with the fake embedder until it is ready. */
export async function addReady(pages: Placed[][], docId?: string, name = "doc.pdf") {
  const r = await add(pages, docId, name);
  const result = await processVersion(r.versionId, { embed: fakeEmbed });
  if (result !== "ready") throw new Error(`processing ended as ${result}`);
  return r;
}
