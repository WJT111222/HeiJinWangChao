import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { bookRefreshScope, type BookPost } from '../domain/blackbook';
import { bookStore, visibleRefreshedPosts } from '../services/storage/bookCache';
import { request, transaction } from '../services/storage/idb';
import { SaveRepository } from '../services/storage/saveRepository';
import { game, gameTime } from './fixtures/game';

let factory: IDBFactory, repo: SaveRepository;
const state = game();
const scope = bookRefreshScope(state, 'first-timeline');
const signal = new AbortController().signal;
const post = (title: string, at = gameTime): BookPost => ({
  title, at, author: '沿江人', subtitle: '江岸', body: '沿江的城市见闻。', location: '江边',
  likes: 1, saves: 0, tags: [], comments: [],
});

beforeEach(async () => {
  factory = new IDBFactory();
  repo = await SaveRepository.open('book-cache', factory);
});
afterEach(() => repo.close());

it('累积两批共六帖，新批在前，跨回合仍可分别点赞', async () => {
  const first = [post('夜市'), post('渡口'), post('园林')];
  const second = [post('车站'), post('咖啡馆'), post('公园')];
  const [old] = await repo.books.appendRefresh(scope, first, signal);
  const nextScope = bookRefreshScope({ ...state, revision: state.revision + 1, worldClock: '2026-10-18T08:01:00+08:00' }, scope.instance);
  const [latest] = await repo.books.appendRefresh(nextScope, second, signal);
  const entries = await repo.books.refreshed(scope.saveId);
  expect(entries.map(row => row.post)).toEqual([...second, ...first]);
  expect(entries.map(row => [row.batchId, row.index, row.instance])).toEqual([
    ...second.map((_row, index) => [latest.batchId, index, scope.instance]),
    ...first.map((_row, index) => [old.batchId, index, scope.instance]),
  ]);
  expect(old.batchId).not.toBe(latest.batchId);
  expect(visibleRefreshedPosts(entries, nextScope)).toEqual(entries);

  await Promise.all([
    repo.books.likeRefreshed(scope.saveId, old.batchId, old.index, 'post'),
    repo.books.likeRefreshed(scope.saveId, latest.batchId, latest.index, 'post'),
  ]);
  expect((await repo.books.refreshed(scope.saveId)).map(row => row.liked)).toEqual([['post'], [], [], ['post'], [], []]);
  expect(await repo.books.likeRefreshed(scope.saveId, old.batchId, old.index, 'post')).toEqual(old);
  expect((await repo.books.refreshed(scope.saveId)).map(row => row.liked)).toEqual([['post'], [], [], [], [], []]);
});

it('所有分支共用 30 篇上限，清除最早的批次尾部并保持其余帖子的身份', async () => {
  const oldest = await repo.books.appendRefresh(scope, [post('旧一'), post('旧二'), post('旧三')], signal);
  const other = { ...scope, instance: 'other-timeline' };
  for (let batch = 1; batch <= 9; batch++) {
    await repo.books.appendRefresh(other, [0, 1, 2].map(i => post(`${batch}-${i}`)), signal);
  }
  expect(await repo.books.refreshed(scope.saveId)).toHaveLength(30);
  const retained = await repo.books.appendRefresh(scope, [post('最新')], signal);
  expect(retained).toHaveLength(30);
  expect(retained[0].post.title).toBe('最新');
  expect(retained.slice(-2)).toEqual(oldest.slice(0, 2));
  expect(await repo.books.refreshed(scope.saveId)).toEqual(retained);
  await expect(repo.books.likeRefreshed(scope.saveId, oldest[2].batchId, oldest[2].index, 'post'))
    .rejects.toMatchObject({ code: 'NOT_FOUND', message: '帖子缓存已失效' });
  expect(await repo.books.refreshed(scope.saveId)).toEqual(retained);
});

it('按实际时间和实例筛选，改变分支或时间可重新显示已隐藏的帖子', async () => {
  const current = post('现在');
  const future = post('之后', '2026-10-18T00:01:00Z');
  const other = post('另一分支');
  await repo.books.appendRefresh(scope, [current], signal);
  await repo.books.appendRefresh({ ...scope, instance: 'other-timeline' }, [other], signal);
  const advanced = { ...scope, worldClock: '2026-10-18T08:01:00+08:00' };
  await repo.books.appendRefresh(advanced, [future], signal);
  const entries = await repo.books.refreshed(scope.saveId);
  const visible = (point: typeof scope) => visibleRefreshedPosts(entries, point).map(row => row.post);
  expect(visible(scope)).toEqual([current]);
  expect(visible({ ...scope, instance: 'other-timeline' })).toEqual([other]);
  expect(visible(advanced)).toEqual([future, current]);
  expect(await repo.books.refreshed(scope.saveId)).toEqual(entries);
});

it.each(['first-timeline', null])('旧单批缓存保留原批次身份、分支及点赞（%s）', async instance => {
  const point = bookRefreshScope(state, instance);
  const cached = { post: post('旧缓存'), liked: ['post'] };
  const db = await request(factory.open('book-cache'));
  try {
    await transaction(db, [bookStore], 'readwrite', async tx => {
      await request(tx.objectStore(bookStore).put({ id: 'legacy-batch', version: point.version, posts: [cached] },
        [point.saveId, 'manual-refresh']));
    });
    const migrated = { ...cached, instance, index: 0, batchId: 'legacy-batch' };
    expect(await repo.books.refreshed(point.saveId)).toEqual([migrated]);
    const [updated, old] = await repo.books.appendRefresh(point, [post('新批次')], signal);
    expect(old).toEqual(migrated);
    expect(visibleRefreshedPosts(await repo.books.refreshed(point.saveId), point)).toEqual([updated, migrated]);
    await repo.books.likeRefreshed(point.saveId, old.batchId, old.index, 'post');
    expect(await repo.books.refreshed(point.saveId)).toEqual([updated, { ...migrated, liked: [] }]);
  } finally { db.close(); }
});

it('覆盖备份仍按存档清理手动刷新和话题缓存', async () => {
  await repo.create(state);
  const topic = JSON.stringify([state.saveId, 'topic']);
  await repo.books.fill([{ key: topic, post: post('话题') }], signal);
  await repo.books.appendRefresh(scope, [post('手动')], signal);
  const entry = { state };
  await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation, { overwrite: true });
  expect(await repo.books.refreshed(scope.saveId)).toEqual([]);
  expect(await repo.books.read([topic])).toEqual({});
});
