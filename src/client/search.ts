import { EMBED_DIM } from "@/server/ai/config";
import type { Passage } from "@/server/answer/verify";
import { bm25, countTerms, queryTerms } from "@/server/retrieval/bm25";
import { activeVersion, getIndex, listDocs } from "./library";

export type SearchResult = {
  passages: Passage[];
  /** false = the documents do not give enough evidence. The caller must abstain without asking the model. */
  sufficient: boolean;
  bestCosine: number;
  coverage: number;
};

export type SearchOptions = {
  k?: number;
  /** A chunk this similar to the question counts as evidence by itself. Tune with the evaluation set. */
  minCosine?: number;
  /** Share of the question's key words that the best chunks must contain to count as evidence. */
  minCoverage?: number;
};

export const DEFAULT_MIN_COSINE = 0.55;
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
 * Finds passages for a question in this browser's documents. Only the ACTIVE version of each document is searched.
 * Vector similarity and keyword (BM25) results are merged with reciprocal rank fusion.
 */
export async function searchLibrary(
  question: string,
  embedQuery: (q: string) => Promise<number[]>,
  options: SearchOptions = {},
): Promise<SearchResult> {
  const k = options.k ?? 8;
  const minCosine = options.minCosine ?? DEFAULT_MIN_COSINE;
  const minCoverage = options.minCoverage ?? 0.6;
  const none: SearchResult = { passages: [], sufficient: false, bestCosine: 0, coverage: 0 };

  const targets = (await listDocs()).flatMap((doc) => {
    const version = activeVersion(doc);
    return version ? [{ doc, version }] : [];
  });
  const loaded = await Promise.all(targets.map((t) => getIndex(t.version.id)));
  const indexes = targets.flatMap((t, i) => {
    const index = loaded[i];
    return index ? [{ ...t, ...index, terms: index.chunks.map((c) => countTerms(c.text)) }] : [];
  });
  if (indexes.length === 0) return none;

  const raw = await embedQuery(question);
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
      docId: indexes[t].doc.id,
      docName: indexes[t].doc.name,
      versionId: indexes[t].version.id,
      version: indexes[t].version.n,
      chunk: indexes[t].chunks[c],
    };
  });
  return { passages, sufficient: bestCosine >= minCosine || coverage >= minCoverage, bestCosine, coverage };
}
