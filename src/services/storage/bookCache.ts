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
export interface RefreshedBook {
  id: string;
  version: string;
  posts: CachedPost[];
}
const refreshKey = (scope: RefreshScope) => [scope.saveId, 'manual-refresh'];

function toggleLike(record: CachedPost, item: string) {
  record.liked = record.liked.includes(item)
    ? record.liked.filter((id) => id !== item)
    : [...record.liked, item];
}

export class BookCache {
  constructor(private db: IDBDatabase) {}

  async refreshed(scope: RefreshScope) {
    return transaction(this.db, [bookStore], 'readonly', async (tx) => {
      const batch = await request<RefreshedBook | undefined>(tx.objectStore(bookStore).get(refreshKey(scope)));
      return batch?.version === scope.version ? batch : undefined;
    });
  }

  async replaceRefresh(scope: RefreshScope, posts: BookPost[], signal: AbortSignal) {
    const batch: RefreshedBook = {
      version: scope.version,
      id: crypto.randomUUID(),
      posts: posts.map(post => ({ post, liked: [] })),
    };
    await transaction(this.db, [bookStore], 'readwrite', async (tx) => {
      await request(tx.objectStore(bookStore).put(batch, refreshKey(scope)));
    }, signal);
    return batch;
  }

  async likeRefreshed(scope: RefreshScope, batchId: string, index: number, item: string) {
    return transaction(this.db, [bookStore], 'readwrite', async (tx) => {
      const store = tx.objectStore(bookStore);
      const batch = await request<RefreshedBook | undefined>(store.get(refreshKey(scope)));
      requireData(batch?.version === scope.version && batch.id === batchId && batch.posts[index],
        'NOT_FOUND', '帖子缓存已失效');
      toggleLike(batch.posts[index], item);
      await request(store.put(batch, refreshKey(scope)));
      return batch;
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
