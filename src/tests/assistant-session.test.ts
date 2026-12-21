import { IDBFactory } from 'fake-indexeddb';
import { afterEach, expect, it, vi } from 'vitest';
import type { Turn } from '../assistant/chatTypes';
import { conversationHistory } from '../assistant/conversation';
import { cleanText, protectData } from '../assistant/privacy';
import { readSession, requestedSources } from '../assistant/session';
import { recall, recallDateScope } from '../assistant/story/recall';
import { runTask } from '../assistant/task';
import type { AssistantModel, ModelInput } from '../assistant/taskTypes';
import { officialIds } from '../domain/worldbook/mainWorldbook';
import { builtInPresets } from '../presets/library';
import { presetSettingsKey } from '../presets/settings';
import { promptOverridesKey } from '../prompts/overrides';
import type { SaveRepository } from '../services/storage/saveRepository';
import { WorldbookLibrary } from '../services/storage/worldbookLibrary';
import { defaultSettings } from '../ui/settings/model';
import { diaryArchive } from './fixtures/diaryArchive';

afterEach(() => vi.unstubAllGlobals());

function context() {
  const { after: state } = diaryArchive(3);
  const scope = { saveId: state.saveId, createdAt: state.createdAt };
  const loadGame = vi.fn(async () => structuredClone({ state }));
  const repository = { loadGame, readWorldbookBinding: async () => ({ edition: 'v2' }) } as unknown as SaveRepository;
  return { state, loadGame, host: { scope, repository, settings: defaultSettings } };
}

const call = (name: string, args = {}) => ({ name, id: name, args });
const signal = new AbortController().signal;
const mock = (question: string, model: AssistantModel) => ({
  signal, model, label: 'mock', question, previous: [], update: vi.fn(), secrets: [], inGame: true, native: true,
});

it('同一原生任务从共同经历和世界书目录追到日记、实际预设与覆盖正文，保持回执归属及存档不变', async () => {
  const { state, host } = context();
  const before = structuredClone(state);
  const question = '请结合共同经历读她的归档日记，核对生效的世界书和文学预设';
  const { id, version } = builtInPresets.find(item => item.id === 'peinture-1118')!;
  const docs = new Map([
    [presetSettingsKey, JSON.stringify({ selected: id, enabled: true, packages: {
      [id]: { version, entries: { 'wave-usage': { enabled: true, content: '文学条目' } }, scripts: {}, variables: {} },
    } })],
    [promptOverridesKey, JSON.stringify({ overrides: { [officialIds[0]]: '港口细则' } })],
  ]);
  vi.stubGlobal('localStorage', { getItem: (key: string) => docs.get(key) ?? null, setItem: vi.fn() });
  vi.stubGlobal('indexedDB', new IDBFactory());
  const opened = await WorldbookLibrary.open();
  if (!opened.ok) throw new Error(opened.code);
  opened.library.close();
  const session = readSession(host, [], question, []);
  expect(session.tools.capabilities.every(cap => cap.kind === 'read')).toBe(true);
  expect(session.tools.find('workflow_resume')).toBeUndefined();
  const inputs: ModelInput[] = [];
  const result = await runTask({ ...session, ...mock(question, async input => {
    if (inputs.push(input) === 1) return { text: '', calls: [
      call('shared_experiences'), call('diary_read'), call('settings_read', { section: 'prompts' }),
      call('worldbook_list', { query: officialIds[0] }),
    ] };
    if (inputs.length === 2) {
      const [, archive, writing, books] = input.results.map(row => JSON.parse(row.content).data);
      return { text: '', calls: [
        call('diary_read', { id: archive.rows[0].id }), call('preset_read', { id: writing.writingSource, entry: 'wave-usage' }),
        call('worldbook_read', { source: 'override', bookId: books.books[0].bookId }),
      ] };
    }
    return { text: '共同经历 [K1]、日记 [K5] 和当前配置 [K6][K7] 是独立资料。' };
  }) });
  expect(result).toMatchObject({ status: 'done', requests: 3 });
  expect(JSON.stringify(inputs[0])).not.toMatch(/PL_ARCHIVE|港口细则|文学条目/);
  const [history, archive, settings, books] = inputs[1].results.map(row => JSON.parse(row.content));
  expect(history.excerpt).toContain('PL_ARCHIVE_history');
  expect(archive.owner).toMatchObject({ ...host.scope, turn: state.turnNumber, revision: state.revision });
  expect(settings.owner).toBeUndefined();
  expect(books.owner).toMatchObject({ ...host.scope, revision: state.revision });
  expect(settings.data.writingSource).toBe(id);
  expect(books.data.books[0]).toMatchObject({ enabled: true, activeSource: 'override' });
  const [diary, entry, book] = inputs[2].results.map(row => JSON.parse(row.content));
  expect(diary.excerpt).toBe(state.pureLove!.diaries.at(-1)!.body);
  expect(entry.data).toMatchObject({ active: true, enabled: true, modified: true, text: '文学条目' });
  expect(book).toMatchObject({ excerpt: '港口细则', data: { enabled: true } });
  expect(result.receipts.every(row => !!row.evidence.readAt)).toBe(true);
  expect(localStorage.setItem).not.toHaveBeenCalled();
  expect(state).toEqual(before);
});

it('并行读取共享同一快照，同版本重复查询复用结果，版本号不变的修改也立即失效', async () => {
  const { state, loadGame, host } = context();
  const session = readSession(host, [], '', []);
  const read = session.tools.find('save_query')!.run;
  const args = { path: '/npc/npc-a/relationshipText', offset: 0 };
  const [first, second] = await Promise.all([read(args, signal), read({ offset: 0, path: args.path }, signal)]);
  expect(first.evidence.kind).toBe('live');
  expect(second).toBe(first);
  expect(loadGame).toHaveBeenCalledTimes(1);
  await session.refresh();
  expect(await read(args, signal)).toBe(first);
  state.npc['npc-a'].relationshipText = '成为盟友';
  await session.refresh();
  const edited = await read(args, signal);
  expect(edited.evidence.excerpt).toBe('成为盟友');
  expect(edited.evidence.owner?.revision).toBe(first.evidence.owner?.revision);
  expect(loadGame).toHaveBeenCalledTimes(3);
});

it('按相关性带回远期问答和来源索引，读取原文限于本会话已完成的问答', async () => {
  function exchange(i: number): Turn {
    return { id: String(i), status: 'done', question: i ? '寒暄' : '旧船票', answer: '普通回复'.repeat(100), requests: 1,
      receipts: i ? [] : [{ ref: 'K1', tool: 'journal_read', evidence: { kind: 'live', title: '正文', layer: 'history',
        excerpt: '不默认发送这段原文', references: ['/journal/3'] } }] };
  }
  const previous = Array.from({ length: 500 }, (_, i) => exchange(i));
  previous[499].status = 'stopped';
  const history = JSON.stringify(conversationHistory(previous, '旧船票', []));
  expect(history).toContain('旧船票');
  expect(history).toContain('/journal/3');
  expect(history).not.toContain('不默认发送这段原文');
  expect(history.length).toBeLessThan(20000);
  const { tools } = readSession({ scope: null, settings: defaultSettings }, previous, '旧船票', []);
  expect(tools.find('save_query')).toBeUndefined();
  const search = tools.find('conversation_search')!.run;
  expect((await search({ query: '旧船票' }, signal)).evidence.references).toEqual(['0']);
  expect((await search({ id: '0' }, signal)).data).toMatchObject({ sources: [{ references: ['/journal/3'] }] });
  expect((await search({ id: '499' }, signal)).evidence.kind).toBe('missing');
});

it('讨论入口、设置和生成问题，或模型自行添加参数，都不能调出独立资料', async () => {
  for (const text of ['如何查看归档日记？', '查一下伴侣日记的设置在哪里', '查日记为什么没生成', '不要看日记，分析请求失败',
    '怎么查看请求原文？', '别读响应内容', '分析请求和响应记录功能']) {
    expect(requestedSources(text), text).toEqual({ allowDiary: false, allowRequestContent: false });
  }
  expect(requestedSources('请回顾她的日记。请分析本次请求和响应原文')).toEqual({ allowDiary: true, allowRequestContent: true });
  expect(requestedSources('@请求原文 @归档日记')).toEqual({ allowDiary: true, allowRequestContent: true });
  expect(requestedSources('请分析请求正文').allowRequestContent).toBe('request');
  expect(requestedSources('请查响应原文').allowRequestContent).toBe('response');
  expect(requestedSources('解释“请查看伴侣日记”这句话').allowDiary).toBe(false);
  const { host, loadGame } = context();
  const session = readSession(host, [], '介绍一下纯爱模式', []);
  const result = await session.tools.find('diary_read')!.run({ allowDiary: true }, signal);
  expect(result.evidence.kind).toBe('missing');
  expect(loadGame).not.toHaveBeenCalled();
});

it('正文、嵌套对象及模型回复中的认证信息都应脱敏', () => {
  for (const key of ['oauth_token', 'OAuthTokenSecret', 'X-Auth-Token', 'refresh_token', 'access_token', 'idToken', 'client_secret']) {
    const raw = 'private-example-value';
    expect(cleanText(key + '=' + raw, []), key).not.toContain(raw);
    expect(JSON.stringify(protectData({ inner: { [key]: raw } }, [])), key).not.toContain(raw);
  }
});

it('跨越日期线后相对日期需明确地区，查询保留当地记录的偏移及两次夏令时重复小时', () => {
  const { state } = context();
  const entry = state.journal.at(-1)!;
  const sample = (turnId: string, worldClock: string, timeZone: string) => ({
    ...entry, turnId, scene: { ...entry.scene!, worldClock, timeZone },
  });
  state.worldClock = '2026-12-20T17:30:00-08:00';
  state.timeZone = 'America/Los_Angeles';
  state.journal = [sample('tokyo', '2026-12-21T06:30:00+09:00', 'Asia/Tokyo')];
  expect(recallDateScope(state, { relativeDay: 'yesterday' })).toHaveProperty('clarification');
  expect(recallDateScope(state, { relativeDay: 'yesterday', timeZone: 'Asia/Tokyo' })).toEqual({
    filters: { relativeDay: 'yesterday', timeZone: 'Asia/Tokyo', from: '2026-12-20', to: '2026-12-20' },
  });
  const asRecorded = recall(state, { layer: 'journal', from: '2026-12-21', to: '2026-12-21', dateBasis: 'recorded' });
  expect(asRecorded).toMatchObject([{ at: '2026-12-21T06:30:00+09:00', sourceTurnIds: ['tokyo'] }]);
  expect(recall(state, { layer: 'journal', from: '2026-12-21', to: '2026-12-21' })).toEqual([]);
  state.journal = [sample('before-fold', '2026-11-01T01:30:00-07:00', state.timeZone),
    sample('after-fold', '2026-11-01T01:30:00-08:00', state.timeZone)];
  expect(recall(state, { layer: 'journal', from: '2026-11-01T09:00:00Z', to: '2026-11-01T10:00:00Z' })).toMatchObject([
    { at: '2026-11-01T01:30:00-08:00', sourceTurnIds: ['after-fold'] },
  ]);
  state.timeZone = undefined;
  state.worldClock = '2026-12-20T17:30:00Z';
  state.journal = [];
  expect(recallDateScope(state, { relativeDay: 'today' })).toEqual({ filters: { relativeDay: 'today', from: '2026-12-21', to: '2026-12-21' } });
});
