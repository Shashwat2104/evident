import { z } from "zod";
import { QuotaError } from "../ai/errors";
import { limits } from "../limits";
import { AlreadyExistsError, PreconditionFailedError, getStore } from "../store/blob";
import { readCatalog, updateCatalog, type Catalog, type Doc, type Version, type VersionStatus } from "../store/catalog";
import { chunksPath, filePath, vectorsPath, versionPaths, workPath } from "../store/paths";
import { chunkPages, type Chunk } from "./chunk";
import { ExtractError, extractPages } from "./extract";

/** Size of every embedding vector. Must match the embedding model's output (see ai/gemini.ts). */
export const EMBED_DIM = 768;

export type Deps = {
  embed: (texts: string[]) => Promise<number[][]>;
  now?: () => number;
  /** Time one step may use before it saves its work and returns (the host allows 300 s). */
  budgetMs?: number;
  batchSize?: number;
};
export type StepResult = {
  status: VersionStatus;
  progress?: { done: number; total: number };
  error?: string;
  /** true when the version is ready or failed. The caller stops calling. */
  done: boolean;
};

/** The version does not exist for this user, or its document is being deleted. */
export class NotFoundError extends Error {}

const ChunkSchema = z.object({
  id: z.number().int(),
  page: z.number().int(),
  pageEnd: z.number().int(),
  text: z.string(),
  pageMap: z.array(z.tuple([z.number().int(), z.number().int()])),
});
// Checkpoint. One object, so one ETag guards chunks and vectors together.
const WorkSchema = z.object({
  schemaVersion: z.literal(1),
  pages: z.number().int(),
  scanned: z.array(z.number().int()),
  chunks: z.array(ChunkSchema),
  embedded: z.number().int().nonnegative(),
  vectors: z.string(), // base64 of little-endian float32, `embedded` * EMBED_DIM values
});
type Work = z.infer<typeof WorkSchema>;

const enc = new TextEncoder();
const dec = new TextDecoder();
const JSON_TYPE = "application/json";
/** Do not start an embedding call with less time than this left in the step. */
const MIN_BATCH_MS = 40_000;

const find = (catalog: Catalog, versionId: string): { doc: Doc; version: Version } | null => {
  for (const doc of catalog.documents) {
    if (doc.status !== "active") continue;
    const version = doc.versions.find((v) => v.id === versionId);
    if (version) return { doc, version };
  }
  return null;
};

const summarize = (v: Version): StepResult => ({
  status: v.status,
  progress: v.progress,
  error: v.error,
  done: v.status === "ready" || v.status === "failed",
});

/** Change one version in the catalog. Returns null if the version or its document is gone. */
async function mutate(owner: string, versionId: string, fn: (v: Version) => void): Promise<Version | null> {
  const { result } = await updateCatalog<Version | null>(owner, (draft) => {
    const f = find(draft, versionId);
    if (!f) return { result: null, write: false };
    fn(f.version);
    return { result: { ...f.version } };
  });
  return result;
}

/** The version vanished (deleted) while we were working: remove everything we may have written. */
async function abandon(owner: string, versionId: string): Promise<never> {
  await getStore().del(versionPaths(owner, versionId));
  throw new NotFoundError();
}

async function fail(owner: string, versionId: string, message: string): Promise<StepResult> {
  const v = await mutate(owner, versionId, (x) => {
    x.status = "failed";
    x.error = message;
    delete x.progress;
  });
  if (!v) return abandon(owner, versionId);
  await getStore().del([workPath(owner, versionId)]);
  return summarize(v);
}

function normalize(vec: number[]): number[] {
  const norm = Math.hypot(...vec) || 1;
  return vec.map((x) => x / norm);
}

const toBase64 = (f: Float32Array) => Buffer.from(f.buffer, f.byteOffset, f.byteLength).toString("base64");
function fromBase64(s: string, into: Float32Array): void {
  const buf = Buffer.from(s, "base64");
  into.set(new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)));
}

async function readWork(owner: string, versionId: string): Promise<{ work: Work; etag: string } | null> {
  const stored = await getStore().get(workPath(owner, versionId));
  if (!stored) return null;
  return { work: WorkSchema.parse(JSON.parse(dec.decode(stored.data))), etag: stored.etag };
}

/**
 * Runs one bounded step of processing a version. The browser calls this again and again until `done`.
 * Every step is safe to repeat. A version becomes `ready` only after its chunks and vectors are fully
 * written, and only if its document still exists. If the document was deleted meanwhile, everything
 * this step wrote is removed.
 */
export async function runStep(owner: string, versionId: string, deps: Deps): Promise<StepResult> {
  const now = deps.now ?? Date.now;
  const deadline = now() + (deps.budgetMs ?? 200_000);
  const batchSize = deps.batchSize ?? 64;
  const store = getStore();

  const found = find((await readCatalog(owner)).catalog, versionId);
  if (!found) throw new NotFoundError();
  if (found.version.status === "ready" || found.version.status === "failed") return summarize(found.version);

  // Stage 1: read the PDF and cut it into chunks (first step only).
  let loaded = await readWork(owner, versionId);
  if (!loaded) {
    const file = await store.get(filePath(owner, versionId));
    if (!file) return fail(owner, versionId, "The uploaded file is missing.");
    let chunks: Chunk[];
    let pageCount: number;
    let scanned: number[];
    try {
      const pages = await extractPages(file.data, limits().maxPages);
      pageCount = pages.length;
      scanned = pages.filter((p) => p.scanned).map((p) => p.page);
      chunks = chunkPages(pages);
    } catch (e) {
      if (e instanceof ExtractError) return fail(owner, versionId, e.message);
      throw e;
    }
    if (chunks.length === 0) return fail(owner, versionId, "No searchable text was found in this PDF.");

    const first: Work = { schemaVersion: 1, pages: pageCount, scanned, chunks, embedded: 0, vectors: "" };
    let etag: string;
    try {
      etag = await store.create(workPath(owner, versionId), enc.encode(JSON.stringify(first)), JSON_TYPE);
    } catch (e) {
      // Another step created the checkpoint first. Let the caller come back and continue from it.
      if (e instanceof AlreadyExistsError) return summarize(found.version);
      throw e;
    }
    const v = await mutate(owner, versionId, (x) => {
      x.status = "processing";
      x.pages = pageCount;
      x.scannedPages = scanned;
      x.progress = { done: 0, total: chunks.length };
    });
    if (!v) return abandon(owner, versionId);
    loaded = { work: first, etag };
  }

  // Stage 2: embed as many chunks as the time budget allows.
  const { work, etag } = loaded;
  const total = work.chunks.length;
  const vectors = new Float32Array(total * EMBED_DIM);
  fromBase64(work.vectors, vectors);
  const startedAt = work.embedded;
  let quota = false;
  let failure: unknown;

  while (work.embedded < total && deadline - now() > MIN_BATCH_MS) {
    const batch = work.chunks.slice(work.embedded, work.embedded + batchSize);
    try {
      const result = await deps.embed(batch.map((c) => c.text));
      if (result.length !== batch.length || result.some((r) => r.length !== EMBED_DIM)) {
        throw new Error("The embedding model returned vectors of an unexpected shape.");
      }
      result.forEach((r, i) => vectors.set(normalize(r), (work.embedded + i) * EMBED_DIM));
      work.embedded += batch.length;
    } catch (e) {
      if (e instanceof QuotaError) quota = true;
      else failure = e;
      break;
    }
  }

  // Save what was done, even if a batch failed, so the next step resumes instead of starting over.
  if (work.embedded > startedAt) {
    work.vectors = toBase64(vectors.subarray(0, work.embedded * EMBED_DIM));
    try {
      await store.replace(workPath(owner, versionId), enc.encode(JSON.stringify(work)), JSON_TYPE, etag);
    } catch (e) {
      // Another step saved first. Drop this one; the caller will continue from the saved checkpoint.
      if (e instanceof PreconditionFailedError) {
        const current = await currentVersion(owner, versionId);
        return current ? summarize(current) : abandon(owner, versionId); // gone = deleted meanwhile
      }
      throw e;
    }
  }
  if (failure) throw failure;

  if (work.embedded < total) {
    const v = await mutate(owner, versionId, (x) => {
      x.status = quota ? "waiting_quota" : "processing";
      x.pages = work.pages; // also set here, in case an earlier step stopped before recording them
      x.scannedPages = work.scanned;
      x.progress = { done: work.embedded, total };
    });
    if (!v) return abandon(owner, versionId);
    return summarize(v);
  }

  // Stage 3: publish. The index is written first. Only then does the version become ready.
  await store.replace(chunksPath(owner, versionId), enc.encode(JSON.stringify(work.chunks)), JSON_TYPE);
  await store.replace(
    vectorsPath(owner, versionId),
    new Uint8Array(vectors.buffer, vectors.byteOffset, vectors.byteLength),
    "application/octet-stream",
  );
  const v = await mutate(owner, versionId, (x) => {
    x.status = "ready";
    x.pages = work.pages;
    x.scannedPages = work.scanned;
    delete x.progress;
    delete x.error;
  });
  if (!v) return abandon(owner, versionId);
  await store.del([workPath(owner, versionId)]);
  return summarize(v);
}

async function currentVersion(owner: string, versionId: string): Promise<Version | null> {
  return find((await readCatalog(owner)).catalog, versionId)?.version ?? null;
}
