import type { Page } from "./extract";

/** ~800 tokens at about 4 characters per token. */
const TARGET = 3200;
/** ~100 tokens of overlap, so a sentence at a boundary appears whole in one chunk. */
const OVERLAP = 400;
/** A single line longer than this is split. Normal lines and table rows are never split. */
const HARD = 4000;

export type Chunk = {
  id: number;
  page: number; // first page
  pageEnd: number; // last page
  text: string;
  /** [page, offset in `text` where that page's text starts]. Lets a citation name the exact page of a quote. */
  pageMap: [number, number][];
};

type Entry = { page: number; text: string };

function splitLong(text: string): string[] {
  if (text.length <= HARD) return [text];
  const out: string[] = [];
  let rest = text;
  while (rest.length > HARD) {
    const cut = rest.lastIndexOf(" ", HARD);
    const at = cut > HARD / 2 ? cut : HARD;
    out.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) out.push(rest);
  return out;
}

function toChunk(id: number, entries: Entry[]): Chunk {
  const pageMap: [number, number][] = [];
  let offset = 0;
  for (const e of entries) {
    if (!pageMap.length || pageMap[pageMap.length - 1][0] !== e.page) pageMap.push([e.page, offset]);
    offset += e.text.length + 1;
  }
  return {
    id,
    page: entries[0].page,
    pageEnd: entries[entries.length - 1].page,
    text: entries.map((e) => e.text).join("\n"),
    pageMap,
  };
}

/** The page that contains `offset` characters into the chunk's text. */
export function pageAt(chunk: Chunk, offset: number): number {
  let page = chunk.pageMap[0][0];
  for (const [p, start] of chunk.pageMap) if (start <= offset) page = p;
  return page;
}

/** Splits pages into overlapping chunks at line boundaries. Lines are atomic, so a table row is never cut. */
export function chunkPages(pages: Page[]): Chunk[] {
  const entries: Entry[] = pages.flatMap((p) => p.lines.flatMap(splitLong).map((text) => ({ page: p.page, text })));
  const chunks: Chunk[] = [];
  let current: Entry[] = [];
  let fresh = 0; // entries in `current` that are not overlap from the previous chunk
  let size = 0;

  const flush = () => {
    chunks.push(toChunk(chunks.length, current));
    // Carry the last few lines into the next chunk as overlap.
    const carry: Entry[] = [];
    let carried = 0;
    for (let i = current.length - 1; i >= 0 && carried + current[i].text.length + 1 <= OVERLAP; i--) {
      carry.unshift(current[i]);
      carried += current[i].text.length + 1;
    }
    current = carry;
    size = carried;
    fresh = 0;
  };

  for (const e of entries) {
    // Flush only if the chunk holds new lines. Otherwise it would repeat the overlap alone.
    if (fresh > 0 && size + e.text.length + 1 > TARGET) flush();
    current.push(e);
    fresh++;
    size += e.text.length + 1;
  }
  if (fresh > 0) chunks.push(toChunk(chunks.length, current));
  return chunks;
}
