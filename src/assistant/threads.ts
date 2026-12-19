import { request, transaction } from '../services/storage/idb';
import type { Thread } from './chatTypes';

export type AssistantScope = { saveId: string; createdAt: string; instance?: string } | null;

const databaseName = 'heijinwangchao-assistant';
const storeName = 'threads';
const pending = new Map<string, Promise<unknown>>();

// Opening the dialog again can create a second handle before the first has finished saving.
// Order reads, writes and removals for this owner only. Never wait on a model inside a transaction.
async function access<T>(owner: string, mode: IDBTransactionMode, work: (store: IDBObjectStore) => Promise<T>) {
  const previous = pending.get(owner) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(async () => {
    const open = indexedDB.open(databaseName, 1);
    open.onupgradeneeded = () => {
      const store = open.result.createObjectStore(storeName, { keyPath: ['owner', 'thread.id'] });
      store.createIndex('owner', 'owner');
    };
    const db = await request(open);
    db.onversionchange = () => db.close();
    try {
      return await transaction(db, [storeName], mode, tx => work(tx.objectStore(storeName)));
    } finally {
      db.close();
    }
  });
  pending.set(owner, next);
  try {
    return await next;
  } finally {
    if (pending.get(owner) === next) pending.delete(owner);
  }
}

export function createThreads(scope: AssistantScope) {
  const owner = JSON.stringify(scope && [scope.saveId, scope.createdAt, scope.instance ?? null]);
  return {
    list() {
      return access(owner, 'readonly', async store => {
        const rows = await request<{ thread: Thread }[]>(store.index('owner').getAll(owner));
        return rows.map(row => row.thread).sort((a, b) => b.updatedAt - a.updatedAt);
      });
    },
    async save(thread: Thread) {
      const snapshot = structuredClone(thread);
      await access(owner, 'readwrite', store => request(store.put({ owner, thread: snapshot })));
    },
    remove(id: string) {
      return access(owner, 'readwrite', store => request(store.delete([owner, id])));
    },
  };
}
