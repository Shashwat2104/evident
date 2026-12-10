import { beforeEach, describe, expect, it } from "vitest";
import { setStore } from "@/server/store/blob";
import { MemoryBlobStore } from "@/server/store/blob-memory";
import { activeVersion, readCatalog, registerVersion, updateCatalog, type Doc } from "@/server/store/catalog";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const id = () => crypto.randomUUID();

let store: MemoryBlobStore;
beforeEach(() => {
  store = new MemoryBlobStore();
  setStore(store);
});

describe("catalog", () => {
  it("starts empty", async () => {
    expect((await readCatalog(A)).catalog.documents).toEqual([]);
  });

  it("creates a document with version 1, then the next version", async () => {
    const r1 = await registerVersion(A, { versionId: id(), name: "Lease.pdf", sha256: "h1", size: 10 });
    expect(r1.kind).toBe("created");
    if (r1.kind !== "created") return;
    expect(r1.version.n).toBe(1);
    const r2 = await registerVersion(A, { versionId: id(), docId: r1.docId, name: "Lease.pdf", sha256: "h2", size: 11 });
    expect(r2.kind === "created" && r2.version.n).toBe(2);
    const { catalog } = await readCatalog(A);
    expect(catalog.documents).toHaveLength(1);
    expect(catalog.documents[0].versions.map((v) => v.n)).toEqual([1, 2]);
  });

  it("does not add a version for a file with the same hash", async () => {
    const r1 = await registerVersion(A, { versionId: id(), name: "a.pdf", sha256: "same", size: 1 });
    if (r1.kind !== "created") throw new Error("setup");
    const r2 = await registerVersion(A, { versionId: id(), docId: r1.docId, name: "a.pdf", sha256: "same", size: 1 });
    expect(r2.kind).toBe("duplicate");
    expect((await readCatalog(A)).catalog.documents[0].versions).toHaveLength(1);
  });

  it("refuses an unknown or deleting document", async () => {
    expect((await registerVersion(A, { versionId: id(), docId: id(), name: "x", sha256: "h", size: 1 })).kind).toBe("not_found");
    const r = await registerVersion(A, { versionId: id(), name: "x", sha256: "h", size: 1 });
    if (r.kind !== "created") throw new Error("setup");
    await updateCatalog(A, (c) => {
      c.documents[0].status = "deleting";
      return { result: null };
    });
    expect((await registerVersion(A, { versionId: id(), docId: r.docId, name: "x", sha256: "h2", size: 1 })).kind).toBe("not_found");
  });

  it("refuses to register the same version id twice", async () => {
    const versionId = id();
    await registerVersion(A, { versionId, name: "x", sha256: "h", size: 1 });
    expect((await registerVersion(A, { versionId, name: "x", sha256: "h2", size: 1 })).kind).toBe("version_exists");
  });

  it("keeps every update when many requests write at once", async () => {
    await Promise.all(Array.from({ length: 6 }, (_, i) => registerVersion(A, { versionId: id(), name: `d${i}`, sha256: `h${i}`, size: 1 })));
    expect((await readCatalog(A)).catalog.documents).toHaveLength(6);
  });

  it("gives each user a separate catalog", async () => {
    await registerVersion(A, { versionId: id(), name: "mine", sha256: "h", size: 1 });
    expect((await readCatalog(B)).catalog.documents).toEqual([]);
    expect(store.keys().every((k) => k.startsWith(`u/${A}/`))).toBe(true);
  });

  it("cleans the name", async () => {
    await registerVersion(A, { versionId: id(), name: "  a\u0000b\n.pdf ", sha256: "h", size: 1 });
    expect((await readCatalog(A)).catalog.documents[0].name).toBe("ab.pdf");
  });
});

describe("activeVersion", () => {
  const v = (n: number, status: Doc["versions"][number]["status"]) => ({
    id: id(), n, sha256: String(n), size: 1, pages: 1, uploadedAt: "", status,
  });
  const doc = (versions: Doc["versions"]): Doc => ({ id: id(), name: "d", createdAt: "", status: "active", versions });

  it("is the newest ready version", () => {
    expect(activeVersion(doc([v(1, "ready"), v(2, "ready"), v(3, "processing")]))?.n).toBe(2);
  });
  it("keeps the old version active while a newer one fails or is processing", () => {
    expect(activeVersion(doc([v(1, "ready"), v(2, "failed")]))?.n).toBe(1);
  });
  it("is null when nothing is ready", () => {
    expect(activeVersion(doc([v(1, "uploaded")]))).toBeNull();
  });
});
