import { EMBED_DIM } from "@/server/processing/steps";

/** Deterministic stand-in for the embedding model: a bag of hashed words. Similar words give similar vectors. */
export function embedText(text: string): number[] {
  const v = new Array<number>(EMBED_DIM).fill(0);
  for (const word of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
    let h = 5381;
    for (const ch of word) h = (h * 33 + ch.charCodeAt(0)) >>> 0;
    v[h % EMBED_DIM] += 1;
  }
  return v;
}

export const fakeEmbed = async (texts: string[]) => texts.map(embedText);
