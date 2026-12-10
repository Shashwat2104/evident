import { describe, expect, it } from "vitest";
import { bm25, countTerms, queryTerms, tokenize } from "@/server/retrieval/bm25";

describe("tokenize and queryTerms", () => {
  it("splits on anything that is not a letter or number, in any language", () => {
    expect(tokenize("Rent: £1,200/month — Straße café")).toEqual(["rent", "1", "200", "month", "straße", "café"]);
  });
  it("drops common words and repeats from a question", () => {
    expect(queryTerms("What is the deposit? What is the deposit")).toEqual(["deposit"]);
  });
});

describe("bm25", () => {
  const docs = ["the deposit is two thousand pounds", "the lease runs for twelve months", "pets are not allowed in the flat"].map(countTerms);

  it("scores the chunk that contains the word highest, others zero", () => {
    const s = bm25(docs, ["deposit"]);
    expect(s[0]).toBeGreaterThan(0);
    expect(s[1]).toBe(0);
    expect(s[2]).toBe(0);
  });

  it("ranks a rare word above a common one", () => {
    const pool = ["alpha beta", "alpha gamma", "alpha delta", "zx4471 beta"].map(countTerms);
    const rare = bm25(pool, ["zx4471"])[3];
    const common = bm25(pool, ["alpha"])[0];
    expect(rare).toBeGreaterThan(common);
  });

  it("gives all zeros for an empty pool or no terms", () => {
    expect(bm25([], ["x"])).toEqual([]);
    expect(bm25(docs, [])).toEqual([0, 0, 0]);
  });
});
