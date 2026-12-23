const DB_NAME = "d1-notes";
const DB_VERSION = 1;

export interface CachedNote {
  id: string;
  collectionId: string;
  title: string;
  markdown: string;
  tags: string[];
  shortSlug: string | null;
  isPublic: boolean;
  updatedAt: number;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("notes")) db.createObjectStore("notes", { keyPath: "id" });
      if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withStore<T>(store: string, mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const objectStore = tx.objectStore(store);
    const request = fn(objectStore);
    tx.oncomplete = () => resolve((request ? request.result : undefined) as T);
    tx.onerror = () => reject(tx.error);
    if (request) {
      request.onerror = () => reject(request.error);
    }
  });
}

export async function cacheNotes(notes: CachedNote[]): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("notes", "readwrite");
    const store = tx.objectStore("notes");
    store.clear();
    for (const note of notes) store.put(note);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function readCachedNotes(): Promise<CachedNote[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("notes", "readonly");
    const request = tx.objectStore("notes").getAll();
    request.onsuccess = () => resolve((request.result as CachedNote[]) ?? []);
    request.onerror = () => reject(request.error);
  });
}

export async function kvSet(key: string, value: unknown): Promise<void> {
  await withStore("kv", "readwrite", (store) => store.put(value, key));
}

export async function kvGet<T>(key: string): Promise<T | undefined> {
  return withStore<T>("kv", "readonly", (store) => store.get(key));
}

export async function kvDelete(key: string): Promise<void> {
  await withStore("kv", "readwrite", (store) => store.delete(key));
}
