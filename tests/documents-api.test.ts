import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.fn();
vi.mock("@/auth", () => ({ auth: () => auth() }));

import { GET, POST } from "@/app/api/documents/route";
import { setStore } from "@/server/store/blob";
import { MemoryBlobStore } from "@/server/store/blob-memory";
import { filePath } from "@/server/store/paths";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const enc = new TextEncoder();
const pdf = (text = "hello") => enc.encode(`%PDF-1.7\n${text}\n%%EOF`);

let store: MemoryBlobStore;
const signInAs = (id: string | null) => auth.mockResolvedValue(id ? { user: { id } } : null);

/** Simulates the browser's direct upload, then calls the register route. */
async function upload(owner: string, data: Uint8Array, opts: { docId?: string; name?: string } = {}) {
  const versionId = crypto.randomUUID();
  await store.create(filePath(owner, versionId), data, "application/pdf");
  signInAs(owner);
  const res = await POST(
    new Request("http://x/api/documents", {
      method: "POST",
      body: JSON.stringify({ versionId, docId: opts.docId, name: opts.name ?? "file.pdf" }),
    }),
  );
  return { res, versionId, body: await res.json() };
}

beforeEach(() => {
  store = new MemoryBlobStore();
  setStore(store);
  auth.mockReset();
});
afterEach(() => {
  delete process.env.MAX_UPLOAD_MB;
});

describe("documents API", () => {
  it("returns 401 for GET and POST without a session", async () => {
    signInAs(null);
    expect((await GET()).status).toBe(401);
    expect((await POST(new Request("http://x", { method: "POST", body: "{}" }))).status).toBe(401);
  });

  it("registers an uploaded PDF and lists it", async () => {
    const { res, body } = await upload(A, pdf());
    expect(res.status).toBe(201);
    expect(body.n).toBe(1);
    signInAs(A);
    const list = await (await GET()).json();
    expect(list.documents).toHaveLength(1);
    expect(list.documents[0].versions[0].status).toBe("uploaded");
    expect(JSON.stringify(list)).not.toContain("sha256"); // internals are not exposed
  });

  it("rejects bad input with 400", async () => {
    signInAs(A);
    for (const body of ["not json", "{}", JSON.stringify({ versionId: "nope", name: "x" })]) {
      expect((await POST(new Request("http://x", { method: "POST", body }))).status).toBe(400);
    }
  });

  it("returns 404 when no file was uploaded for that version id", async () => {
    signInAs(A);
    const res = await POST(new Request("http://x", { method: "POST", body: JSON.stringify({ versionId: crypto.randomUUID(), name: "x" }) }));
    expect(res.status).toBe(404);
  });

  it("rejects a non-PDF with 415 and deletes the blob", async () => {
    const { res, versionId } = await upload(A, enc.encode("just text, not a pdf"));
    expect(res.status).toBe(415);
    expect(await store.head(filePath(A, versionId))).toBeNull();
  });

  it("rejects a file over the size limit with 413 and deletes the blob", async () => {
    process.env.MAX_UPLOAD_MB = "1";
    const big = new Uint8Array(1024 * 1024 + 10);
    big.set(enc.encode("%PDF-1.7"));
    const { res, versionId } = await upload(A, big);
    expect(res.status).toBe(413);
    expect(await store.head(filePath(A, versionId))).toBeNull();
  });

  it("adds a new version to a document and skips an identical file", async () => {
    const first = await upload(A, pdf("one"));
    const docId = first.body.docId;
    const second = await upload(A, pdf("two"), { docId });
    expect(second.res.status).toBe(201);
    expect(second.body.n).toBe(2);

    const dup = await upload(A, pdf("two"), { docId });
    expect(dup.res.status).toBe(200);
    expect(dup.body.duplicate).toBe(true);
    expect(await store.head(filePath(A, dup.versionId))).toBeNull(); // the extra copy is removed
    signInAs(A);
    expect((await (await GET()).json()).documents[0].versions).toHaveLength(2);
  });

  it("does not delete the blob when the same version id is registered twice", async () => {
    const first = await upload(A, pdf());
    signInAs(A);
    const again = await POST(new Request("http://x", { method: "POST", body: JSON.stringify({ versionId: first.versionId, name: "x" }) }));
    expect(again.status).toBe(409);
    expect(await store.head(filePath(A, first.versionId))).not.toBeNull();
  });
});

describe("isolation between users", () => {
  it("user B sees nothing of user A's documents", async () => {
    await upload(A, pdf());
    signInAs(B);
    expect((await (await GET()).json()).documents).toEqual([]);
  });

  it("user B cannot add a version to user A's document by guessing its id", async () => {
    const a = await upload(A, pdf());
    const b = await upload(B, pdf("b file"), { docId: a.body.docId });
    expect(b.res.status).toBe(404);
    signInAs(A);
    expect((await (await GET()).json()).documents[0].versions).toHaveLength(1);
    expect(await store.head(filePath(A, a.versionId))).not.toBeNull(); // A's file is untouched
  });

  it("user B cannot register a file that sits in A's folder, even with A's version id", async () => {
    const a = await upload(A, pdf());
    signInAs(B);
    // B sends A's versionId. The server looks only in B's own folder, so nothing is found.
    const res = await POST(new Request("http://x", { method: "POST", body: JSON.stringify({ versionId: a.versionId, name: "stolen" }) }));
    expect(res.status).toBe(404);
    expect(await store.head(filePath(A, a.versionId))).not.toBeNull();
    expect(store.keys().filter((k) => k.startsWith(`u/${B}/`))).toEqual([]);
  });

  it("keeps all of each user's objects under their own prefix", async () => {
    await upload(A, pdf("a"));
    await upload(B, pdf("b"));
    for (const k of store.keys()) expect(k.startsWith(`u/${A}/`) || k.startsWith(`u/${B}/`)).toBe(true);
  });
});
