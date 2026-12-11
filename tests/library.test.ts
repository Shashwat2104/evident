import { beforeEach, describe, expect, it, vi } from "vitest";
import { QuotaError } from "@/server/ai/errors";
import { EMBED_DIM } from "@/server/ai/config";
import {
  MAX_BYTES,
  activeVersion,
  addVersion,
  deleteAll,
  deleteDocument,
  getFileBytes,
  getIndex,
  inventory,
  listDocs,
  processVersion,
  unfinishedVersions,
} from "@/client/library";
import { embedText, fakeEmbed } from "./helpers/fake-embedder";
import { add, addReady } from "./helpers/library";
import { lines, makePdf } from "./helpers/make-pdf";

const page = (...text: string[]) => lines(text);
const many = (n: number) => Array.from({ length: n }, (_, p) => page(...Array.from({ length: 30 }, (_, l) => `Clause ${p * 30 + l}: the tenant shall pay the agreed rent on day ${l}.`)));
const empty = async () => {
  const inv = await inventory();
  return Object.values(inv).every((keys) => keys.length === 0);
};

beforeEach(async () => {
  await deleteAll();
});

describe("addVersion", () => {
  it("stores a PDF as version 1 of a new document, waiting to be processed", async () => {
    const r = await add([[...page("Hello there.")]], undefined, "lease.pdf");
    const [doc] = await listDocs();
    expect(doc).toMatchObject({ id: r.docId, name: "lease.pdf" });
    expect(doc.versions[0]).toMatchObject({ id: r.versionId, n: 1, status: "processing", pages: null });
    expect((await getFileBytes(r.versionId))!.byteLength).toBeGreaterThan(100);
  });

  it("rejects an empty file, a file that is not a PDF, and a file over the size limit", async () => {
    expect(await addVersion({ name: "a.pdf", bytes: new Uint8Array() })).toMatchObject({ kind: "rejected" });
    expect(await addVersion({ name: "a.pdf", bytes: new TextEncoder().encode("just text") })).toEqual({ kind: "rejected", error: "This file is not a PDF." });
    const big = new Uint8Array(MAX_BYTES + 1);
    big.set(new TextEncoder().encode("%PDF-1.7"));
    expect(await addVersion({ name: "big.pdf", bytes: big })).toMatchObject({ kind: "rejected", error: expect.stringContaining("50 MB") });
    expect(await empty()).toBe(true);
  });

  it("adds the next version to an existing document and skips an identical file", async () => {
    const first = await add([page("Version one.")]);
    const second = await add([page("Version two.")], first.docId);
    expect((await listDocs())[0].versions.map((v) => v.n)).toEqual([1, 2]);
    expect(second.docId).toBe(first.docId);
    expect(await addVersion({ name: "x.pdf", bytes: makePdf([page("Version two.")]), docId: first.docId })).toEqual({ kind: "duplicate", docId: first.docId });
    expect((await listDocs())[0].versions).toHaveLength(2);
  });

  it("rejects a new version for a document that does not exist", async () => {
    expect(await addVersion({ name: "a.pdf", bytes: makePdf([page("x")]), docId: crypto.randomUUID() })).toMatchObject({ kind: "rejected" });
  });
});

describe("processVersion", () => {
  it("extracts, embeds and marks the version ready with normalised vectors and page numbers", async () => {
    const { versionId } = await add([page("Intro."), page("The security deposit is 2,500 pounds.")]);
    const changes: string[] = [];
    expect(await processVersion(versionId, { embed: fakeEmbed, onChange: async () => void changes.push((await listDocs())[0].versions[0].status) })).toBe("ready");
    const v = (await listDocs())[0].versions[0];
    expect(v).toMatchObject({ status: "ready", pages: 2 });
    expect(v.progress).toBeUndefined();
    const index = (await getIndex(versionId))!;
    expect(index.vectors).toHaveLength(index.chunks.length * EMBED_DIM);
    const norm = Math.hypot(...index.vectors.slice(0, EMBED_DIM));
    expect(norm).toBeCloseTo(1, 4);
    expect(index.chunks[0].text).toContain("2,500");
    expect(changes).toContain("processing");
  });

  it("embeds in batches", async () => {
    const { versionId } = await add(many(20));
    const embed = vi.fn(fakeEmbed);
    await processVersion(versionId, { embed, batchSize: 5 });
    const chunks = (await getIndex(versionId))!.chunks.length;
    expect(chunks).toBeGreaterThan(5);
    expect(embed).toHaveBeenCalledTimes(Math.ceil(chunks / 5));
  });

  it("is not searchable until every vector is saved, and a reload continues from the last saved batch", async () => {
    const { versionId } = await add(many(20));
    let calls = 0;
    const flaky = async (texts: string[]) => {
      if (++calls === 3) throw new Error("network down");
      return fakeEmbed(texts);
    };
    await expect(processVersion(versionId, { embed: flaky, batchSize: 5 })).rejects.toThrow("network down");
    const mid = (await listDocs())[0];
    expect(mid.versions[0].status).toBe("processing");
    expect(activeVersion(mid)).toBeNull();
    expect(await getIndex(versionId)).toBeNull(); // incomplete vectors are never served
    expect(await unfinishedVersions()).toEqual([versionId]);

    const texts: string[] = [];
    const resumed = async (t: string[]) => (texts.push(...t), fakeEmbed(t));
    expect(await processVersion(versionId, { embed: resumed, batchSize: 5 })).toBe("ready");
    const index = (await getIndex(versionId))!;
    expect(texts).toHaveLength(index.chunks.length - 10); // the 2 saved batches were not repeated
    expect(index.vectors.slice(10 * EMBED_DIM, 10 * EMBED_DIM + EMBED_DIM).some((x) => x !== 0)).toBe(true);
  });

  it("waits and retries when the AI quota is used up", async () => {
    const { versionId } = await add([page("Some searchable text here.")]);
    const statuses: string[] = [];
    let first = true;
    const embed = async (t: string[]) => {
      if (first) {
        first = false;
        throw new QuotaError("quota");
      }
      return fakeEmbed(t);
    };
    const sleep = vi.fn(async () => void statuses.push((await listDocs())[0].versions[0].status));
    expect(await processVersion(versionId, { embed, sleep, quotaWaitMs: 5 })).toBe("ready");
    expect(sleep).toHaveBeenCalledWith(5);
    expect(statuses).toEqual(["waiting_quota"]);
  });

  it("fails with a plain message for a PDF without text, and it never becomes searchable", async () => {
    const { versionId } = await add([[]]);
    expect(await processVersion(versionId, { embed: fakeEmbed })).toBe("failed");
    const [doc] = await listDocs();
    expect(doc.versions[0].status).toBe("failed");
    expect(doc.versions[0].error).toMatch(/Scanned PDFs/);
    expect(activeVersion(doc)).toBeNull();
  });

  it("fails for a file that looks like a PDF but cannot be read", async () => {
    const r = await addVersion({ name: "bad.pdf", bytes: new TextEncoder().encode("%PDF-1.4 this is not really a pdf") });
    if (r.kind !== "created") throw new Error("not created");
    expect(await processVersion(r.versionId, { embed: fakeEmbed })).toBe("failed");
    expect((await listDocs())[0].versions[0].error).toMatch(/could not be read/);
  });

  it("rejects vectors of the wrong shape", async () => {
    const { versionId } = await add([page("Text for the shape check.")]);
    await expect(processVersion(versionId, { embed: async (t) => t.map(() => [1, 2, 3]) })).rejects.toThrow(/unexpected shape/);
    expect((await listDocs())[0].versions[0].status).toBe("processing");
  });

  it("does nothing for a version that no longer exists, and refuses to run twice at once", async () => {
    expect(await processVersion(crypto.randomUUID(), { embed: fakeEmbed })).toBe("gone");
    const { versionId } = await add([page("Parallel text here.")]);
    const slow = async (t: string[]) => (await new Promise((r) => setTimeout(r, 20)), fakeEmbed(t));
    const [a, b] = await Promise.all([processVersion(versionId, { embed: slow }), processVersion(versionId, { embed: slow })]);
    expect([a, b].sort()).toEqual(["busy", "ready"]);
  });
});

describe("versions", () => {
  it("the newest READY version is active; a failed or unfinished new version does not replace it", async () => {
    const first = await addReady([page("The notice period is 30 days.")]);
    const bad = await add([[]], first.docId);
    await processVersion(bad.versionId, { embed: fakeEmbed });
    await add([page("Unfinished version text.")], first.docId);
    const doc = (await listDocs())[0];
    expect(doc.versions.map((v) => v.status)).toEqual(["ready", "failed", "processing"]);
    expect(activeVersion(doc)?.id).toBe(first.versionId);
  });

  it("a newer ready version supersedes the old one, which stays stored so old citations still open", async () => {
    const first = await addReady([page("The notice period is 30 days.")]);
    const second = await addReady([page("The notice period is 60 days.")], first.docId);
    const doc = (await listDocs())[0];
    expect(activeVersion(doc)?.id).toBe(second.versionId);
    expect(await getFileBytes(first.versionId)).not.toBeNull();
  });

  it("a failed version can be uploaded again, but a version that is still stored cannot be duplicated", async () => {
    const first = await addReady([page("Stable text here.")]);
    const blank = makePdf([[]]);
    const bad = await addVersion({ name: "b.pdf", bytes: blank, docId: first.docId });
    if (bad.kind !== "created") throw new Error("not created");
    await processVersion(bad.versionId, { embed: fakeEmbed });
    expect((await listDocs())[0].versions[1].status).toBe("failed");
    expect((await addVersion({ name: "b.pdf", bytes: blank, docId: first.docId })).kind).toBe("created");
    expect((await addVersion({ name: "a.pdf", bytes: makePdf([page("Stable text here.")]), docId: first.docId })).kind).toBe("duplicate");
  });
});

describe("deletion", () => {
  it("removes every trace of the file, text and embeddings of every version", async () => {
    const a = await addReady([page("The notice period is 30 days.")]);
    await addReady([page("The notice period is 60 days.")], a.docId);
    expect(Object.values(await inventory()).flat().length).toBeGreaterThanOrEqual(7);
    expect(await deleteDocument(a.docId)).toBe(true);
    expect(await inventory()).toEqual({ docs: [], files: [], chunks: [], vectors: [] });
  });

  it("deletes only the named document", async () => {
    const keep = await addReady([page("Rent is due monthly.")]);
    const gone = await addReady([page("Pets are not allowed.")]);
    await deleteDocument(gone.docId);
    const inv = await inventory();
    expect(inv.docs).toEqual([keep.docId]);
    expect(inv.files).toEqual([keep.versionId]);
    expect(inv.vectors).toEqual([keep.versionId]);
  });

  it("returns false for an unknown document, and a second delete does nothing", async () => {
    const a = await addReady([page("Some text here.")]);
    expect(await deleteDocument(crypto.randomUUID())).toBe(false);
    expect(await deleteDocument(a.docId)).toBe(true);
    expect(await deleteDocument(a.docId)).toBe(false);
  });

  it("a document deleted while it is being processed leaves nothing behind and cannot come back", async () => {
    const { docId, versionId } = await add(many(20));
    let calls = 0;
    const embed = async (t: string[]) => {
      if (++calls === 2) await deleteDocument(docId);
      return fakeEmbed(t);
    };
    expect(await processVersion(versionId, { embed, batchSize: 5 })).toBe("gone");
    expect(await empty()).toBe(true);
  });

  it("delete all clears every store", async () => {
    await addReady([page("One.")]);
    await addReady([page("Two.")]);
    await deleteAll();
    expect(await empty()).toBe(true);
  });
});

describe("test helpers", () => {
  it("embedText gives similar vectors for similar words", () => {
    const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0);
    expect(dot(embedText("security deposit"), embedText("the deposit"))).toBeGreaterThan(dot(embedText("security deposit"), embedText("dinosaur")));
  });
});
