import { describe, expect, it } from "vitest";
import { ExtractError, extractPages } from "@/server/processing/extract";
import { lines, makePdf, table } from "./helpers/make-pdf";

describe("extractPages", () => {
  it("reads text page by page in reading order", async () => {
    const pdf = makePdf([lines(["First page line one", "First page line two"]), lines(["Second page text"])]);
    const pages = await extractPages(pdf, 500);
    expect(pages.map((p) => p.page)).toEqual([1, 2]);
    expect(pages[0].lines).toEqual(["First page line one", "First page line two"]);
    expect(pages[1].lines).toEqual(["Second page text"]);
    expect(pages.every((p) => !p.scanned)).toBe(true);
  });

  it("keeps the cells of a table row together on one line", async () => {
    const pdf = makePdf([
      table([
        ["Item", "Quantity", "Price"],
        ["Widget", "12", "4.50"],
        ["Gadget", "3", "19.99"],
      ]),
    ]);
    const [page] = await extractPages(pdf, 500);
    expect(page.lines).toEqual(["Item | Quantity | Price", "Widget | 12 | 4.50", "Gadget | 3 | 19.99"]);
  });

  it("does not turn normal word spacing into table separators", async () => {
    const [page] = await extractPages(makePdf([lines(["The quick brown fox jumps over the lazy dog"])]), 500);
    expect(page.lines).toEqual(["The quick brown fox jumps over the lazy dog"]);
  });

  it("flags pages without text and keeps the others", async () => {
    const pdf = makePdf([lines(["Has text"]), [], lines(["Also has text"])]);
    const pages = await extractPages(pdf, 500);
    expect(pages.map((p) => p.scanned)).toEqual([false, true, false]);
  });

  it("fails with a clear message when no page has text", async () => {
    const err = await extractPages(makePdf([[], []]), 500).catch((e) => e);
    expect(err).toBeInstanceOf(ExtractError);
    expect(err.code).toBe("no_text");
    expect(err.message).toBe("Scanned PDFs are not supported in this version.");
  });

  it("rejects a PDF with too many pages before reading it", async () => {
    const pdf = makePdf(Array.from({ length: 6 }, (_, i) => lines([`page ${i + 1}`])));
    const err = await extractPages(pdf, 5).catch((e) => e);
    expect(err).toBeInstanceOf(ExtractError);
    expect(err.code).toBe("too_many_pages");
    expect(err.message).toContain("6 pages");
  });

  it("fails clearly on a file that is not a readable PDF", async () => {
    for (const bad of [new TextEncoder().encode("%PDF-1.4 this is not really a pdf"), new Uint8Array(0)]) {
      const err = await extractPages(bad, 500).catch((e) => e);
      expect(err).toBeInstanceOf(ExtractError);
      expect(err.code).toBe("unreadable");
    }
  });

  it("does not modify the bytes it was given", async () => {
    const pdf = makePdf([lines(["hello"])]);
    const copy = new Uint8Array(pdf);
    await extractPages(pdf, 500);
    expect(pdf).toEqual(copy);
  });
});
