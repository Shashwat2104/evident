import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.fn();
vi.mock("@/auth", () => ({ auth: () => auth() }));

const embedDocuments = vi.fn();
vi.mock("@/server/ai/gemini", () => ({ embedDocuments: (t: string[]) => embedDocuments(t) }));

import { POST } from "@/app/api/versions/[versionId]/process/route";
import { ConfigError } from "@/server/ai/config";
import { resetRateLimits } from "@/server/rate-limit";
import { setStore } from "@/server/store/blob";
import { MemoryBlobStore } from "@/server/store/blob-memory";
import { fakeEmbed } from "./helpers/fake-embedder";
import { addUploaded, textPages } from "./helpers/processed";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

let store: MemoryBlobStore;
const call = (versionId: string) =>
  POST(new Request("http://x", { method: "POST" }), { params: Promise.resolve({ versionId }) });

beforeEach(() => {
  store = new MemoryBlobStore();
  setStore(store);
  resetRateLimits();
  auth.mockReset();
  embedDocuments.mockReset();
  embedDocuments.mockImplementation(fakeEmbed);
});

describe("process route", () => {
  it("returns 401 without a session", async () => {
    auth.mockResolvedValue(null);
    expect((await call(crypto.randomUUID())).status).toBe(401);
  });

  it("returns 404 for ids that are not UUIDs", async () => {
    auth.mockResolvedValue({ user: { id: A } });
    expect((await call("../../etc")).status).toBe(404);
  });

  it("returns 404 for another user's version and does not touch it", async () => {
    const { versionId } = await addUploaded(store, A, textPages(["Alice's text."]));
    auth.mockResolvedValue({ user: { id: B } });
    expect((await call(versionId)).status).toBe(404);
    expect(embedDocuments).not.toHaveBeenCalled();
  });

  it("processes a version until it is ready", async () => {
    const { versionId } = await addUploaded(store, A, textPages(["The security deposit is 2,500 pounds."]));
    auth.mockResolvedValue({ user: { id: A } });
    let body = { status: "", done: false };
    for (let i = 0; i < 10 && !body.done; i++) {
      const res = await call(versionId);
      expect(res.status).toBe(200);
      body = await res.json();
    }
    expect(body).toMatchObject({ status: "ready", done: true });
  });

  it("returns 503 without leaking details when the AI is not configured", async () => {
    const { versionId } = await addUploaded(store, A, textPages(["Some text."]));
    auth.mockResolvedValue({ user: { id: A } });
    embedDocuments.mockRejectedValue(new ConfigError("GEMINI_API_KEY is not set"));
    const res = await call(versionId);
    expect(res.status).toBe(503);
    expect(JSON.stringify(await res.json())).not.toContain("GEMINI_API_KEY");
  });

  it("returns a generic 500 for unexpected errors, without the error text", async () => {
    const { versionId } = await addUploaded(store, A, textPages(["Some text."]));
    auth.mockResolvedValue({ user: { id: A } });
    embedDocuments.mockRejectedValue(new Error("secret document text leaked here"));
    const res = await call(versionId);
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("secret");
  });

  it("reports waiting for quota as a normal, not-done answer", async () => {
    const { QuotaError } = await import("@/server/ai/errors");
    const { versionId } = await addUploaded(store, A, textPages(["Some text."]));
    auth.mockResolvedValue({ user: { id: A } });
    embedDocuments.mockRejectedValue(new QuotaError());
    const res = await call(versionId);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ done: false });
  });
});
