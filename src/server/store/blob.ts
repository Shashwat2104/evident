import { BlobError, BlobPreconditionFailedError, del, get, head, put } from "@vercel/blob";
import { MemoryBlobStore } from "./blob-memory";
import { AlreadyExistsError, PreconditionFailedError } from "./blob-types";
import type { BlobStore, Stored } from "./blob-types";

export * from "./blob-types";

class VercelBlobStore implements BlobStore {
  async get(path: string): Promise<Stored | null> {
    // useCache:false = read the latest bytes, never a stale CDN copy.
    const r = await get(path, { access: "private", useCache: false });
    if (!r || r.statusCode !== 200) return null;
    return { data: new Uint8Array(await new Response(r.stream).arrayBuffer()), etag: r.blob.etag };
  }

  async create(path: string, data: Uint8Array, contentType: string): Promise<string> {
    try {
      const r = await put(path, Buffer.from(data), { access: "private", allowOverwrite: false, contentType });
      return r.etag;
    } catch (e) {
      // The SDK has no dedicated class for "already exists", so check the object itself.
      if (e instanceof BlobError && (await this.head(path))) throw new AlreadyExistsError(path);
      throw e;
    }
  }

  async replace(path: string, data: Uint8Array, contentType: string, ifMatch?: string): Promise<string> {
    try {
      const r = await put(path, Buffer.from(data), { access: "private", allowOverwrite: true, contentType, ifMatch });
      return r.etag;
    } catch (e) {
      if (e instanceof BlobPreconditionFailedError) throw new PreconditionFailedError(path);
      throw e;
    }
  }

  async head(path: string): Promise<{ size: number } | null> {
    try {
      const r = await head(path);
      return { size: r.size };
    } catch (e) {
      if (e instanceof Error && e.name === "BlobNotFoundError") return null;
      throw e;
    }
  }

  async del(paths: string[]): Promise<void> {
    if (paths.length) await del(paths);
  }
}

let current: BlobStore | undefined;

export function getStore(): BlobStore {
  if (current) return current;
  if (process.env.EVIDENT_STORE === "memory") {
    if (process.env.NODE_ENV === "production") throw new Error("EVIDENT_STORE=memory is not allowed in production");
    console.warn("[evident] Using the in-memory store. Data is lost on restart.");
    return (current = new MemoryBlobStore());
  }
  if (!process.env.BLOB_READ_WRITE_TOKEN) throw new Error("BLOB_READ_WRITE_TOKEN is not set");
  return (current = new VercelBlobStore());
}

/** Tests only. */
export function setStore(store: BlobStore | undefined): void {
  current = store;
}
