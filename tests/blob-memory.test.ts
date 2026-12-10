import { describe, expect, it } from "vitest";
import { AlreadyExistsError, PreconditionFailedError } from "@/server/store/blob-types";
import { MemoryBlobStore } from "@/server/store/blob-memory";

const bytes = (s: string) => new TextEncoder().encode(s);

describe("MemoryBlobStore matches Vercel Blob semantics", () => {
  it("create fails if the path exists", async () => {
    const s = new MemoryBlobStore();
    await s.create("a", bytes("1"), "text/plain");
    await expect(s.create("a", bytes("2"), "text/plain")).rejects.toBeInstanceOf(AlreadyExistsError);
  });

  it("replace with ifMatch succeeds once, then fails on the old ETag", async () => {
    const s = new MemoryBlobStore();
    const e1 = await s.create("a", bytes("1"), "text/plain");
    const e2 = await s.replace("a", bytes("2"), "text/plain", e1);
    expect(e2).not.toBe(e1);
    await expect(s.replace("a", bytes("3"), "text/plain", e1)).rejects.toBeInstanceOf(PreconditionFailedError);
    expect(new TextDecoder().decode((await s.get("a"))!.data)).toBe("2");
  });

  it("returns null for missing paths and deletes quietly", async () => {
    const s = new MemoryBlobStore();
    expect(await s.get("nope")).toBeNull();
    expect(await s.head("nope")).toBeNull();
    await s.del(["nope"]);
    await s.create("a", bytes("x"), "text/plain");
    expect(await s.head("a")).toEqual({ size: 1 });
    await s.del(["a"]);
    expect(s.keys()).toEqual([]);
  });
});
