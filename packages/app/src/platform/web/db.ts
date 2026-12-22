/**
 * The IndexedDB layout v1 created, kept as is because it holds the only copy of web users'
 * documents: database "markdown-os-web" version 1, one store "files" keyed by "path".
 */
export const DB_NAME = "markdown-os-web";
export const DB_VERSION = 1;
export const STORE = "files";

/** A stored document. Fields this version does not know are kept on rewrite. */
export interface FileRecord {
  path: string;
  content: string;
  /** ISO-8601 time of the last write. Doubles as the revision. */
  updatedAt: string;
  storageStatus: string;
  readOnly: boolean;
  [field: string]: unknown;
}

export function openDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) {
        request.result.createObjectStore(STORE, { keyPath: "path" });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      // Another tab upgrading the database must not be blocked by this connection.
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  });
}

/**
 * Runs `body` in one transaction and resolves with what its returned getter gives once the
 * transaction has committed. `fail` aborts the transaction and rejects with `error`.
 */
export function transact<T>(
  db: IDBDatabase,
  mode: IDBTransactionMode,
  body: (store: IDBObjectStore, fail: (error: Error) => void) => () => T,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, mode);
    let failure: Error | null = null;
    const fail = (error: Error) => {
      failure = error;
      transaction.abort();
    };
    const result = body(transaction.objectStore(STORE), fail);
    transaction.oncomplete = () => resolve(result());
    transaction.onabort = () => reject(failure ?? transaction.error);
  });
}

/** A revision later than `previous`, even when the clock has not moved. */
export function nextRevision(previous: string | undefined): string {
  const now = new Date();
  const last = previous ? Date.parse(previous) : Number.NaN;
  return now.getTime() > last || Number.isNaN(last)
    ? now.toISOString()
    : new Date(last + 1).toISOString();
}
