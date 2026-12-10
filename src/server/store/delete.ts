import { evictIndex } from "../retrieval/search";
import { getStore } from "./blob";
import { readCatalog, updateCatalog } from "./catalog";
import { versionPaths } from "./paths";

/** Removes every blob of the given documents, drops their cached indexes, then removes them from the catalog. */
async function removeDocs(owner: string, docs: { id: string; versionIds: string[] }[]): Promise<void> {
  if (docs.length === 0) return;
  const store = getStore();
  const ids = new Set(docs.map((d) => d.id));
  for (const d of docs) {
    for (const v of d.versionIds) {
      evictIndex(owner, v);
      await store.del(versionPaths(owner, v));
    }
  }
  // Last step: if anything above failed, the document stays in the catalog as `deleting`, hidden from every read, and a later call finishes the job.
  await updateCatalog(owner, (draft) => {
    draft.documents = draft.documents.filter((d) => !ids.has(d.id));
    return { result: null };
  });
}

/**
 * Deletes a document with all its versions: file, text, chunks and embeddings.
 * Step 1 marks it `deleting`, which hides it from lists, search, answers and file access at once.
 */
export async function deleteDocument(owner: string, docId: string): Promise<boolean> {
  const { result } = await updateCatalog(owner, (draft) => {
    const doc = draft.documents.find((d) => d.id === docId);
    if (!doc) return { result: null, write: false };
    doc.status = "deleting";
    return { result: { id: doc.id, versionIds: doc.versions.map((v) => v.id) } };
  });
  if (!result) return false;
  await removeDocs(owner, [result]);
  return true;
}

/** Finishes deletions that an earlier request left half done. Cheap when there is nothing to do. */
export async function purgeDeleting(owner: string): Promise<void> {
  const { catalog } = await readCatalog(owner);
  await removeDocs(
    owner,
    catalog.documents.filter((d) => d.status === "deleting").map((d) => ({ id: d.id, versionIds: d.versions.map((v) => v.id) })),
  );
}
