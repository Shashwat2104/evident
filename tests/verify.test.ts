import { describe, expect, it } from "vitest";
import { buildPrompt } from "@/server/answer/prompt";
import { verifyAnswer } from "@/server/answer/verify";
import type { Passage } from "@/server/retrieval/search";

const text = "Page one intro.\nThe security deposit is 2,500 pounds.\nPage two starts here.\nNotice period is “30 days”.";
const passage = (ref: string, over: Partial<Passage> = {}): Passage => ({
  ref,
  docId: "d1",
  docName: "lease.pdf",
  versionId: "v1",
  version: 2,
  chunk: { id: 0, page: 1, pageEnd: 2, text, pageMap: [[1, 0], [2, text.indexOf("Page two")]] },
  ...over,
});
const raw = (claims: unknown) => JSON.stringify({ claims });
const claim = (passageId: string, quote: string, t = "A claim.") => ({ text: t, citations: [{ passage: passageId, quote }] });

describe("verifyAnswer", () => {
  it("keeps a citation whose quote is in the retrieved passage and finds its page, doc and version", () => {
    const [c] = verifyAnswer(raw([claim("P1", "the security deposit is 2,500 pounds")]), [passage("P1")]);
    expect(c.citations[0]).toMatchObject({ docName: "lease.pdf", version: 2, versionId: "v1", page: 1, quote: "The security deposit is 2,500 pounds" });
  });

  it("reports the page where the quote really is", () => {
    const [c] = verifyAnswer(raw([claim("P1", "Notice period is \"30 days\"")]), [passage("P1")]);
    expect(c.citations[0].page).toBe(2);
  });

  it("ignores case, extra spaces and line breaks", () => {
    const out = verifyAnswer(raw([claim("P1", "THE   security\ndeposit is 2,500   pounds")]), [passage("P1")]);
    expect(out).toHaveLength(1);
  });

  it("drops a fabricated quote, and the claim with it", () => {
    expect(verifyAnswer(raw([claim("P1", "The security deposit is 9,999 pounds")]), [passage("P1")])).toEqual([]);
  });

  it("drops a passage id that was not retrieved", () => {
    expect(verifyAnswer(raw([claim("P7", "The security deposit is 2,500 pounds")]), [passage("P1")])).toEqual([]);
  });

  it("drops a quote that exists only in a different passage than the one cited", () => {
    const other = passage("P2", { chunk: { id: 1, page: 5, pageEnd: 5, text: "Completely different words live here.", pageMap: [[5, 0]] } });
    expect(verifyAnswer(raw([claim("P2", "The security deposit is 2,500 pounds")]), [passage("P1"), other])).toEqual([]);
  });

  it("drops quotes that are too short to prove anything", () => {
    expect(verifyAnswer(raw([claim("P1", "is")]), [passage("P1")])).toEqual([]);
  });

  it("keeps the good citation of a claim and drops the bad one", () => {
    const c = { text: "Mixed.", citations: [{ passage: "P1", quote: "made up words here" }, { passage: "P1", quote: "Page two starts here" }] };
    const [out] = verifyAnswer(raw([c]), [passage("P1")]);
    expect(out.citations).toHaveLength(1);
    expect(out.citations[0].page).toBe(2);
  });

  it("drops claims without citations and returns nothing for empty, malformed or wrong-shape output", () => {
    expect(verifyAnswer(raw([{ text: "No proof", citations: [] }]), [passage("P1")])).toEqual([]);
    expect(verifyAnswer(raw([]), [passage("P1")])).toEqual([]);
    expect(verifyAnswer("not json", [passage("P1")])).toEqual([]);
    expect(verifyAnswer('{"claims":"x"}', [passage("P1")])).toEqual([]);
  });

  it("keeps both sides of a conflict between two documents", () => {
    const b = passage("P2", { docId: "d2", docName: "old.pdf", version: 1, chunk: { id: 0, page: 3, pageEnd: 3, text: "The security deposit is 1,000 pounds.", pageMap: [[3, 0]] } });
    const out = verifyAnswer(
      raw([claim("P1", "The security deposit is 2,500 pounds", "lease says 2,500"), claim("P2", "The security deposit is 1,000 pounds", "old says 1,000")]),
      [passage("P1"), b],
    );
    expect(out.map((c) => c.citations[0].docName)).toEqual(["lease.pdf", "old.pdf"]);
  });
});

describe("buildPrompt", () => {
  it("puts passages inside a delimited block with ids, and the question after it", () => {
    const p = buildPrompt("How much?", [passage("P1")]);
    expect(p).toMatch(/^<documents>\n<passage id="P1" document="lease.pdf" version="2" pages="1-2">/);
    expect(p.endsWith("</documents>\n\nQuestion: How much?")).toBe(true);
  });
});
