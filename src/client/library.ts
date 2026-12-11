// The user's document library, stored in this browser (IndexedDB). The server never sees it.
// Every read and write of user data goes through this module (constitution 5.3).
import { EMBED_DIM } from "@/server/ai/config";
import { QuotaError } from "@/server/ai/errors";
import { chunkPages, type Chunk } from "@/server/processing/chunk";
import { run, type Tx } from "./db";

export const MAX_BYTES = 50 * 1024 * 1024;
export const MAX_PAGES = 500;

export type VersionStatus = "processing" | "waiting_quota" | "ready" | "failed";
export type Version = {
  id: string;
  n: number;
  sha256: string;
  size: number;
  pages: number | null;
  uploadedAt: string;
  status: VersionStatus;
  progress?: { done: number; total: number };
  error?: string;
  scannedPages?: number[];
};
export type Doc = { id: string; name: string; createdAt: string; versions: Version[] };

/** Newest version that is ready. Searches use only this version. */
export function activeVersion(doc: Doc): Version | null {
  return doc.versions.filter((v) => v.status === "ready").reduce<Version | null>((a, v) => (!a || v.n > a.n ? v : a), null);
}

const cleanName = (s: string) => s.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 200) || "Untitled";
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

export async function listDocs(): Promise<Doc[]> {
  const docs = await run(["docs"], "readonly", (tx) => tx.all<Doc>("docs"));
  return docs.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

async function findDoc(tx: Tx, versionId: string): Promise<Doc | undefined> {
  return (await tx.all<Doc>("docs")).find((d) => d.versions.some((v) => v.id === versionId));
}

export type AddResult =
  | { kind: "created"; docId: string; versionId: string }
  | { kind: "duplicate"; docId: string }
  | { kind: "rejected"; error: string };

/** Checks a PDF and stores it as a new document, or as the next version of `docId`. Does not process it. */
export async function addVersion(input: { name: string; bytes: Uint8Array; docId?: string }): Promise<AddResult> {
  const { bytes } = input;
  const rejected = (error: string): AddResult => ({ kind: "rejected", error });
  if (bytes.byteLength === 0) return rejected("The file is empty.");
  if (bytes.byteLength > MAX_BYTES) return rejected(`The file is larger than ${MAX_BYTES / 1024 / 1024} MB.`);
  // A PDF starts with "%PDF-" (the format allows a little junk before it, within the first 1024 bytes).
  if (!new TextDecoder("latin1").decode(bytes.subarray(0, 1024)).includes("%PDF-")) return rejected("This file is not a PDF.");

  const sha256 = hex(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
  const versionId = crypto.randomUUID();
  return run(["docs", "files"], "readwrite", async (tx): Promise<AddResult> => {
    let doc: Doc | undefined;
    if (input.docId) {
      doc = await tx.get<Doc>("docs", input.docId);
      if (!doc) return rejected("This document no longer exists.");
      // An identical file adds nothing. A failed version does not count, so the user can try again.
      if (doc.versions.some((v) => v.sha256 === sha256 && v.status !== "failed")) return { kind: "duplicate", docId: doc.id };
    } else {
      doc = { id: crypto.randomUUID(), name: cleanName(input.name), createdAt: new Date().toISOString(), versions: [] };
    }
    doc.versions.push({
      id: versionId,
      n: doc.versions.reduce((m, v) => Math.max(m, v.n), 0) + 1,
      sha256,
      size: bytes.byteLength,
      pages: null,
      uploadedAt: new Date().toISOString(),
      status: "processing",
    });
    await tx.put("docs", doc.id, doc);
    await tx.put("files", versionId, bytes.slice().buffer);
    return { kind: "created", docId: doc.id, versionId };
  });
}

async function updateVersion(versionId: string, fn: (v: Version) => void): Promise<boolean> {
  return run(["docs"], "readwrite", async (tx) => {
    const doc = await findDoc(tx, versionId);
    if (!doc) return false;
    fn(doc.versions.find((v) => v.id === versionId)!);
    await tx.put("docs", doc.id, doc);
    return true;
  });
}

export type ProcessDeps = {
  /** Turns texts into embedding vectors, one per text. Throws QuotaError when the AI quota is used up. */
  embed: (texts: string[]) => Promise<number[][]>;
  batchSize?: number;
  quotaWaitMs?: number;
  sleep?: (ms: number) => Promise<void>;
  /** Called after every saved step, so the screen can refresh. */
  onChange?: () => void;
};
export type ProcessResult = "ready" | "failed" | "gone" | "busy";

type VectorRecord = { done: number; data: Float32Array };

const inFlight = new Set<string>();

function normalise(v: number[]): number[] {
  const n = Math.hypot(...v) || 1;
  return v.map((x) => x / n);
}

/**
 * Extracts, chunks and embeds one version. Safe to call again after a reload: it continues from the last saved batch.
 * A version becomes `ready` only when its chunks and ALL its vectors are saved.
 */
export async function processVersion(versionId: string, deps: ProcessDeps): Promise<ProcessResult> {
  if (inFlight.has(versionId)) return "busy"; // shortcut: guards one tab only; two tabs may embed the same batches twice
  inFlight.add(versionId);
  try {
    return await process(versionId, deps);
  } finally {
    inFlight.delete(versionId);
  }
}

async function process(versionId: string, deps: ProcessDeps): Promise<ProcessResult> {
  const { batchSize = 16, quotaWaitMs = 60_000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), onChange } = deps;
  const found = await run(["docs"], "readonly", async (tx) => (await findDoc(tx, versionId))?.versions.find((v) => v.id === versionId));
  if (!found) return "gone";
  if (found.status === "ready" || found.status === "failed") return found.status;

  const fail = async (error: string): Promise<ProcessResult> => {
    const alive = await updateVersion(versionId, (v) => {
      v.status = "failed";
      v.error = error;
      delete v.progress;
    });
    onChange?.();
    return alive ? "failed" : "gone";
  };

  // 1. Extract and chunk (once).
  let chunks = await run(["chunks"], "readonly", (tx) => tx.get<Chunk[]>("chunks", versionId));
  if (!chunks) {
    const bytes = await run(["files"], "readonly", (tx) => tx.get<ArrayBuffer>("files", versionId));
    if (!bytes) return "gone";
    const { extractPages, ExtractError } = await import("@/server/processing/extract"); // loads the PDF reader only when needed
    let pages;
    try {
      pages = await extractPages(new Uint8Array(bytes), MAX_PAGES);
    } catch (e) {
      return fail(e instanceof ExtractError ? e.message : "This file could not be read as a PDF.");
    }
    const made = chunkPages(pages);
    if (made.length === 0) return fail("No text could be found in this PDF.");
    const saved = await run(["docs", "chunks"], "readwrite", async (tx) => {
      const doc = await findDoc(tx, versionId);
      if (!doc) return false;
      const v = doc.versions.find((x) => x.id === versionId)!;
      v.pages = pages.length;
      v.scannedPages = pages.filter((p) => p.scanned).map((p) => p.page);
      v.progress = { done: 0, total: made.length };
      await tx.put("docs", doc.id, doc);
      await tx.put("chunks", versionId, made);
      return true;
    });
    if (!saved) return "gone";
    chunks = made;
    onChange?.();
  }

  // 2. Embed in batches, saving after each batch.
  const total = chunks.length;
  const record: VectorRecord = (await run(["vectors"], "readonly", (tx) => tx.get<VectorRecord>("vectors", versionId))) ?? {
    done: 0,
    data: new Float32Array(total * EMBED_DIM),
  };
  while (record.done < total) {
    const slice = chunks.slice(record.done, record.done + batchSize);
    let vectors: number[][];
    try {
      vectors = await deps.embed(slice.map((c) => c.text));
    } catch (e) {
      if (!(e instanceof QuotaError)) throw e;
      await updateVersion(versionId, (v) => void (v.status = "waiting_quota"));
      onChange?.();
      await sleep(quotaWaitMs);
      continue;
    }
    if (vectors.length !== slice.length || vectors.some((v) => v.length !== EMBED_DIM)) {
      throw new Error("The embedding service returned vectors of an unexpected shape.");
    }
    vectors.forEach((v, i) => record.data.set(normalise(v), (record.done + i) * EMBED_DIM));
    record.done += slice.length;
    const alive = await run(["docs", "vectors", "chunks", "files"], "readwrite", async (tx) => {
      const doc = await findDoc(tx, versionId);
      if (!doc) {
        // Deleted while processing: leave nothing behind.
        for (const s of ["vectors", "chunks", "files"] as const) await tx.del(s, versionId);
        return false;
      }
      const v = doc.versions.find((x) => x.id === versionId)!;
      v.status = "processing";
      v.progress = { done: record.done, total };
      await tx.put("docs", doc.id, doc);
      await tx.put("vectors", versionId, record);
      return true;
    });
    if (!alive) return "gone";
    onChange?.();
  }

  // 3. Everything is saved: now the version may be searched.
  const ok = await updateVersion(versionId, (v) => {
    v.status = "ready";
    delete v.progress;
    delete v.error;
  });
  onChange?.();
  return ok ? "ready" : "gone";
}

/** Versions that stopped before they were ready (closed tab, network error). The screen continues them. */
export async function unfinishedVersions(): Promise<string[]> {
  return (await listDocs()).flatMap((d) => d.versions.filter((v) => v.status === "processing" || v.status === "waiting_quota").map((v) => v.id));
}

/** Deletes a document with all versions: file, chunks and embeddings. One transaction, so it is all or nothing. */
export async function deleteDocument(docId: string): Promise<boolean> {
  return run(["docs", "files", "chunks", "vectors"], "readwrite", async (tx) => {
    const doc = await tx.get<Doc>("docs", docId);
    if (!doc) return false;
    for (const v of doc.versions) for (const s of ["files", "chunks", "vectors"] as const) await tx.del(s, v.id);
    await tx.del("docs", docId);
    return true;
  });
}

/** Deletes everything this browser holds for Evident. */
export async function deleteAll(): Promise<void> {
  await run(["docs", "files", "chunks", "vectors"], "readwrite", async (tx) => {
    for (const s of ["docs", "files", "chunks", "vectors"] as const) await tx.clear(s);
  });
}

export async function getFileBytes(versionId: string): Promise<ArrayBuffer | null> {
  return (await run(["files"], "readonly", (tx) => tx.get<ArrayBuffer>("files", versionId))) ?? null;
}

export async function getIndex(versionId: string): Promise<{ chunks: Chunk[]; vectors: Float32Array } | null> {
  return run(["chunks", "vectors"], "readonly", async (tx) => {
    const [chunks, rec] = await Promise.all([tx.get<Chunk[]>("chunks", versionId), tx.get<VectorRecord>("vectors", versionId)]);
    return chunks && rec && rec.done === chunks.length ? { chunks, vectors: rec.data } : null;
  });
}

/** Every key in every store. For the deletion test: nothing may remain after a delete. */
export async function inventory(): Promise<Record<string, string[]>> {
  return run(["docs", "files", "chunks", "vectors"], "readonly", async (tx) => ({
    docs: await tx.keys("docs"),
    files: await tx.keys("files"),
    chunks: await tx.keys("chunks"),
    vectors: await tx.keys("vectors"),
  }));
}
