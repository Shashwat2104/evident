// The only place that opens IndexedDB. Everything else uses src/client/library.ts.

const NAME = "evident";
export const STORES = ["docs", "files", "chunks", "vectors"] as const;
export type StoreName = (typeof STORES)[number];

let opening: Promise<IDBDatabase> | undefined;

function open(): Promise<IDBDatabase> {
  return (opening ??= new Promise((resolve, reject) => {
    const r = indexedDB.open(NAME, 1);
    r.onupgradeneeded = () => {
      for (const s of STORES) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s);
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => {
      opening = undefined;
      reject(r.error ?? new Error("Browser storage is not available."));
    };
  }));
}

const wrap = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

export type Tx = {
  get<T>(store: StoreName, key: string): Promise<T | undefined>;
  put(store: StoreName, key: string, value: unknown): Promise<void>;
  del(store: StoreName, key: string): Promise<void>;
  all<T>(store: StoreName): Promise<T[]>;
  keys(store: StoreName): Promise<string[]>;
  clear(store: StoreName): Promise<void>;
};

/**
 * Runs `fn` in one transaction, so its reads and writes are atomic. Inside `fn`, await only the Tx methods:
 * any other await lets the browser close the transaction.
 */
export async function run<T>(stores: readonly StoreName[], mode: IDBTransactionMode, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const db = await open();
  const t = db.transaction([...stores], mode);
  const done = new Promise<void>((resolve, reject) => {
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error ?? new Error("Browser storage write was cancelled."));
  });
  const tx: Tx = {
    get: (s, k) => wrap(t.objectStore(s).get(k)),
    put: async (s, k, v) => void (await wrap(t.objectStore(s).put(v, k))),
    del: async (s, k) => void (await wrap(t.objectStore(s).delete(k))),
    all: (s) => wrap(t.objectStore(s).getAll()),
    keys: async (s) => (await wrap(t.objectStore(s).getAllKeys())).map(String),
    clear: async (s) => void (await wrap(t.objectStore(s).clear())),
  };
  try {
    const result = await fn(tx);
    await done;
    return result;
  } catch (e) {
    try {
      t.abort();
    } catch {
      /* already finished */
    }
    await done.catch(() => undefined);
    throw e;
  }
}

/** Tests only: closes the connection so a test can delete the whole database. */
export function resetConnection(): void {
  void opening?.then((db) => db.close());
  opening = undefined;
}
