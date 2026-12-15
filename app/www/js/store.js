// Almacenamiento local (IndexedDB) para trabajar sin señal.
const DB_NAME = "hemco-paros";
const STORE = "kv";
let dbp;

function open() {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const r = indexedDB.open(DB_NAME, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  }
  return dbp;
}

async function tx(mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(req && req.result);
    t.onerror = () => reject(t.error);
  });
}

export const get = (k) => tx("readonly", (s) => s.get(k));
export const set = (k, v) => tx("readwrite", (s) => s.put(v, k));
export const del = (k) => tx("readwrite", (s) => s.delete(k));
