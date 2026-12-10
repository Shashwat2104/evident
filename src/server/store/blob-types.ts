export class AlreadyExistsError extends Error {
  constructor(path: string) {
    super(`Object already exists: ${path}`);
  }
}
export class PreconditionFailedError extends Error {
  constructor(path: string) {
    super(`ETag mismatch: ${path}`);
  }
}

export type Stored = { data: Uint8Array; etag: string };

/** Minimal private object store. Every method takes a full path; callers live in src/server/store/. */
export interface BlobStore {
  get(path: string): Promise<Stored | null>;
  /** Create only if absent. Throws AlreadyExistsError. Returns the new ETag. */
  create(path: string, data: Uint8Array, contentType: string): Promise<string>;
  /** Overwrite. With ifMatch, only if the ETag still matches (else PreconditionFailedError). Returns the new ETag. */
  replace(path: string, data: Uint8Array, contentType: string, ifMatch?: string): Promise<string>;
  head(path: string): Promise<{ size: number } | null>;
  /** Deleting a missing path is not an error. */
  del(paths: string[]): Promise<void>;
}
