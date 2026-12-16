// Drafts and disposable geometry caches have separate, existing databases.
// Resolve writes only after the transaction (including any eviction) commits.
export function objectStore(name: string, table: string, keyPath: string) {
  return <T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>) =>
    new Promise<T>((resolve, reject) => {
      const open = indexedDB.open(name, 1);
      open.onupgradeneeded = () => open.result.createObjectStore(table, { keyPath });
      open.onerror = () => reject(open.error);
      open.onblocked = () => {
        open.onsuccess = () => open.result.close();
        reject(new Error('本地存储暂时被占用'));
      };
      open.onsuccess = () => {
        const db = open.result;
        try {
          const tx = db.transaction(table, mode);
          tx.onabort = () => reject(tx.error);
          const request = run(tx.objectStore(table));
          tx.oncomplete = () => resolve(request.result);
        } catch (error) {
          reject(error);
        } finally {
          db.close();
        }
      };
    });
}
