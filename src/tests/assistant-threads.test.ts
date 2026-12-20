import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Thread } from '../assistant/chatTypes';
import { createThreads } from '../assistant/threads';

const save = { saveId: 'slot-1', createdAt: '2026-01-01T00:00:00Z' };
function thread(title: string, updatedAt = 1, id = 'thread'): Thread {
  return { id, title, updatedAt, turns: [{
    id: 'turn', question: '哪里看模型分配？', answer: '设置中的模型分配页。', status: 'done',
    requests: 2, usage: { totalTokens: 287 },
    receipts: [{
      ref: 'K1', tool: 'knowledge_read',
      evidence: { kind: 'official', title: '模型分配', excerpt: '每项 AI 任务用哪个模型', references: ['page:routing'] },
    }],
  }] };
}

beforeEach(() => { vi.stubGlobal('indexedDB', new IDBFactory()); });
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('首页、旧档、同 ID 不同创建时间或实例、不同存档分别保存和清除同名会话', async () => {
  const scopes: Parameters<typeof createThreads>[0][] = [null, save, { ...save, createdAt: '2026-02-01T00:00:00Z' },
    { ...save, instance: 'new' }, { ...save, instance: 'restored' }, { ...save, saveId: 'slot-2' }];
  const handles = scopes.map(scope => createThreads(scope));
  expect(await indexedDB.databases()).toEqual([]);
  await Promise.all(handles.map((handle, index) => handle.save(thread(String(index)))));
  await createThreads({ ...save, instance: 'new' }).remove('thread');
  for (const [index, scope] of scopes.entries()) {
    expect(await createThreads(scope).list()).toEqual(scope?.instance === 'new' ? [] : [thread(String(index))]);
  }
  expect(await indexedDB.databases()).toEqual([{ name: 'heijinwangchao-assistant', version: 1 }]);
});

it('重开保留回执与用量，按更新倒序排列，写入时固定内容和归属', async () => {
  const scope = { ...save };
  const handles = createThreads(scope);
  const initial = thread('问题一');
  const pending = handles.save(initial);
  initial.turns[0].answer = '晚到文本';
  scope.saveId = 'other';
  await pending;
  await handles.save(thread('问题二', 2, 'second'));
  expect(await createThreads(save).list()).toEqual([thread('问题二', 2, 'second'), thread('问题一')]);
  await handles.save(thread('问题一续问', 3));
  expect(await handles.list()).toEqual([thread('问题一续问', 3), thread('问题二', 2, 'second')]);
  expect(await createThreads(scope).list()).toEqual([]);
});

it('关闭重开时读写按调用顺序提交，尚未完成的保存不复活已清除会话', async () => {
  const first = createThreads(save);
  const second = createThreads({ ...save });
  const writes = [first.save(thread('初稿')), first.save(thread('新稿', 2))];
  const snapshot = second.list();
  const removal = second.remove('thread');
  const latest = first.list();
  await Promise.all([...writes, removal]);
  expect(await snapshot).toEqual([thread('新稿', 2)]);
  expect(await latest).toEqual([]);
});

it('存储不可用时报告本次失败，后续明示操作正常，不自动重试或打开游戏数据库', async () => {
  const store = createThreads(null);
  const open = vi.spyOn(indexedDB, 'open').mockImplementationOnce(() => { throw new DOMException('受限', 'SecurityError'); });
  const write = store.save(thread('暂存'));
  const read = store.list();
  await expect(write).rejects.toMatchObject({ name: 'SecurityError' });
  expect(await read).toEqual([]);
  expect(open).toHaveBeenCalledTimes(2);
  await store.save(thread('重试'));
  expect(await store.list()).toEqual([thread('重试')]);
  expect(await indexedDB.databases()).toEqual([{ name: 'heijinwangchao-assistant', version: 1 }]);
});
