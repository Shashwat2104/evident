const K1 = 1.2;
const B = 0.75;

const STOPWORDS = new Set(
  ("a an and are as at be by can do does for from has have how i if in into is it its of on or that the their there " +
    "these this to was were what when where which who whom why will with would you your me my we our about any all")
    .split(" "),
);

/** Lower-case words and numbers in any language. */
export const tokenize = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** The words of a question that carry meaning. */
export const queryTerms = (question: string): string[] => [...new Set(tokenize(question).filter((t) => !STOPWORDS.has(t)))];

/** Word counts of one chunk, kept so a search does not tokenize the text again. */
export type TermCounts = { counts: Map<string, number>; length: number };

export function countTerms(text: string): TermCounts {
  const counts = new Map<string, number>();
  const tokens = tokenize(text);
  for (const t of tokens) counts.set(t, (counts.get(t) ?? 0) + 1);
  return { counts, length: tokens.length };
}

/**
 * BM25 scores of `terms` for every chunk, over ONE shared pool of chunks (all active versions together),
 * so scores from different documents can be compared.
 */
export function bm25(chunks: TermCounts[], terms: string[]): number[] {
  const n = chunks.length;
  if (n === 0 || terms.length === 0) return new Array<number>(n).fill(0);
  const avg = chunks.reduce((s, c) => s + c.length, 0) / n || 1;
  const idf = terms.map((t) => {
    const df = chunks.reduce((s, c) => s + (c.counts.has(t) ? 1 : 0), 0);
    return Math.log(1 + (n - df + 0.5) / (df + 0.5));
  });
  return chunks.map((c) => {
    let score = 0;
    terms.forEach((t, i) => {
      const tf = c.counts.get(t);
      if (tf) score += idf[i] * ((tf * (K1 + 1)) / (tf + K1 * (1 - B + (B * c.length) / avg)));
    });
    return score;
  });
}
