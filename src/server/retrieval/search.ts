import { z } from "zod";
import { EMBED_DIM } from "../ai/config";
import { ChunkSchema } from "../processing/steps";
import type { Chunk } from "../processing/chunk";
import { getStore } from "../store/blob";
import { activeVersion, readCatalog } from "../store/catalog";
import { chunksPath, vectorsPath } from "../store/paths";
import { bm25, countTerms, queryTerms, type TermCounts } from "./bm25";

type Index = { chunks: Chunk[]; vectors: Float32Array; terms: TermCounts[] };

// Versions never change, so a loaded index can be reused. The key includes the owner.
// The cache is only ever reached through the catalog's list of ACTIVE versions, so a deleted document is never served.
const cache = new Map<string, Promise<Index>>();
const CACHE_MAX = 12;

async function load(owner: string, versionId: string): Promise<Index> {
  const store = getStore();
  const [c, v] = await Promise.all([store.get(chunksPath(owner, versionId)), store.get(vectorsPath(owner, versionId))]);
  if (!c || !v) throw new Error("Index files are missing for a ready version.");
  const chunks = z.array(ChunkSchema).parse(JSON.parse(new TextDecoder().decode(c.data)));
  const vectors = new Float32Array(v.data.buffer.slice(v.data.byteOffset, v.data.byteOffset + v.data.byteLength));
  if (vectors.length !== chunks.length * EMBED_DIM) throw new Error("Index files do not match.");
  return { chunks, vectors, terms: chunks.map((x) => countTerms(x.text)) };
}

function loadIndex(owner: string, versionId: string): Promise<Index> {
  const key = `${owner}/${versionId}`;
  let p = cache.get(key);
  if (!p) {
    p = load(owner, versionId);
    p.catch(() => cache.delete(key));
    cache.set(key, p);
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
  }
  return p;
}

/** Called when a version is deleted, so its index leaves memory too. */
export function evictIndex(owner: string, versionId: string): void {
  cache.delete(`${owner}/${versionId}`);
}

export type Passage = {
  ref: string; // "P1", "P2", ... used by the answer prompt and by citation checking
  docId: string;
  docName: string;
  versionId: string;
  version: number;
  chunk: Chunk;
};

export type SearchResult = {
  passages: Passage[];
  /** false = the documents do not give enough evidence. The caller must abstain without asking the model. */
  sufficient: boolean;
  bestCosine: number;
  coverage: number;
};

export type SearchOptions = {
  /** How many passages to return. */
  k?: number;
  /** A chunk this similar to the question counts as evidence by itself. Tune with the evaluation set. */
  minCosine?: number;
  /** Share of the question's key words that the best chunks must contain to count as evidence. */
  minCoverage?: number;
};

const RRF_K = 60;
const POOL = 30;

const ranks = (scores: number[], keep: (s: number) => boolean) =>
  scores
    .map((s, i) => [s, i] as const)
    .filter(([s]) => keep(s))
    .sort((a, b) => b[0] - a[0])
    .slice(0, POOL)
    .map(([, i]) => i);

/**
 * Finds passages for a question in the caller's documents. Only the ACTIVE version of each document is searched.
 * Vector similarity and keyword (BM25) results are merged with reciprocal rank fusion.
 */
export async function search(
  owner: string,
  question: string,
  deps: { embedQuery: (q: string) => Promise<number[]> },
  options: SearchOptions = {},
): Promise<SearchResult> {
  const k = options.k ?? 8;
  const minCosine = options.minCosine ?? (Number(process.env.MIN_SIMILARITY) || 0.55);
  const minCoverage = options.minCoverage ?? 0.6;
  const none: SearchResult = { passages: [], sufficient: false, bestCosine: 0, coverage: 0 };

  const { catalog } = await readCatalog(owner);
  const targets = catalog.documents
    .filter((d) => d.status === "active")
    .flatMap((doc) => {
      const version = activeVersion(doc);
      return version ? [{ doc, version }] : [];
    });
  if (targets.length === 0) return none;

  const indexes = await Promise.all(targets.map((t) => loadIndex(owner, t.version.id)));
  const raw = await deps.embedQuery(question);
  const norm = Math.hypot(...raw) || 1;
  const q = raw.map((x) => x / norm);

  // One flat pool of every chunk in every active version.
  const pool = indexes.flatMap((index, t) => index.chunks.map((_, c) => ({ t, c })));
  const cosine = pool.map(({ t, c }) => {
    const v = indexes[t].vectors;
    let dot = 0;
    for (let i = 0; i < EMBED_DIM; i++) dot += v[c * EMBED_DIM + i] * q[i];
    return dot;
  });
  const terms = queryTerms(question);
  const lexical = bm25(
    pool.map(({ t, c }) => indexes[t].terms[c]),
    terms,
  );

  const fused = new Map<number, number>();
  for (const list of [ranks(cosine, () => true), ranks(lexical, (s) => s > 0)]) {
    list.forEach((i, rank) => fused.set(i, (fused.get(i) ?? 0) + 1 / (RRF_K + rank + 1)));
  }
  const top = [...fused.entries()].sort((a, b) => b[1] - a[1]).slice(0, k).map(([i]) => i);

  const bestCosine = cosine.reduce((m, x) => Math.max(m, x), -1);
  const coverage = terms.length
    ? Math.max(0, ...top.slice(0, 5).map((i) => terms.filter((t) => indexes[pool[i].t].terms[pool[i].c].counts.has(t)).length / terms.length))
    : 0;

  const passages: Passage[] = top.map((i, n) => {
    const { t, c } = pool[i];
    return {
      ref: `P${n + 1}`,
      docId: targets[t].doc.id,
      docName: targets[t].doc.name,
      versionId: targets[t].version.id,
      version: targets[t].version.n,
      chunk: indexes[t].chunks[c],
    };
  });
  return { passages, sufficient: bestCosine >= minCosine || coverage >= minCoverage, bestCosine, coverage };
}
