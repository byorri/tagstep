// Small IndexedDB store for what must survive a reload or a dropped connection:
// drafts of day pages and images that could not be uploaded yet.

export type Draft = {
  date: string;
  baseRevision: number; // server revision the draft was edited on
  doc: unknown[];
  meta: Record<string, unknown>;
  dirty: boolean; // true = not yet confirmed by the server
  changedAt: number;
  format?: number; // DOC_FORMAT of the app that wrote it; missing = written by 0.3 or older
};

export type PendingUpload = { name: string; blob: Blob; type: string; createdAt: number };

const DB_NAME = 'lernpilot';
let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('drafts')) db.createObjectStore('drafts', { keyPath: 'date' });
        if (!db.objectStoreNames.contains('uploads')) db.createObjectStore('uploads', { keyPath: 'name' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function run<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        // strict: complete only once it is on the disk, not just handed to the system; "saved on this device" is a promise
        const tx = db.transaction(store, mode, mode === 'readwrite' ? { durability: 'strict' } : undefined);
        const r = fn(tx.objectStore(store));
        tx.oncomplete = () => resolve(r.result);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      }),
  );
}

export const drafts = {
  get: (date: string) => run<Draft | undefined>('drafts', 'readonly', (s) => s.get(date)),
  put: (d: Draft) => run('drafts', 'readwrite', (s) => s.put(d)),
  remove: (date: string) => run('drafts', 'readwrite', (s) => s.delete(date)),
  all: () => run<Draft[]>('drafts', 'readonly', (s) => s.getAll()),
};

export const uploads = {
  put: (u: PendingUpload) => run('uploads', 'readwrite', (s) => s.put(u)),
  remove: (name: string) => run('uploads', 'readwrite', (s) => s.delete(name)),
  all: () => run<PendingUpload[]>('uploads', 'readonly', (s) => s.getAll()),
};

export async function requestPersistentStorage(): Promise<boolean> {
  try {
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}
