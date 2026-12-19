import { IDBDatabase, IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { officialIds } from '../../domain/worldbook/mainWorldbook';
import { importWorldbookValue } from '../../domain/worldbook/importWorldbook';
import { reviseRelease } from '../../domain/worldbook/release';
import { composePrompt } from '../../prompts/composer';
import { readPromptResource } from '../../prompts/loader';
import { promptOverridesKey } from '../../prompts/overrides';
import { request } from '../../services/storage/idb';
import { WORLDBOOK_LIBRARY_DB, WorldbookLibrary } from '../../services/storage/worldbookLibrary';
import { talentPromptInput } from '../../tests/fixtures/talentPrompt';
import { sillyTavernDictBook } from '../../tests/fixtures/worldbooks';
import { registerTools } from '../tools';
import { worldbookTools } from '../worldbookTools';

const secret = 'private-test-key-12345';
const overrides: Record<string, string> = {};
const tools = registerTools(worldbookTools({
  scope: null, secrets: [secret], settings: vi.fn(), game: vi.fn(), allowDiary: false, allowRequestContent: false, question: '',
}));
const list = (args = {}) => tools.find('worldbook_list')!.run(args, new AbortController().signal);
const read = (args: object) => tools.find('worldbook_read')!.run({ source: 'library', ...args }, new AbortController().signal);
const open = async () => {
  const opened = await WorldbookLibrary.open();
  if (!opened.ok) throw Error(opened.code);
  return opened.library;
};

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('fetch', vi.fn());
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => key === promptOverridesKey ? JSON.stringify({ overrides }) : null,
    setItem: vi.fn(),
  });
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  expect(localStorage.setItem).not.toHaveBeenCalled();
  for (const key of Object.keys(overrides)) delete overrides[key];
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('首页读取官方资源不创建书库或存档控制记录，不升级旧库，也不伪造启用状态', async () => {
  const bookId = officialIds[1];
  const raw = await readPromptResource(bookId);
  expect(await read({ source: 'official', bookId, limit: 32 })).toMatchObject({
    evidence: { kind: 'live', layer: 'worldbook', excerpt: Array.from(raw).slice(0, 32).join('') },
    data: { source: 'official', enabled: null, nextOffset: 32 },
  });
  expect(await indexedDB.databases()).toEqual([]);
  const legacy = await request(indexedDB.open(WORLDBOOK_LIBRARY_DB, 3));
  legacy.close();
  expect(await list()).toMatchObject({ data: { failure: expect.stringContaining('书库结构版本不符') } });
  expect(await indexedDB.databases()).toEqual([{ name: WORLDBOOK_LIBRARY_DB, version: 3 }]);
  expect((await read({ bookId })).evidence.kind).toBe('missing');
});

it.each(['', ' \n\t　', '港口细则'])('主槽开启时对照正式组装判断玩家覆盖 %j 的正文是否生效', async value => {
  const library = await open();
  try {
    const bookId = officialIds[0];
    overrides[bookId] = value;
    const input = talentPromptInput('story', 'regular');
    const prompt = await composePrompt({ ...input, worldview: await library.worldview() }, null);
    const bodyEnabled = prompt.modules.some(module => module.id === bookId);
    expect(bodyEnabled).toBe(value === '港口细则');
    const flags = { enabled: true, bodyEnabled, blankOverride: !bodyEnabled, activeSource: bodyEnabled ? 'override' : null };
    const books = await list({ query: bookId });
    expect(books.data).toMatchObject({ books: [flags] });
    const custom = await read({ source: 'override', bookId });
    expect(custom.data).toMatchObject({ ...flags, slotEnabled: true, total: value.length });
    expect(custom.evidence.excerpt).toBe(bodyEnabled ? value : '玩家覆盖为空白，组装时跳过正文');
    expect(await read({ source: 'official', bookId })).toMatchObject({
      data: { slotEnabled: true, enabled: false, hasOverride: true, bodyEnabled: false },
    });
  } finally { library.close(); }
});

it('官方原文、玩家覆盖、玩家主书同 ID 也独立读取。正文在分页之前脱敏', async () => {
  const library = await open();
  try {
    const bookId = officialIds[0];
    const custom = await importWorldbookValue(sillyTavernDictBook(), { newId: () => bookId });
    if (!custom.ok) throw Error('import');
    expect(await library.install(custom.release)).toMatchObject({ ok: true });
    expect(await read({ source: 'official', bookId })).toMatchObject({ data: {
      activeSource: 'official', enabled: true, hasOverride: false, bodyEnabled: true,
    } });
    expect(await library.setSlot(0, bookId, true)).toEqual({ ok: true });
    overrides[bookId] = '甲😀乙' + secret + '\nAuthorization: Bearer fake-token\naccess_token=oauth-value';
    const start = await read({ source: 'override', bookId, limit: 8 });
    const end = await read({ source: 'override', bookId, offset: 8 });
    expect(start.data).toMatchObject({ enabled: false, bodyEnabled: false, nextOffset: 8 });
    const text = start.evidence.excerpt + end.evidence.excerpt;
    expect(text).toContain('甲😀乙');
    expect(text).not.toMatch(/private-test|12345|fake-token|oauth-value/);
    expect(await list({ query: bookId })).toMatchObject({ data: {
      selection: { slots: [bookId, true] }, books: [
        { source: 'official', enabled: false, hasOverride: true },
        { source: 'library', main: true, enabled: true },
      ],
    } });
    expect(await read({ bookId })).toMatchObject({ data: { main: true, enabled: true } });
    expect((await read({ source: 'override', bookId: officialIds[1] })).evidence.kind).toBe('missing');
  } finally { library.close(); }
});

it('真实导入、编辑和保留版本分开取证。条目查找只回目录，详情提供条件，不执行脚本或消费触发状态', async () => {
  const library = await open();
  try {
    const file = sillyTavernDictBook();
    file.entries[0].content = '@@dont_activate\n码头旧章';
    file.entries[0].key = [secret, '渡口', ...Array.from({ length: 40 }, (_, i) => '渡船' + i)];
    file.entries[0].automationId = 'never-execute';
    const imported = await importWorldbookValue(file);
    if (!imported.ok) throw Error('import');
    const { bookId, versionId, entries } = imported.release;
    const entryId = entries[0].entryId;
    expect(await library.install(imported.release)).toMatchObject({ ok: true });
    expect(await library.setEnabled(bookId, true)).toMatchObject({ ok: true });
    const next = await reviseRelease(imported.release, { entries: { [entryId]: {
      content: '新版船务', constant: false, disabled: false, comment: '港区' + secret,
    } } });
    if (!next.ok || !next.changed) throw Error('revision');
    expect(await library.install(next.release)).toMatchObject({ ok: true });
    const before = await library.shelf();
    const tx = vi.spyOn(IDBDatabase.prototype, 'transaction');
    const catalogue = await list({ bookId });
    expect(catalogue.data).toMatchObject({ versions: expect.arrayContaining([
      expect.objectContaining({ versionId, historical: true, enabled: false }),
      expect.objectContaining({ versionId: next.release.versionId, historical: false, enabled: true }),
    ]) });
    const directory = await read({ bookId, query: '新版船务' });
    expect(directory.data).toMatchObject({ total: 1, entries: [{ entryId, disabled: false }] });
    expect(JSON.stringify(directory)).not.toContain('新版船务');
    const current = await read({ bookId, entryId });
    expect(current).toMatchObject({
      evidence: { excerpt: '新版船务', historical: false },
      data: { enabled: true, entryEnabled: true, format: 'sillytavern', conditions: {
        nextKeyOffset: 40, disabled: false, constant: false, selective: false, selectiveLogic: 3,
        triggers: ['normal', 'swipe'], probability: 35, sticky: 3, cooldown: 4, delay: 5, scanDepth: 7,
      } },
    });
    const continuation = await read({ bookId, entryId, keyOffset: 40 });
    expect(continuation.data).toMatchObject({ conditions: { keys: ['渡船38', '渡船39'], secondaryKeys: ['夜里'] } });
    const previous = await read({ bookId, versionId, entryId });
    expect(previous).toMatchObject({
      evidence: { excerpt: '@@dont_activate\n码头旧章', historical: true },
      data: { enabled: false, entryEnabled: false, conditions: { disabled: true, decorators: ['@@dont_activate'] } },
    });
    expect(JSON.stringify([directory, current, continuation, previous])).not.toMatch(/private-test-key|never-execute|payload|extensions|张三在渡口/);
    expect((await read({ bookId, versionId: 'removed', entryId })).evidence.kind).toBe('missing');
    expect((await read({ bookId, entryId: 'removed' })).evidence.kind).toBe('missing');
    expect(await library.shelf()).toEqual(before);
    expect(tx.mock.calls.length).toBeGreaterThan(0);
    expect(tx.mock.calls.every(([, mode]) => mode === 'readonly')).toBe(true);
    tx.mockRestore();
    const edited = await library.reviseBook(bookId, { entries: { [entryId]: { content: '玩家新修' } } },
      { baseVersionId: next.release.versionId });
    expect(edited).toMatchObject({ ok: true, changed: true });
    expect((await read({ bookId, entryId })).evidence.excerpt).toBe('玩家新修');
    expect((await read({ bookId, versionId, entryId })).evidence.kind).toBe('missing');
    expect(await library.setEnabled(bookId, false)).toMatchObject({ ok: true });
    expect((await read({ bookId, entryId })).data).toMatchObject({ enabled: false });
  } finally { library.close(); }
});
