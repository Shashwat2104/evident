import { beforeEach, describe, expect, it } from "vitest";
import { search } from "@/server/retrieval/search";
import { setStore } from "@/server/store/blob";
import { MemoryBlobStore } from "@/server/store/blob-memory";
import { updateCatalog } from "@/server/store/catalog";
import { embedText } from "./helpers/fake-embedder";
import { addProcessed, addUploaded, textPages } from "./helpers/processed";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const deps = { embedQuery: async (q: string) => embedText(q) };

let store: MemoryBlobStore;
beforeEach(() => {
  store = new MemoryBlobStore();
  setStore(store);
});

describe("search", () => {
  it("finds the passage that answers the question, with its document, version and page", async () => {
    await addProcessed(store, A, textPages(["Introduction to the lease."], ["The security deposit is 2,500 pounds."]), undefined, "Lease.pdf");
    await addProcessed(store, A, textPages(["Our holiday policy gives 25 days of leave."]), undefined, "Handbook.pdf");
    const r = await search(A, "How much is the security deposit?", deps);
    expect(r.sufficient).toBe(true);
    expect(r.passages[0]).toMatchObject({ docName: "Lease.pdf", version: 1 });
    expect(r.passages[0].chunk.text).toContain("security deposit");
    expect(r.passages.map((p) => p.ref)).toEqual(r.passages.map((_, i) => `P${i + 1}`));
  });

  it("abstains when the documents do not mention the question", async () => {
    await addProcessed(store, A, textPages(["The security deposit is 2,500 pounds."]));
    const r = await search(A, "Explain quantum chromodynamics lagrangian symmetry", deps);
    expect(r.sufficient).toBe(false);
  });

  it("returns nothing when the user has no documents", async () => {
    expect(await search(A, "anything", deps)).toMatchObject({ passages: [], sufficient: false });
  });

  it("finds table rows", async () => {
    const rows = [["Item", "Quantity", "Price"], ["Widget", "12", "4.50"], ["Gadget", "3", "19.99"]];
    const { table } = await import("./helpers/make-pdf");
    await addProcessed(store, A, [table(rows)]);
    const r = await search(A, "gadget price", deps);
    expect(r.sufficient).toBe(true);
    expect(r.passages[0].chunk.text).toContain("Gadget | 3 | 19.99");
  });
});

describe("versions", () => {
  it("searches only the newest ready version, so old text never appears", async () => {
    const v1 = await addProcessed(store, A, textPages(["The monthly rent is 1000 pounds."]), undefined, "Lease.pdf");
    await addProcessed(store, A, textPages(["The monthly rent is 1200 pounds."]), v1.docId, "Lease.pdf");
    const r = await search(A, "What is the monthly rent?", deps);
    expect(r.passages).toHaveLength(1);
    expect(r.passages[0].version).toBe(2);
    expect(r.passages[0].chunk.text).toContain("1200");
    expect(JSON.stringify(r.passages)).not.toContain("1000");
  });

  it("keeps using the old version while a newer one is still uploaded", async () => {
    const v1 = await addProcessed(store, A, textPages(["The monthly rent is 1000 pounds."]));
    await addUploaded(store, A, textPages(["The monthly rent is 1200 pounds."]), v1.docId);
    const r = await search(A, "monthly rent", deps);
    expect(r.passages[0].version).toBe(1);
  });

  it("keeps using the old version when the newer one failed", async () => {
    const v1 = await addProcessed(store, A, textPages(["The monthly rent is 1000 pounds."]));
    await updateCatalog(A, (c) => {
      c.documents[0].versions.push({ id: crypto.randomUUID(), n: 2, sha256: "x", size: 1, pages: null, uploadedAt: "", status: "failed", error: "bad" });
      return { result: null };
    });
    const r = await search(A, "monthly rent", deps);
    expect(r.passages[0].version).toBe(1);
    expect(r.passages[0].docId).toBe(v1.docId);
  });
});

describe("deleted and foreign documents", () => {
  it("never returns a document that is being deleted", async () => {
    await addProcessed(store, A, textPages(["The security deposit is 2,500 pounds."]));
    await updateCatalog(A, (c) => {
      c.documents[0].status = "deleting";
      return { result: null };
    });
    expect(await search(A, "security deposit", deps)).toMatchObject({ passages: [], sufficient: false });
  });

  it("never returns a document that was deleted", async () => {
    await addProcessed(store, A, textPages(["The security deposit is 2,500 pounds."]));
    await updateCatalog(A, (c) => {
      c.documents = [];
      return { result: null };
    });
    expect((await search(A, "security deposit", deps)).passages).toEqual([]);
  });

  it("never reads or returns another user's documents", async () => {
    await addProcessed(store, A, textPages(["Alice's secret: the vault code is 4471."]));
    await addProcessed(store, B, textPages(["Bob's note: the meeting is on Friday."]));

    const reads: string[] = [];
    const original = store.get.bind(store);
    store.get = async (p: string) => (reads.push(p), original(p));

    const r = await search(B, "vault code", deps);
    expect(JSON.stringify(r.passages)).not.toContain("vault");
    expect(reads.length).toBeGreaterThan(0);
    expect(reads.every((p) => p.startsWith(`u/${B}/`))).toBe(true); // nothing under Alice's folder was touched
  });
});
