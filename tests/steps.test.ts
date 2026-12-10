import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { QuotaError } from "@/server/ai/errors";
import { NotFoundError, EMBED_DIM, runStep, type Deps } from "@/server/processing/steps";
import { setStore } from "@/server/store/blob";
import { MemoryBlobStore } from "@/server/store/blob-memory";
import { activeVersion, readCatalog, registerVersion, updateCatalog } from "@/server/store/catalog";
import { chunksPath, filePath, vectorsPath, versionDir, versionPaths, workPath } from "@/server/store/paths";
import { embedText, fakeEmbed } from "./helpers/fake-embedder";
import { lines, makePdf } from "./helpers/make-pdf";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

let store: MemoryBlobStore;
beforeEach(() => {
  store = new MemoryBlobStore();
  setStore(store);
});
afterEach(() => {
  delete process.env.MAX_PAGES;
});

/** 20 pages x 30 lines = enough text for about 18 chunks. */
const bigPdf = (tag = "") =>
  makePdf(
    Array.from({ length: 20 }, (_, p) =>
      lines(Array.from({ length: 30 }, (_, l) => `${tag}Clause ${p * 30 + l}: the tenant shall pay the agreed rent on the first day of month ${l}.`), 40, 770, 12),
    ),
  );

async function setup(owner: string, pdf: Uint8Array, docId?: string) {
  const versionId = crypto.randomUUID();
  await store.create(filePath(owner, versionId), pdf, "application/pdf");
  const r = await registerVersion(owner, { versionId, docId, name: "doc.pdf", sha256: crypto.randomUUID(), size: pdf.length });
  if (r.kind !== "created") throw new Error("setup failed");
  return { versionId, docId: r.docId };
}

const deps = (over: Partial<Deps> = {}): Deps => ({ embed: fakeEmbed, batchSize: 5, ...over });

async function runToEnd(owner: string, versionId: string, d: Deps) {
  for (let i = 0; i < 60; i++) {
    const r = await runStep(owner, versionId, d);
    if (r.done) return r;
  }
  throw new Error("did not finish");
}

const keysOf = (owner: string, versionId: string) => store.keys().filter((k) => k.startsWith(versionDir(owner, versionId)));
const statusOf = async (owner: string, versionId: string) =>
  (await readCatalog(owner)).catalog.documents.flatMap((d) => d.versions).find((v) => v.id === versionId)!;

describe("processing a version", () => {
  it("goes from uploaded to ready and writes the index", async () => {
    const { versionId } = await setup(A, bigPdf());
    const r = await runToEnd(A, versionId, deps({ batchSize: 64 }));
    expect(r).toMatchObject({ status: "ready", done: true });
    const v = await statusOf(A, versionId);
    expect(v.pages).toBe(20);
    expect(v.scannedPages).toEqual([]);
    expect(v.progress).toBeUndefined();

    const chunks = JSON.parse(new TextDecoder().decode((await store.get(chunksPath(A, versionId)))!.data));
    const vectors = (await store.get(vectorsPath(A, versionId)))!.data;
    expect(chunks.length).toBeGreaterThan(5);
    expect(vectors.byteLength).toBe(chunks.length * EMBED_DIM * 4);
    expect(await store.head(workPath(A, versionId))).toBeNull(); // checkpoint removed
  });

  it("stores unit-length vectors, one per chunk, in chunk order", async () => {
    const { versionId } = await setup(A, bigPdf());
    await runToEnd(A, versionId, deps());
    const chunks = JSON.parse(new TextDecoder().decode((await store.get(chunksPath(A, versionId)))!.data));
    const raw = (await store.get(vectorsPath(A, versionId)))!.data;
    const f = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
    const second = Array.from(f.subarray(EMBED_DIM, 2 * EMBED_DIM));
    expect(Math.hypot(...second)).toBeCloseTo(1, 4);
    const expected = embedText(chunks[1].text);
    const norm = Math.hypot(...expected);
    expect(second[expected.findIndex((x) => x > 0)]).toBeCloseTo(expected[expected.findIndex((x) => x > 0)] / norm, 4);
  });

  it("is a no-op once ready", async () => {
    const { versionId } = await setup(A, bigPdf());
    await runToEnd(A, versionId, deps());
    let calls = 0;
    const r = await runStep(A, versionId, deps({ embed: async (t) => (calls++, fakeEmbed(t)) }));
    expect(r.status).toBe("ready");
    expect(calls).toBe(0);
  });

  it("works across several steps and gives the same result as one step", async () => {
    const pdf = bigPdf();
    const one = await setup(A, pdf);
    await runToEnd(A, one.versionId, deps({ batchSize: 64 }));

    // A fake clock: each embedding call "takes" 70 s, so a 200 s step fits only a few batches.
    let t = 0;
    const slow: Deps = { embed: async (x) => ((t += 70_000), fakeEmbed(x)), now: () => t, batchSize: 5, budgetMs: 200_000 };
    const many = await setup(B, pdf);
    const first = await runStep(B, many.versionId, slow);
    expect(first.done).toBe(false);
    expect(first.status).toBe("processing");
    expect(first.progress?.done).toBe(15); // 3 batches of 5 fitted in the budget
    t = 0;
    await runToEnd(B, many.versionId, slow);

    const a = (await store.get(vectorsPath(A, one.versionId)))!.data;
    const b = (await store.get(vectorsPath(B, many.versionId)))!.data;
    expect(Buffer.from(b).equals(Buffer.from(a))).toBe(true);
  });

  it("two steps at the same time do not corrupt the result", async () => {
    const reference = await setup(A, bigPdf());
    await runToEnd(A, reference.versionId, deps());
    const { versionId } = await setup(B, bigPdf());
    await Promise.all([runStep(B, versionId, deps()), runStep(B, versionId, deps())]);
    expect((await runToEnd(B, versionId, deps())).status).toBe("ready");
    const a = (await store.get(vectorsPath(A, reference.versionId)))!.data;
    const b = (await store.get(vectorsPath(B, versionId)))!.data;
    expect(Buffer.from(b).equals(Buffer.from(a))).toBe(true);
  });
});

describe("interruptions and quota", () => {
  it("waits for quota, keeps its progress, then finishes", async () => {
    const { versionId } = await setup(A, bigPdf());
    let calls = 0;
    const flaky = deps({
      embed: async (t) => {
        if (++calls === 2) throw new QuotaError();
        return fakeEmbed(t);
      },
    });
    const r1 = await runStep(A, versionId, flaky);
    expect(r1).toMatchObject({ status: "waiting_quota", done: false });
    expect(r1.progress?.done).toBe(5);
    expect((await statusOf(A, versionId)).status).toBe("waiting_quota");
    expect((await runToEnd(A, versionId, flaky)).status).toBe("ready");
  });

  it("after an unexpected error, resumes from the saved batches instead of starting over", async () => {
    const { versionId } = await setup(A, bigPdf());
    let calls = 0;
    await expect(
      runStep(A, versionId, deps({ embed: async (t) => { if (++calls === 2) throw new Error("network down"); return fakeEmbed(t); } })),
    ).rejects.toThrow("network down");
    const total = (await statusOf(A, versionId)).progress!.total;

    let resumed = 0;
    const r = await runToEnd(A, versionId, deps({ embed: async (t) => (resumed++, fakeEmbed(t)) }));
    expect(r.status).toBe("ready");
    expect(resumed).toBe(Math.ceil((total - 5) / 5)); // the first batch was kept
  });

  it("never makes a half-finished version ready or searchable", async () => {
    const { versionId, docId } = await setup(A, bigPdf());
    let calls = 0;
    await runStep(A, versionId, deps({ embed: async (t) => { if (++calls === 2) throw new QuotaError(); return fakeEmbed(t); } }));
    expect(await store.head(chunksPath(A, versionId))).toBeNull();
    expect(await store.head(vectorsPath(A, versionId))).toBeNull();
    const doc = (await readCatalog(A)).catalog.documents.find((d) => d.id === docId)!;
    expect(activeVersion(doc)).toBeNull();
  });

  it("rejects vectors of the wrong size instead of storing them", async () => {
    const { versionId } = await setup(A, bigPdf());
    await expect(runStep(A, versionId, deps({ embed: async (t) => t.map(() => [1, 2, 3]) }))).rejects.toThrow(/unexpected shape/);
    expect((await statusOf(A, versionId)).status).not.toBe("ready");
  });
});

describe("files that cannot be processed", () => {
  const cases: [string, () => Uint8Array, string][] = [
    ["a scanned PDF with no text", () => makePdf([[], []]), "Scanned PDFs are not supported in this version."],
    ["a file that is not a PDF", () => new TextEncoder().encode("%PDF-1.4 broken"), "This file could not be read as a PDF."],
  ];
  for (const [name, make, message] of cases) {
    it(`fails ${name} with a clear message and stores no index`, async () => {
      const { versionId } = await setup(A, make());
      const r = await runStep(A, versionId, deps());
      expect(r).toMatchObject({ status: "failed", error: message, done: true });
      expect(await store.head(chunksPath(A, versionId))).toBeNull();
      expect(await store.head(vectorsPath(A, versionId))).toBeNull();
      expect(await store.head(workPath(A, versionId))).toBeNull();
    });
  }

  it("fails a PDF over the page limit", async () => {
    process.env.MAX_PAGES = "2";
    const { versionId } = await setup(A, makePdf([lines(["a"]), lines(["b"]), lines(["c"])]));
    const r = await runStep(A, versionId, deps());
    expect(r.status).toBe("failed");
    expect(r.error).toContain("3 pages");
  });

  it("records scanned pages in a mixed PDF and still indexes the text pages", async () => {
    const { versionId } = await setup(A, makePdf([lines(["Real text on page one."]), [], lines(["More text on page three."])]));
    expect((await runToEnd(A, versionId, deps())).status).toBe("ready");
    const v = await statusOf(A, versionId);
    expect(v.scannedPages).toEqual([2]);
    expect(v.pages).toBe(3);
  });

  it("keeps the older version active when a newer version fails", async () => {
    const v1 = await setup(A, bigPdf());
    await runToEnd(A, v1.versionId, deps());
    const v2 = await setup(A, new TextEncoder().encode("%PDF-1.4 broken"), v1.docId);
    expect((await runStep(A, v2.versionId, deps())).status).toBe("failed");
    const doc = (await readCatalog(A)).catalog.documents[0];
    expect(activeVersion(doc)?.id).toBe(v1.versionId);
  });
});

describe("deletion while processing", () => {
  /** What the delete route does, in the order it does it. */
  async function deleteDocument(owner: string, docId: string, versionIds: string[], phase: "mark" | "all") {
    await updateCatalog(owner, (c) => {
      if (phase === "mark") c.documents.find((d) => d.id === docId)!.status = "deleting";
      else c.documents = c.documents.filter((d) => d.id !== docId);
      return { result: null };
    });
    if (phase === "all") await store.del(versionIds.flatMap((v) => versionPaths(owner, v)));
  }

  it("a deleted document cannot be processed", async () => {
    const { versionId, docId } = await setup(A, bigPdf());
    await deleteDocument(A, docId, [versionId], "all");
    await expect(runStep(A, versionId, deps())).rejects.toBeInstanceOf(NotFoundError);
    expect(keysOf(A, versionId)).toEqual([]);
  });

  it("a document being deleted cannot be processed either", async () => {
    const { versionId, docId } = await setup(A, bigPdf());
    await deleteDocument(A, docId, [versionId], "mark");
    await expect(runStep(A, versionId, deps())).rejects.toBeInstanceOf(NotFoundError);
  });

  it("leaves nothing behind when the document is deleted in the middle of a step", async () => {
    const { versionId, docId } = await setup(A, bigPdf());
    let calls = 0;
    const d = deps({
      embed: async (t) => {
        if (++calls === 2) await deleteDocument(A, docId, [versionId], "all");
        return fakeEmbed(t);
      },
    });
    await expect(runStep(A, versionId, d)).rejects.toBeInstanceOf(NotFoundError);
    expect(keysOf(A, versionId)).toEqual([]);
  });

  it("removes the index it just wrote if the document starts being deleted before the final commit", async () => {
    const { versionId, docId } = await setup(A, bigPdf());
    let calls = 0;
    const d = deps({
      batchSize: 64, // one batch embeds everything
      embed: async (t) => {
        if (++calls === 1) await deleteDocument(A, docId, [versionId], "mark");
        return fakeEmbed(t);
      },
    });
    await expect(runStep(A, versionId, d)).rejects.toBeInstanceOf(NotFoundError);
    expect(keysOf(A, versionId)).toEqual([]); // chunks.json, vectors.bin and the PDF are all gone
  });
});

describe("isolation", () => {
  it("another user cannot process or touch a version they do not own", async () => {
    const { versionId } = await setup(A, bigPdf());
    await expect(runStep(B, versionId, deps())).rejects.toBeInstanceOf(NotFoundError);
    expect(store.keys().filter((k) => k.startsWith(`u/${B}/`))).toEqual([]);
    expect(await store.head(filePath(A, versionId))).not.toBeNull();
  });
});
