import { request, transaction } from '../services/storage/idb';
import type { Thread, Turn } from './chatTypes';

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
      await access(owner, 'readwrite', async store => {
        // The dialog may have been reopened while a stopped transaction was
        // settling. Never restore a pending result over its final receipt.
        const unresolved = snapshot.turns.filter(turn => turn.status === 'stopped'
          && turn.receipts.some(r => r.evidence.operation?.status === 'unknown'));
        if (unresolved.length) {
          const prior = await request<{ thread: Thread } | undefined>(store.get([owner, snapshot.id]));
          for (const turn of unresolved) {
            const old = prior?.thread.turns.find(row => row.id === turn.id);
            if (old?.status === 'stopped' && !old.receipts.some(r => r.evidence.operation?.status === 'pending'))
              turn.receipts = old.receipts;
          }
        }
        await request(store.put({ owner, thread: snapshot }));
      });
    },
    // An in-flight transaction can finish after stop, switching threads or closing
    // the dialog. Patch only its original turn. Never resurrect a cleared thread.
    async finishStopped(threadId: string, turn: Turn) {
      await access(owner, 'readwrite', async store => {
        const row = await request<{ thread: Thread } | undefined>(store.get([owner, threadId]));
        const old = row?.thread.turns.find(item => item.id === turn.id);
        if (!row || old?.status !== 'stopped') return;
        old.receipts = turn.receipts;
        await request(store.put(row));
      });
    },
    remove(id: string) {
      return access(owner, 'readwrite', store => request(store.delete([owner, id])));
    },
  };
}
