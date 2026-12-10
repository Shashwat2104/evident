import { createHash } from "node:crypto";
import { AlreadyExistsError, PreconditionFailedError } from "./blob-types";
import type { BlobStore, Stored } from "./blob-types";

/** In-memory store with the same create / ETag semantics as Vercel Blob. For tests and `EVIDENT_STORE=memory`. */
export class MemoryBlobStore implements BlobStore {
  private objects = new Map<string, Stored>();

  private etagOf(data: Uint8Array): string {
    return `"${createHash("sha1").update(data).digest("hex")}-${this.objects.size}-${Math.random().toString(36).slice(2)}"`;
  }

  async get(path: string): Promise<Stored | null> {
    const o = this.objects.get(path);
    return o ? { data: new Uint8Array(o.data), etag: o.etag } : null;
  }

  // contentType is ignored: the fake stores bytes only.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async create(path: string, data: Uint8Array, _contentType?: string): Promise<string> {
    if (this.objects.has(path)) throw new AlreadyExistsError(path);
    const etag = this.etagOf(data);
    this.objects.set(path, { data: new Uint8Array(data), etag });
    return etag;
  }

  async replace(path: string, data: Uint8Array, _contentType?: string, ifMatch?: string): Promise<string> {
    const o = this.objects.get(path);
    if (ifMatch !== undefined && o?.etag !== ifMatch) throw new PreconditionFailedError(path);
    const etag = this.etagOf(data);
    this.objects.set(path, { data: new Uint8Array(data), etag });
    return etag;
  }

  async head(path: string): Promise<{ size: number } | null> {
    const o = this.objects.get(path);
    return o ? { size: o.data.byteLength } : null;
  }

  async del(paths: string[]): Promise<void> {
    for (const p of paths) this.objects.delete(p);
  }

  /** Test helper: every stored path. */
  keys(): string[] {
    return [...this.objects.keys()];
  }
}
