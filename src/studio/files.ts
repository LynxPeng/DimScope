import type { Diagram } from './diagram.ts';
import { parseDiagram } from './diagram.ts';
declare global {
  interface Window {
    dimScope?: {
      chooseRepository(): Promise<string | null>;
      openDiagram(): Promise<string | null>;
      saveDiagram(title: string, data: string, format: string): Promise<boolean>;
    };
  }
}
export const desktop = window.dimScope;
type Draft = { id: string; updated: number; doc: Diagram };
let database: Promise<IDBDatabase> | undefined;
function db() {
  return (database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('dimscope-studio', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('drafts', { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }));
}
async function transaction<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>) {
  const database = await db();
  return new Promise<T>((resolve, reject) => {
    const tx = database.transaction('drafts', mode);
    const request = run(tx.objectStore('drafts'));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error);
  });
}
export const drafts = {
  async list(): Promise<Draft[]> {
    const result: Draft[] = await transaction('readonly', (s) => s.getAll());
    return result.sort((a, b) => b.updated - a.updated);
  },
  store: (id: string, doc: Diagram) => transaction('readwrite', (s) => s.put({ id, updated: Date.now(), doc })),
  forget: (id: string) => transaction('readwrite', (s) => s.delete(id)),
};
export async function openFile() {
  if (desktop) {
    const raw = await desktop.openDiagram();
    return raw === null ? null : parseDiagram(raw);
  }
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.dimscope,application/json';
  const file = await new Promise<File | undefined>((resolve) => {
    input.onchange = () => resolve(input.files?.[0]);
    input.oncancel = () => resolve(undefined);
    input.click();
  });
  return file ? parseDiagram(await file.text()) : null;
}
export async function saveFile(doc: Diagram, image?: string) {
  const data = image ?? JSON.stringify(doc, null, 2),
    format = image ? 'png' : 'dimscope';
  if (desktop) return desktop.saveDiagram(doc.title, data, format);
  const a = document.createElement('a');
  a.download = doc.title + '.' + format;
  a.href = image ?? URL.createObjectURL(new Blob([data], { type: 'application/json' }));
  a.click();
  if (!image) setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  return true;
}
