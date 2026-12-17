import { IDBFactory } from 'fake-indexeddb';
import { expect, it, onTestFinished } from 'vitest';
import { diaryPage } from '../domain/pureLove/diaryPage';
import { SaveRepository } from '../services/storage/saveRepository';
import { diaryArchive } from './fixtures/diaryArchive';
import { partnerAlbum } from './fixtures/partnerAlbum';

it('千篇日记只返回一页预览和选定的原文，按游戏时间跨页翻阅，不修改存档顺序', () => {
  const { after: state } = diaryArchive();
  const rows = state.pureLove!.diaries;
  const last = rows.pop()!;
  rows.unshift(last);
  const index = diaryPage(state, {});
  expect(index.count).toBe(1000);
  expect(index.rows).toHaveLength(12);
  expect(index.rows[0]).toEqual({ id: last.id, segmentId: last.segmentId, at: last.at, preview: last.body.slice(0, 96) });
  expect(JSON.stringify(index)).not.toContain('PL_ARCHIVE_end_');
  const reading = diaryPage(state, { selectedId: index.rows.at(-1)!.id });
  expect(reading.reading).toMatchObject({ newer: index.rows.at(-2)!.id,
    older: diaryPage(state, { page: 1 }).rows[0].id, body: rows[989].body });
  expect(diaryPage(state, { oldestFirst: true }).rows[0].id).toBe(rows[1].id);
  expect(diaryPage(state, { page: index.pages - 1 }).rows.at(-1)?.id).toBe(rows[1].id);
  expect(rows[0]).toBe(last);
});

it('历史档案的筛选、选篇和上下篇都停留在原关系段落，不泄露同一作者另一段的原文', () => {
  const state = partnerAlbum();
  const old = diaryPage(state, { segmentId: 'first', selectedId: 'campus' });
  expect(old.rows.map(row => row.id)).toEqual(['campus']);
  expect(old.reading).toMatchObject({ id: 'campus', older: undefined, newer: undefined });
  expect(diaryPage(state, { segmentId: 'first', selectedId: 'note-0' }).reading).toBeUndefined();
  expect(diaryPage(state, { segmentId: 'reunion', selectedId: 'campus' }).reading).toBeUndefined();
});

it('后台归档让原入口跨页时按入口定位，不跟随随后翻阅的篇目，已撤销的记录不再可读', () => {
  const state = partnerAlbum({ diaryCount: 13 });
  const query = { selectedId: 'note-0', anchorId: 'note-12', page: 0 };
  const current = diaryPage(state, query);
  expect(current.reading?.id).toBe('note-0');
  expect(current.page).toBe(1);
  expect(current.rows[0].id).toBe('note-12');
  state.pureLove!.diaries = state.pureLove!.diaries.filter(entry => entry.id !== 'note-0');
  const restored = diaryPage(state, query);
  expect(restored.page).toBe(0);
  expect(restored.rows.at(-1)?.id).toBe('note-12');
  expect(restored.reading).toBeUndefined();
});

it('目录按当前存档实例、回合及人物修订复核，每次从最新归档读取，不将写作快照返回视图', async () => {
  const repo = await SaveRepository.open('diary-view', new IDBFactory());
  onTestFinished(() => repo.close());
  const state = partnerAlbum();
  await repo.importBackup({ state }, (await repo.compareBackup({ state })).confirmation);
  const instance = (await repo.loadGame(state.saveId)).instance ?? null;
  const { saveId } = state;
  const ticket = await repo.diaries.manual(saveId, instance);
  const running = await repo.diaries.claim(ticket!);
  const pending = await repo.diaries.status(state, instance, {});
  expect(pending.jobs[0]).toMatchObject({ id: running!.id, status: 'running' });
  expect(pending.jobs[0]).not.toHaveProperty('context');
  const body = '  今天收到了信。\r\n\r\n明天去车站。  \n';
  expect(await repo.diaries.complete(running!, body)).toBe(true);
  const after = await repo.diaries.status(state, instance, { selectedId: running!.id });
  expect(after.book.reading?.body).toBe(body);
  expect(after.book.count).toBe(pending.book.count + 1);
  expect(after.jobs).toHaveLength(0);
  expect(state.pureLove!.diaries).toHaveLength(pending.book.count);
  await expect(repo.diaries.status(state, 'other', {})).rejects.toMatchObject({ code: 'DIARY_CONFLICT' });
  await expect(repo.diaries.status({ ...state, createdAt: 'other' }, instance, {})).rejects.toMatchObject({ code: 'DIARY_CONFLICT' });
  await expect(repo.diaries.status({ ...state, revision: 0 }, instance, {})).rejects.toMatchObject({ code: 'DIARY_CONFLICT' });
  await expect(repo.diaries.status({ ...state, npcManagementRevision: 99 }, instance, {})).rejects.toMatchObject({ code: 'DIARY_CONFLICT' });
});
