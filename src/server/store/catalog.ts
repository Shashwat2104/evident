import { z } from "zod";
import { AlreadyExistsError, PreconditionFailedError, getStore } from "./blob";
import { catalogPath } from "./paths";

const Status = z.enum(["uploaded", "processing", "waiting_quota", "ready", "failed"]);
export type VersionStatus = z.infer<typeof Status>;

const VersionSchema = z.object({
  id: z.uuid(),
  n: z.number().int().positive(),
  sha256: z.string(),
  size: z.number().int().nonnegative(),
  pages: z.number().int().nullable(),
  uploadedAt: z.string(),
  status: Status,
  progress: z.object({ done: z.number(), total: z.number() }).optional(),
  error: z.string().optional(),
  scannedPages: z.array(z.number().int()).optional(),
});
const DocSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  createdAt: z.string(),
  status: z.enum(["active", "deleting"]),
  versions: z.array(VersionSchema),
});
const CatalogSchema = z.object({ schemaVersion: z.literal(1), documents: z.array(DocSchema) });

export type Version = z.infer<typeof VersionSchema>;
export type Doc = z.infer<typeof DocSchema>;
export type Catalog = z.infer<typeof CatalogSchema>;

const enc = new TextEncoder();
const dec = new TextDecoder();
const emptyCatalog = (): Catalog => ({ schemaVersion: 1, documents: [] });

export async function readCatalog(owner: string): Promise<{ catalog: Catalog; etag: string | null }> {
  const stored = await getStore().get(catalogPath(owner));
  if (!stored) return { catalog: emptyCatalog(), etag: null };
  return { catalog: CatalogSchema.parse(JSON.parse(dec.decode(stored.data))), etag: stored.etag };
}

/**
 * The only way to change a catalog. Reads, applies `fn` to a copy, and writes back with an ETag check.
 * If another request wrote first, it re-reads and applies `fn` again, so no update is lost.
 * `fn` must be synchronous and free of side effects. Return `write: false` to skip the write.
 */
export async function updateCatalog<T>(
  owner: string,
  fn: (draft: Catalog) => { result: T; write?: boolean },
): Promise<{ catalog: Catalog; result: T }> {
  const store = getStore();
  const path = catalogPath(owner);
  for (let attempt = 0; attempt < 8; attempt++) {
    const { catalog, etag } = await readCatalog(owner);
    const draft = structuredClone(catalog);
    const { result, write = true } = fn(draft);
    if (!write) return { catalog, result };
    const bytes = enc.encode(JSON.stringify(draft));
    try {
      if (etag === null) await store.create(path, bytes, "application/json");
      else await store.replace(path, bytes, "application/json", etag);
      return { catalog: draft, result };
    } catch (e) {
      if (!(e instanceof AlreadyExistsError || e instanceof PreconditionFailedError)) throw e;
      await new Promise((r) => setTimeout(r, Math.random() * 25 * (attempt + 1)));
    }
  }
  throw new Error("Catalog is busy, try again");
}

/** Newest version that is ready. Searches use only this version. */
export function activeVersion(doc: Doc): Version | null {
  return doc.versions.filter((v) => v.status === "ready").reduce<Version | null>((a, v) => (!a || v.n > a.n ? v : a), null);
}

export const cleanName = (s: string) =>
  s.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 200) || "Untitled";

export type RegisterResult =
  | { kind: "created"; docId: string; version: Version }
  | { kind: "duplicate"; docId: string; version: Version }
  | { kind: "not_found" }
  | { kind: "version_exists" };

/** Add an uploaded file to a new document, or as the next version of `docId`. Skips an identical file. */
export function registerVersion(
  owner: string,
  input: { versionId: string; docId?: string; name: string; sha256: string; size: number },
): Promise<RegisterResult> {
  return updateCatalog<RegisterResult>(owner, (draft) => {
    if (draft.documents.some((d) => d.versions.some((v) => v.id === input.versionId))) {
      return { result: { kind: "version_exists" }, write: false };
    }
    const now = new Date().toISOString();
    let doc: Doc | undefined;
    if (input.docId) {
      doc = draft.documents.find((d) => d.id === input.docId && d.status === "active");
      if (!doc) return { result: { kind: "not_found" }, write: false };
      const same = doc.versions.find((v) => v.sha256 === input.sha256);
      if (same) return { result: { kind: "duplicate", docId: doc.id, version: same }, write: false };
    } else {
      doc = { id: crypto.randomUUID(), name: cleanName(input.name), createdAt: now, status: "active", versions: [] };
      draft.documents.push(doc);
    }
    const version: Version = {
      id: input.versionId,
      n: doc.versions.reduce((m, v) => Math.max(m, v.n), 0) + 1,
      sha256: input.sha256,
      size: input.size,
      pages: null,
      uploadedAt: now,
      status: "uploaded",
    };
    doc.versions.push(version);
    return { result: { kind: "created", docId: doc.id, version } };
  }).then((r) => r.result);
}

/** What the API returns to the browser. No hashes, no storage paths. */
export function toPublic(doc: Doc) {
  const active = activeVersion(doc);
  return {
    id: doc.id,
    name: doc.name,
    createdAt: doc.createdAt,
    activeVersionId: active?.id ?? null,
    versions: doc.versions.map((v) => ({
      id: v.id,
      n: v.n,
      size: v.size,
      pages: v.pages,
      uploadedAt: v.uploadedAt,
      status: v.status,
      progress: v.progress,
      error: v.error,
      scannedPages: v.scannedPages,
    })),
  };
}
