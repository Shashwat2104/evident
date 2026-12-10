import { describe, expect, it } from "vitest";
import { chunkPages, pageAt } from "@/server/processing/chunk";
import type { Page } from "@/server/processing/extract";

const page = (n: number, lines: string[]): Page => ({ page: n, lines, scanned: lines.length === 0 });
const sentence = (i: number) => `Clause ${i}: the tenant shall pay the agreed amount on the first day of month ${i}.`;

describe("chunkPages", () => {
  it("makes one chunk for a short document", () => {
    const chunks = chunkPages([page(1, ["a", "b"]), page(2, ["c"])]);
    expect(chunks).toHaveLength(1);
    expect(chunks[0].text).toBe("a\nb\nc");
    expect([chunks[0].page, chunks[0].pageEnd]).toEqual([1, 2]);
  });

  it("returns nothing when there is no text", () => {
    expect(chunkPages([page(1, []), page(2, [])])).toEqual([]);
  });

  it("splits long documents into chunks of about the target size, with overlap", () => {
    const pages = Array.from({ length: 40 }, (_, p) => page(p + 1, Array.from({ length: 30 }, (_, l) => sentence(p * 30 + l))));
    const chunks = chunkPages(pages);
    expect(chunks.length).toBeGreaterThan(5);
    for (const c of chunks) expect(c.text.length).toBeLessThanOrEqual(3200 + 400 + 200);
    // Overlap: the first line of chunk n+1 appeared at the end of chunk n.
    for (let i = 1; i < chunks.length; i++) {
      const firstLine = chunks[i].text.split("\n")[0];
      expect(chunks[i - 1].text.endsWith(firstLine) || chunks[i - 1].text.includes(firstLine)).toBe(true);
    }
    expect(chunks.map((c) => c.id)).toEqual(chunks.map((_, i) => i));
  });

  it("covers every line of the document", () => {
    const pages = Array.from({ length: 20 }, (_, p) => page(p + 1, Array.from({ length: 30 }, (_, l) => sentence(p * 30 + l))));
    const all = chunkPages(pages).map((c) => c.text).join("\n");
    for (const p of pages) for (const l of p.lines) expect(all).toContain(l);
  });

  it("never cuts a table row: every row is whole in some chunk", () => {
    const rows = Array.from({ length: 300 }, (_, i) => `Item ${i} | Quantity ${i * 3} | Price ${(i * 1.37).toFixed(2)}`);
    const chunks = chunkPages([page(1, rows.slice(0, 150)), page(2, rows.slice(150))]);
    expect(chunks.length).toBeGreaterThan(1);
    for (const r of rows) expect(chunks.some((c) => c.text.split("\n").includes(r))).toBe(true);
  });

  it("records the page of every part of a chunk", () => {
    const chunks = chunkPages([page(1, ["alpha line"]), page(2, ["beta line"]), page(3, ["gamma line"])]);
    const [c] = chunks;
    expect(pageAt(c, c.text.indexOf("alpha"))).toBe(1);
    expect(pageAt(c, c.text.indexOf("beta"))).toBe(2);
    expect(pageAt(c, c.text.indexOf("gamma"))).toBe(3);
  });

  it("finds the right page for a sentence deep in a long document", () => {
    const pages = Array.from({ length: 60 }, (_, p) => page(p + 1, Array.from({ length: 30 }, (_, l) => sentence(p * 30 + l))));
    pages[56].lines[10] = "The security deposit is 2,500 pounds.";
    const chunks = chunkPages(pages);
    const c = chunks.find((x) => x.text.includes("security deposit"))!;
    expect(pageAt(c, c.text.indexOf("security deposit"))).toBe(57);
    expect(c.page).toBeLessThanOrEqual(57);
    expect(c.pageEnd).toBeGreaterThanOrEqual(57);
  });

  it("splits a single very long line and loses no text", () => {
    const long = Array.from({ length: 1500 }, (_, i) => `word${i}`).join(" ");
    const chunks = chunkPages([page(1, [long])]);
    expect(chunks.length).toBeGreaterThan(1);
    const rejoined = chunks.map((c) => c.text).join(" ");
    for (let i = 0; i < 1500; i += 100) expect(rejoined).toContain(`word${i}`);
  });

  it("does not emit a chunk that only repeats the overlap", () => {
    const chunks = chunkPages([page(1, ["short", "x".repeat(3900), "tail"])]);
    for (let i = 1; i < chunks.length; i++) expect(chunks[i].text).not.toBe(chunks[i - 1].text);
  });
});
