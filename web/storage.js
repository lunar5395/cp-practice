// Saves progress in the browser's IndexedDB database. Its other storage is
// too small for the Codeforces problem list.
import { UserError } from './src/errors.js';

const UNAVAILABLE = 'This browser does not let this site save anything. Private windows sometimes block it.';

function openDatabase() {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) return reject(new UserError(UNAVAILABLE));
    const req = indexedDB.open('cp-practice', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('files');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(new UserError(UNAVAILABLE));
    req.onblocked = () => reject(new UserError('Close the app’s other tabs, then reload.'));
  });
}

export async function openStore() {
  const db = await openDatabase();
  const run = (mode, fn) => new Promise((resolve, reject) => {
    const tx = db.transaction('files', mode);
    const req = fn(tx.objectStore('files'));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error?.name === 'QuotaExceededError'
      ? new UserError('Your browser is out of storage space for this site, so this was not saved.')
      : tx.error);
  });
  return {
    read: async (name) => (await run('readonly', (s) => s.get(name))) ?? null,
    write: (name, value) => run('readwrite', (s) => s.put(value, name)),
  };
}
