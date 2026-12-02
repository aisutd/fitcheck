// Safari allows localStorage only about 5 MB, roughly 20 clothing photos. IndexedDB allows far more.
const DATABASE = 'fitcheck';
const STORE = 'records';

function open() {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) { reject(new Error('IndexedDB is not available.')); return; }
    const request = globalThis.indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function run(mode, action) {
  const database = await open();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE, mode);
      const request = action(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error || new Error('Storage is full.'));
    });
  } finally { database.close(); }
}

export const readLarge = async (key) => (await run('readonly', (store) => store.get(key))) ?? null;
export const writeLarge = (key, value) => run('readwrite', (store) => store.put(value, key));
export const removeLarge = (key) => run('readwrite', (store) => store.delete(key));
