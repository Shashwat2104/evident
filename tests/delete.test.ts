import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.fn();
vi.mock("@/auth", () => ({ auth: () => auth() }));

import { GET as listDocs } from "@/app/api/documents/route";
import { DELETE } from "@/app/api/documents/[docId]/route";
import { GET as getFile } from "@/app/api/versions/[versionId]/file/route";
import { runStep } from "@/server/processing/steps";
import { search } from "@/server/retrieval/search";
import { setStore } from "@/server/store/blob";
import { MemoryBlobStore } from "@/server/store/blob-memory";
import { activeVersion, readCatalog } from "@/server/store/catalog";
import { purgeDeleting } from "@/server/store/delete";
import { embedText, fakeEmbed } from "./helpers/fake-embedder";
import { addProcessed, addUploaded, textPages } from "./helpers/processed";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const deps = { embedQuery: async (q: string) => embedText(q) };
const ask = (owner: string, q: string) => search(owner, q, deps);

let store: MemoryBlobStore;
const del = (docId: string) => DELETE(new Request("http://x", { method: "DELETE" }), { params: Promise.resolve({ docId }) });
const keysOf = (owner: string) => store.keys().filter((k) => k.startsWith(`u/${owner}/v/`));

beforeEach(() => {
  store = new MemoryBlobStore();
  setStore(store);
  auth.mockReset();
  auth.mockResolvedValue({ user: { id: A } });
});

describe("DELETE /api/documents/[docId]", () => {
  it("removes every blob of every version, and the catalog entry", async () => {
    const first = await addProcessed(store, A, textPages(["The notice period is 30 days."]));
    await addProcessed(store, A, textPages(["The notice period is 60 days."]), first.docId);
    expect(keysOf(A).length).toBeGreaterThanOrEqual(6);

    const res = await del(first.docId);
    expect(res.status).toBe(200);
    expect(keysOf(A)).toEqual([]);
    expect((await readCatalog(A)).catalog.documents).toEqual([]);
  });

  it("search no longer returns the deleted text, and the PDF route no longer serves the file", async () => {
    const { docId, versionId } = await addProcessed(store, A, textPages(["The security deposit is 2,500 pounds."]));
    expect((await ask(A, "What is the security deposit?")).passages.length).toBeGreaterThan(0);
    await del(docId);
    const after = await ask(A, "What is the security deposit?");
    expect(after.passages).toEqual([]);
    expect(after.sufficient).toBe(false);
    const file = await getFile(new Request("http://x"), { params: Promise.resolve({ versionId }) });
    expect(file.status).toBe(404);
  });

  it("deletes only the named document", async () => {
    const keep = await addProcessed(store, A, textPages(["Rent is due monthly."]));
    const gone = await addProcessed(store, A, textPages(["Pets are not allowed."]));
    await del(gone.docId);
    const { catalog } = await readCatalog(A);
    expect(catalog.documents.map((d) => d.id)).toEqual([keep.docId]);
    expect((await ask(A, "When is rent due?")).passages.length).toBeGreaterThan(0);
  });

  it("another user cannot delete it: 404, and nothing changes", async () => {
    const { docId } = await addProcessed(store, A, textPages(["Alice's private text."]));
    const before = keysOf(A);
    auth.mockResolvedValue({ user: { id: B } });
    expect((await del(docId)).status).toBe(404);
    expect(keysOf(A)).toEqual(before);
    expect((await readCatalog(A)).catalog.documents).toHaveLength(1);
  });

  it("is 401 without a session, 404 for a bad or unknown id, 404 the second time", async () => {
    auth.mockResolvedValueOnce(null);
    expect((await del(crypto.randomUUID())).status).toBe(401);
    expect((await del("../x")).status).toBe(404);
    expect((await del(crypto.randomUUID())).status).toBe(404);
    const { docId } = await addProcessed(store, A, textPages(["Some text here."]));
    expect((await del(docId)).status).toBe(200);
    expect((await del(docId)).status).toBe(404);
  });

  it("deletes a document that is still processing, and later steps cannot bring it back", async () => {
    const { docId, versionId } = await addUploaded(store, A, textPages(["Half processed text."]));
    await del(docId);
    await expect(runStep(A, versionId, { embed: fakeEmbed })).rejects.toThrow();
    expect(keysOf(A)).toEqual([]);
  });

  it("a delete that stops half way hides the document at once and is finished by the next read", async () => {
    const { docId, versionId } = await addProcessed(store, A, textPages(["The security deposit is 2,500 pounds."]));
    const spy = vi.spyOn(store, "del").mockRejectedValueOnce(new Error("storage down"));
    expect((await del(docId)).status).toBe(500);
    spy.mockRestore();

    // Blobs are still there, but the document is hidden everywhere.
    expect(keysOf(A).length).toBeGreaterThan(0);
    expect((await ask(A, "What is the security deposit?")).passages).toEqual([]);
    expect((await getFile(new Request("http://x"), { params: Promise.resolve({ versionId }) })).status).toBe(404);
    expect((await (await listDocs()).json()).documents).toEqual([]); // the list read also finishes the job

    expect(keysOf(A)).toEqual([]);
    expect((await readCatalog(A)).catalog.documents).toEqual([]);
  });

  it("purgeDeleting does nothing when there is nothing to delete", async () => {
    const { docId } = await addProcessed(store, A, textPages(["Keep me."]));
    await purgeDeleting(A);
    expect((await readCatalog(A)).catalog.documents.map((d) => d.id)).toEqual([docId]);
  });
});

describe("versioning", () => {
  it("a new ready version supersedes the old one in search", async () => {
    const first = await addProcessed(store, A, textPages(["The notice period is 30 days."]));
    await addProcessed(store, A, textPages(["The notice period is 60 days."]), first.docId);
    const texts = (await ask(A, "What is the notice period?")).passages.map((p) => p.chunk.text).join(" ");
    expect(texts).toContain("60 days");
    expect(texts).not.toContain("30 days");
  });

  it("a failed new version keeps the old version active and searchable", async () => {
    const first = await addProcessed(store, A, textPages(["The notice period is 30 days."]));
    const second = await addUploaded(store, A, textPages([]), first.docId); // a page with no text fails processing
    for (let i = 0; i < 5; i++) if ((await runStep(A, second.versionId, { embed: fakeEmbed })).done) break;

    const doc = (await readCatalog(A)).catalog.documents[0];
    expect(doc.versions.find((v) => v.id === second.versionId)?.status).toBe("failed");
    expect(activeVersion(doc)?.id).toBe(first.versionId);
    const found = await ask(A, "What is the notice period?");
    expect(found.passages[0].versionId).toBe(first.versionId);
  });

  it("citations pin the version they came from, even after a newer version exists", async () => {
    const first = await addProcessed(store, A, textPages(["The notice period is 30 days."]));
    const before = (await ask(A, "What is the notice period?")).passages[0];
    await addProcessed(store, A, textPages(["The notice period is 60 days."]), first.docId);
    expect(before).toMatchObject({ version: 1, versionId: first.versionId });
    // The old version's file stays available, so an old citation link still opens the same bytes.
    const res = await getFile(new Request("http://x"), { params: Promise.resolve({ versionId: first.versionId }) });
    expect(res.status).toBe(200);
  });
});
