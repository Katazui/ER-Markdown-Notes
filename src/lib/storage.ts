/** IndexedDB name unchanged so existing installs keep their notes. */
const DB_NAME = "even-notes";
const DB_VERSION = 1;
const STORE = "notes";

export interface NoteRecord {
  id: string;
  title: string;
  markdown: string;
  updatedAt: number;
}

function openRequest(db: IDBDatabase): void {
  if (!db.objectStoreNames.contains(STORE)) {
    db.createObjectStore(STORE, { keyPath: "id" });
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB open failed"));
    req.onsuccess = () => resolve(req.result);
    req.onupgradeneeded = () => {
      const db = req.result;
      openRequest(db);
    };
  });
}

export async function listNotesSorted(): Promise<NoteRecord[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const os = tx.objectStore(STORE);
    const req = os.getAll();
    req.onerror = () => reject(req.error ?? new Error("getAll failed"));
    req.onsuccess = () => {
      const rows = (req.result as NoteRecord[]) ?? [];
      rows.sort((a, b) => b.updatedAt - a.updatedAt);
      resolve(rows);
    };
  });
}

export async function getNote(id: string): Promise<NoteRecord | undefined> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).get(id);
    req.onerror = () => reject(req.error ?? new Error("get failed"));
    req.onsuccess = () => resolve(req.result as NoteRecord | undefined);
  });
}

export async function putNote(record: NoteRecord): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.onerror = () => reject(tx.error ?? new Error("put transaction failed"));
    tx.oncomplete = () => resolve();
    tx.objectStore(STORE).put(record);
  });
}

export async function deleteNote(id: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    const req = tx.objectStore(STORE).delete(id);
    req.onerror = () =>
      reject(req.error ?? new Error("delete request failed"));
    tx.onerror = () =>
      reject(tx.error ?? new Error("delete transaction failed"));
    tx.oncomplete = () => resolve();
  });
}

export function newNoteId(): string {
  return crypto.randomUUID();
}
