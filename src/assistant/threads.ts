import { request, transaction } from '../services/storage/idb';
import type { CustomAssistant } from './character';
import type { Thread, Turn } from './chatTypes';

export type AssistantScope = { saveId: string; createdAt: string; instance?: string } | null;
export type AssistantProfileState = { custom?: CustomAssistant; active: boolean };

const databaseName = 'heijinwangchao-assistant';
const storeName = 'threads';
const profileOwner = 'profile';
const avatarOwner = 'avatar';
const pending = new Map<string, Promise<unknown>>();

// Opening the dialog again can create a second handle before the first has finished saving.
// Order reads, writes and removals for this owner only. Never wait on a model inside a transaction.
async function access<T>(owner: string | string[], mode: IDBTransactionMode, work: (store: IDBObjectStore) => Promise<T>) {
  const key = JSON.stringify(owner);
  const previous = pending.get(key) ?? Promise.resolve();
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
  pending.set(key, next);
  try {
    return await next;
  } finally {
    if (pending.get(key) === next) pending.delete(key);
  }
}

// The v1 key path is [owner, thread.id]. A reserved owner keeps the profile
// outside every history index lookup, without upgrading existing databases.
async function profile(store: IDBObjectStore): Promise<AssistantProfileState> {
  const row = await request<{ state: AssistantProfileState } | undefined>(store.index('owner').get(profileOwner));
  return row?.state ?? { active: false };
}

export function readAssistantProfile(known?: CustomAssistant) {
  return access(profileOwner, 'readonly', async store => {
    const state = await profile(store);
    if (!state.custom) return state;
    // A task checking its revision doesn't need to fetch the image again.
    if (known?.id === state.custom.id && known.revision === state.custom.revision)
      return { ...state, custom: known };
    const row = await request<{ bytes: ArrayBuffer; type: string } | undefined>(store.get([avatarOwner, state.custom.id]));
    if (row) state.custom.avatar = new Blob([row.bytes], { type: row.type });
    return state;
  });
}

export async function writeAssistantProfile(previous: AssistantProfileState, next: AssistantProfileState) {
  const { id, revision } = previous.custom ?? {};
  const active = previous.active;
  const avatar = next.custom?.avatar;
  const state = { active: next.active, custom: next.custom && { ...next.custom, avatar: undefined } };
  // WebKit private contexts may reject Blob values in IndexedDB. Convert before
  // opening the transaction and keep the bytes out of ordinary profile checks.
  const changed = avatar !== previous.custom?.avatar;
  const bytes = changed && avatar ? await avatar.arrayBuffer() : undefined;
  return access(profileOwner, 'readwrite', async store => {
    const current = await profile(store);
    if (current.custom?.id !== id || current.custom?.revision !== revision || current.active !== active ||
      (id !== undefined && state.custom && state.custom.id !== id))
      throw new Error('助手配置已在其他页面更改，请重新打开后再试。');
    if (state.custom) {
      const thread = { id: state.custom.id };
      await request(store.put({ owner: profileOwner, thread, state }));
      if (bytes && avatar) await request(store.put({ owner: avatarOwner, thread, bytes, type: avatar.type }));
      else if (changed) await request(store.delete([avatarOwner, thread.id]));
    } else if (id !== undefined) {
      // Every custom owner is [id, scopeString]. IDB sorts strings before
      // arrays, so this range covers all of its saves without loading any turns.
      await request(store.delete(IDBKeyRange.bound([[id]], [[id, []]])));
      await request(store.delete([avatarOwner, id]));
      await request(store.delete([profileOwner, id]));
    }
  });
}

export function createThreads(scope: AssistantScope, customId?: string) {
  const legacy = JSON.stringify(scope && [scope.saveId, scope.createdAt, scope.instance ?? null]);
  const owner = customId === undefined ? legacy : [customId, legacy];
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
        // A closed tab or a late stop handler must not recreate deleted history.
        // Check the profile key in the same transaction without reading the avatar.
        if (customId !== undefined && !await request(store.getKey([profileOwner, customId]))) return;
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
