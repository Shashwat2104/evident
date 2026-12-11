import { z } from "zod";
import { pageAt, type Chunk } from "../processing/chunk";

/** One retrieved passage. `ref` ("P1", "P2", ...) is the id the model cites. */
export type Passage = {
  ref: string;
  docId: string;
  docName: string;
  versionId: string;
  version: number;
  chunk: Chunk;
};

export type VerifiedCitation = {
  docId: string;
  docName: string;
  versionId: string;
  version: number;
  page: number;
  quote: string;
};
export type VerifiedClaim = { text: string; citations: VerifiedCitation[] };

const Raw = z.object({
  claims: z.array(z.object({ text: z.string(), citations: z.array(z.object({ passage: z.string(), quote: z.string() })) })),
});

const MIN_QUOTE = 8;

/** Lowercase, one space for any run of whitespace, plain quotes. `map[i]` = index in the original text of char i. */
function normalise(text: string): { s: string; map: number[] } {
  const chars: string[] = [];
  const map: number[] = [];
  let space = true; // also trims the start
  for (let i = 0; i < text.length; i++) {
    const ch = text[i].replace(/[‘’]/, "'").replace(/[“”]/, '"').toLowerCase();
    if (/\s/.test(ch)) {
      if (!space) {
        chars.push(" ");
        map.push(i);
      }
      space = true;
    } else {
      chars.push(ch);
      map.push(i);
      space = false;
    }
  }
  while (chars[chars.length - 1] === " ") {
    chars.pop();
    map.pop();
  }
  return { s: chars.join(""), map };
}

/**
 * The code check that makes citations trustworthy. A citation survives only if its passage was one of the
 * retrieved passages AND its quote really appears in that passage's text. Claims without a surviving
 * citation are dropped. An empty result means: abstain.
 */
export function verifyAnswer(raw: string, passages: Passage[]): VerifiedClaim[] {
  let parsed;
  try {
    parsed = Raw.safeParse(JSON.parse(raw));
  } catch {
    return [];
  }
  if (!parsed.success) return [];

  const byRef = new Map(passages.map((p) => [p.ref, p]));
  const claims: VerifiedClaim[] = [];
  for (const claim of parsed.data.claims) {
    const citations: VerifiedCitation[] = [];
    for (const c of claim.citations) {
      const p = byRef.get(c.passage.trim());
      if (!p) continue;
      const quote = normalise(c.quote).s;
      if (quote.length < MIN_QUOTE) continue;
      const hay = normalise(p.chunk.text);
      const at = hay.s.indexOf(quote);
      if (at < 0) continue;
      const start = hay.map[at];
      const end = hay.map[at + quote.length - 1] + 1;
      citations.push({
        docId: p.docId,
        docName: p.docName,
        versionId: p.versionId,
        version: p.version,
        page: pageAt(p.chunk, start),
        quote: p.chunk.text.slice(start, end),
      });
    }
    if (claim.text.trim() && citations.length) claims.push({ text: claim.text.trim(), citations });
  }
  return claims;
}
