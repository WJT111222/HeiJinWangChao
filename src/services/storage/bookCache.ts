import type { BookPost, bookRefreshScope } from '../../domain/blackbook';
import { requireData } from '../../domain/common';
import { request, transaction } from './idb';

export const bookStore = 'phoneBookPosts';
const storageKey = (key: string): IDBValidKey => [JSON.parse(key)[0], key];
export interface CachedPost {
  post: BookPost;
  liked: string[];
}
type RefreshScope = ReturnType<typeof bookRefreshScope>;
interface LegacyRefreshedBook {
  id: string;
  version: string;
  posts: CachedPost[];
}
export interface RefreshedPost extends CachedPost {
  batchId: string;
  index: number;
  instance: string | null;
}
const refreshKey = (saveId: string) => [saveId, 'manual-refresh'];
const refreshLimit = 30;

async function readRefreshHistory(store: IDBObjectStore, saveId: string): Promise<RefreshedPost[]> {
  const saved = await request<RefreshedPost[] | LegacyRefreshedBook | undefined>(store.get(refreshKey(saveId)));
  if (!saved || Array.isArray(saved)) return saved ?? [];
  // The former version tuple stored the instance in its second slot. Keep each
  // original index so the first append or like can persist the converted batch.
  const [, instance] = JSON.parse(saved.version) as [string, string | null];
  return saved.posts.map((entry, index) => ({ ...entry, index, batchId: saved.id, instance }));
}

export function visibleRefreshedPosts(posts: readonly RefreshedPost[], { instance, worldClock }: Pick<RefreshScope, 'instance' | 'worldClock'>) {
  const now = Date.parse(worldClock);
  return posts.filter(entry => entry.instance === instance && Date.parse(entry.post.at) <= now);
}

function toggleLike(record: CachedPost, item: string) {
  record.liked = record.liked.includes(item)
    ? record.liked.filter((id) => id !== item)
    : [...record.liked, item];
}

export class BookCache {
  constructor(private db: IDBDatabase) {}

  async refreshed(saveId: string) {
    return transaction(this.db, [bookStore], 'readonly', tx => readRefreshHistory(tx.objectStore(bookStore), saveId));
  }

  async appendRefresh({ saveId, instance }: Pick<RefreshScope, 'saveId' | 'instance'>, posts: BookPost[], signal: AbortSignal) {
    const batchId = crypto.randomUUID();
    const batch: RefreshedPost[] = posts.map((post, index) => ({ batchId, index, instance, post, liked: [] }));
    return transaction(this.db, [bookStore], 'readwrite', async tx => {
      const store = tx.objectStore(bookStore);
      const previous = await readRefreshHistory(store, saveId);
      const entries = [...batch, ...previous].slice(0, refreshLimit);
      await request(store.put(entries, refreshKey(saveId)));
      return entries;
    }, signal);
  }

  async likeRefreshed(saveId: string, batchId: string, index: number, item: string) {
    return transaction(this.db, [bookStore], 'readwrite', async (tx) => {
      const store = tx.objectStore(bookStore);
      const entries = await readRefreshHistory(store, saveId);
      const entry = entries.find(post => post.batchId === batchId && post.index === index);
      requireData(entry, 'NOT_FOUND', '帖子缓存已失效');
      toggleLike(entry, item);
      await request(store.put(entries, refreshKey(saveId)));
      return entry;
    });
  }

  async read(keys: string[]) {
    return transaction(this.db, [bookStore], 'readonly', async (tx) => {
      const store = tx.objectStore(bookStore);
      return Object.fromEntries(
        (
          await Promise.all(
            keys.map(
              async (key) =>
                [key, await request<CachedPost | undefined>(store.get(storageKey(key)))] as const,
            ),
          )
        ).flatMap(([key, entry]) => (entry ? [[key, entry] as const] : [])),
      );
    });
  }
  async fill(entries: { key: string; post: BookPost }[], signal: AbortSignal) {
    await transaction(
      this.db,
      [bookStore],
      'readwrite',
      async (tx) => {
        const store = tx.objectStore(bookStore);
        for (const entry of entries)
          if (!(await request(store.getKey(storageKey(entry.key)))))
            await request(store.add({ post: entry.post, liked: [] }, storageKey(entry.key)));
      },
      signal,
    );
  }
  async like(key: string, item: string) {
    return transaction(this.db, [bookStore], 'readwrite', async (tx) => {
      const store = tx.objectStore(bookStore);
      const record: CachedPost | undefined = await request(store.get(storageKey(key)));
      requireData(record, 'NOT_FOUND', '帖子缓存已失效');
      toggleLike(record, item);
      await request(store.put(record, storageKey(key)));
      return record;
    });
  }
}
