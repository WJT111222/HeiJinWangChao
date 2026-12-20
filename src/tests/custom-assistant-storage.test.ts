import { IDBFactory, IDBKeyRange, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { emptyAssistant } from '../assistant/character';
import type { Thread } from '../assistant/chatTypes';
import { createThreads, readAssistantProfile, writeAssistantProfile } from '../assistant/threads';
import { request, transaction } from '../services/storage/idb';

const slot = { saveId: 'slot', createdAt: '2026-01-01' };
const scopes = [null, slot, { ...slot, instance: 'original' }, { ...slot, instance: 'restored' }, { ...slot, saveId: 'other' }];
const initial = { active: false };
const thread = (title: string): Thread => ({ id: 'shared-id', title, updatedAt: 1, turns: [] });

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('直接读取升级前的首页与存档会话，角色配置和头像在同一助手库内持久化，不升级版本', async () => {
  const open = indexedDB.open('heijinwangchao-assistant', 1);
  open.onupgradeneeded = () => {
    const store = open.result.createObjectStore('threads', { keyPath: ['owner', 'thread.id'] });
    store.createIndex('owner', 'owner');
  };
  const db = await request(open);
  await transaction(db, ['threads'], 'readwrite', async tx => {
    await request(tx.objectStore('threads').put({ owner: 'null', thread: thread('首页') }));
    await request(tx.objectStore('threads').put({ owner: '["slot","2026-01-01",null]', thread: thread('旧档') }));
  });
  db.close();
  expect(await readAssistantProfile()).toEqual(initial);
  const custom = { ...emptyAssistant(), avatar: new Blob(['头像内容'], { type: 'image/png' }) };
  await writeAssistantProfile(initial, { active: true, custom });
  const restored = await readAssistantProfile();
  expect(restored.active).toBe(true);
  expect(restored.custom?.id).toBe(custom.id);
  expect(await restored.custom?.avatar?.text()).toBe('头像内容');
  expect(await createThreads(null).list()).toEqual([thread('首页')]);
  expect(await createThreads(slot).list()).toEqual([thread('旧档')]);
  expect(await createThreads(slot, custom.id).list()).toEqual([]);
  expect(await indexedDB.databases()).toEqual([{ name: 'heijinwangchao-assistant', version: 1 }]);
});

it('WebKit 头像使用原始字节持久化，切换不重写图片，移除与删除均清理独立记录', async () => {
  const custom = { ...emptyAssistant(), avatar: new Blob(['原图'], { type: 'image/png' }) };
  const first = { active: true, custom };
  const writes = vi.spyOn(IDBObjectStore.prototype, 'put');
  await writeAssistantProfile(initial, first);
  const db = await request(indexedDB.open('heijinwangchao-assistant', 1));
  const avatar = () => transaction(db, ['threads'], 'readonly', tx =>
    request(tx.objectStore('threads').get(['avatar', custom.id])));
  try {
    const row = await avatar();
    expect(row.bytes).toBeInstanceOf(ArrayBuffer);
    expect(row.type).toBe('image/png');
    expect(new TextDecoder().decode(row.bytes)).toBe('原图');
    const switched = { active: false, custom };
    await writeAssistantProfile(first, switched);
    expect(writes.mock.calls.filter(([entry]) => entry.owner === 'avatar')).toHaveLength(1);
    expect((await readAssistantProfile(custom)).custom).toBe(custom);
    expect((await readAssistantProfile()).custom?.avatar?.type).toBe('image/png');
    const reset = { active: true, custom: emptyAssistant(custom.id) };
    await writeAssistantProfile(switched, reset);
    expect(await avatar()).toBeUndefined();
    await writeAssistantProfile(reset, first);
    expect(await avatar()).toBeDefined();
    await writeAssistantProfile(first, initial);
    expect(await avatar()).toBeUndefined();
  } finally { db.close(); }
});

it('双助手与存档实例分别保存，改名、切换和恢复默认保留历史，删除后迟到写入与旧回执不能复活历史', async () => {
  const first = { active: true, custom: { ...emptyAssistant(), name: '墨', persona: '旧人格' } };
  await writeAssistantProfile(initial, first);
  const id = first.custom.id;
  for (const [index, scope] of scopes.entries()) {
    await createThreads(scope).save(thread('官方' + index));
    await createThreads(scope, id).save(thread('自定义' + index));
  }
  const edit = { active: false, custom: { ...first.custom, name: '灯', revision: 'changed' } };
  const reset = { active: true, custom: emptyAssistant(id) };
  await writeAssistantProfile(first, edit);
  expect(await readAssistantProfile()).toEqual(edit);
  await writeAssistantProfile(edit, reset);
  for (const [index, scope] of scopes.entries())
    expect(await createThreads(scope, id).list()).toEqual([thread('自定义' + index)]);

  const stale = createThreads(slot, id);
  await Promise.all([stale.save(thread('关闭时的保存')), writeAssistantProfile(reset, initial)]);
  expect(await readAssistantProfile()).toEqual(initial);
  const fresh = { active: true, custom: emptyAssistant() };
  await writeAssistantProfile(initial, fresh);
  await stale.save(thread('其他页面的迟到草稿'));
  await stale.finishStopped('shared-id', { id: 'old', status: 'stopped', answer: '', question: '', requests: 1, receipts: [] });
  for (const [index, scope] of scopes.entries()) {
    expect(await createThreads(scope, id).list()).toEqual([]);
    expect(await createThreads(scope, fresh.custom.id).list()).toEqual([]);
    expect(await createThreads(scope).list()).toEqual([thread('官方' + index)]);
  }
});

it('并发创建只保存一个角色，跨页面旧编辑、旧选择和旧删除不能覆盖最新状态', async () => {
  // A second module instance shares IndexedDB but has its own in-memory write queue.
  vi.resetModules();
  const other = await import('../assistant/threads');
  const first = { active: true, custom: emptyAssistant() };
  const second = { active: true, custom: emptyAssistant() };
  const create = await Promise.allSettled([writeAssistantProfile(initial, first), other.writeAssistantProfile(initial, second)]);
  expect(create.map(row => row.status).sort()).toEqual(['fulfilled', 'rejected']);
  const [a, b] = create[0].status === 'fulfilled' ? [first, second] : [second, first];
  expect(await other.readAssistantProfile()).toEqual(a);
  const changed = { active: true, custom: { ...a.custom, revision: 'changed', language: '简短' } };
  await writeAssistantProfile(a, changed);
  await expect(other.writeAssistantProfile(a, { ...a, active: false })).rejects.toThrow('其他页面');
  await expect(other.writeAssistantProfile(a, initial)).rejects.toThrow('其他页面');
  const switched = { ...changed, active: false };
  await writeAssistantProfile(changed, switched);
  await expect(writeAssistantProfile(changed, a)).rejects.toThrow('其他页面');
  expect(await readAssistantProfile()).toEqual(switched);
  await writeAssistantProfile(switched, initial);
  await writeAssistantProfile(initial, b);
  await expect(writeAssistantProfile(switched, initial)).rejects.toThrow('其他页面');
  expect(await readAssistantProfile()).toEqual(b);
});

it('清理配置时事务失败，角色、选择与所有存档的历史一起回滚', async () => {
  const state = { active: true, custom: emptyAssistant() };
  await writeAssistantProfile(initial, state);
  const stores = scopes.map(scope => createThreads(scope, state.custom.id));
  await Promise.all(stores.map(store => store.save(thread('保留历史'))));
  const remove = IDBObjectStore.prototype.delete;
  vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(function (this: IDBObjectStore, key) {
    if (Array.isArray(key)) throw new Error('模拟删除配置失败');
    return remove.call(this, key);
  });
  await expect(writeAssistantProfile(state, initial)).rejects.toThrow('模拟删除配置失败');
  expect(await readAssistantProfile()).toEqual(state);
  for (const store of stores) expect(await store.list()).toEqual([thread('保留历史')]);
});
