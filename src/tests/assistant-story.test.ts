import { IDBFactory } from 'fake-indexeddb';
import { expect, it, vi } from 'vitest';
import { request, transaction } from '../services/storage/idb';
import { SaveRepository } from '../services/storage/saveRepository';
import { completeDraft, elapsedVariables, submission } from './fixtures/turn';
import { worldState } from './fixtures/world';
import type { ReadContext } from '../assistant/readContext';
import { storyTools } from '../assistant/storyTools';
import { registerTools } from '../assistant/tools';
import { GameStateSchema, type GameState } from '../domain/state';
import { defaultSettings } from '../ui/settings/model';
import { diaryArchive } from './fixtures/diaryArchive';
import { gameTime, npc, organizations } from './fixtures/game';
import { historyState } from './fixtures/history';
import { longCompanionRecallFixture } from './fixtures/longCompanionRecall';
import { recallV2Fixture } from './fixtures/recallV2';

function reader(state: GameState, options: Partial<ReadContext> = {}) {
  const tools = registerTools(storyTools({
    scope: { saveId: state.saveId, createdAt: state.createdAt },
    question: '查询历史', secrets: [], allowDiary: false, allowRequestContent: false,
    settings: defaultSettings, game: async () => ({ state }), ...options,
  }));
  return (name: string, args: object) => tools.find(name)!.run(args, new AbortController().signal);
}

it('一千回合大档按自然语言定位旧正文，经来源回合核实；最近窗口和缺失线索单独处理', async () => {
  const { state, draft } = recallV2Fixture(1000);
  state.journal[7].story.narrative = '潮水'.repeat(1000) + state.journal[7].story.narrative + '汽笛'.repeat(3000);
  state.journal[999].story.narrative = '他登上了南下的火车。';
  const before = structuredClone(state);
  const read = reader(state, { game: async () => ({ state, draft }) });
  const hit = await read('memory_recall', { query: '当年废弃码头救下的船夫后来去哪了？', layer: 'journal', limit: 3 });
  expect(hit.evidence.excerpt).toContain('废弃码头');
  expect(hit.data).toMatchObject({ rows: expect.arrayContaining([expect.objectContaining({
    turnNumber: 8, sourceTurnIds: ['history-8'], truncated: true,
  })]) });
  expect(JSON.stringify(hit)).not.toContain('汽笛'.repeat(300));
  const exact = await read('journal_read', { turnId: 'history-8', offset: 1980, limit: 120 });
  expect(exact.evidence.excerpt).toBe(state.journal[7].story.narrative.slice(1980, 2100));
  expect(exact.data).toMatchObject({ nextOffset: 2100, unit: 'utf16' });
  expect(exact.evidence.references).toEqual(['/journal/7/story/narrative']);
  const recent = await read('memory_recall', { query: '南下的火车', layer: 'journal' });
  expect(recent.data).toMatchObject({ rows: [{ turnNumber: 1000 }] });
  const missing = await read('memory_recall', { query: '陨石坑' });
  expect(missing.evidence.kind).toBe('missing');
  expect((await read('journal_read', { turnNumber: 1001 })).evidence.kind).toBe('missing');
  expect((await read('journal_read', { turnNumber: 8, field: 'playerAction' })).evidence.kind).toBe('missing');
  expect(state).toEqual(before);
});

it('已退场、别名、同名人物和不同认知来源可查，内部资料不等于主角亲历', async () => {
  const { state } = recallV2Fixture();
  state.npc.other = { ...npc('other'), name: '张三', relationshipText: '同名的邮差' };
  const base = state.npc.zhang.memories[0];
  state.npc.zhang.memories.push(
    { ...base, id: 'heard', text: '[转述]船夫欠钱', knowledgeSource: '渔民转告' },
    { ...base, id: 'possible', text: '[推测]他可能去了北方' },
    { ...base, id: 'seen', text: '在阁楼见面', knowledgeKind: 'observed' },
  );
  state.memories.formerNpcMemories = [{ name: '旧友', memories: [], summaries: [], knownInformation: [],
    relationshipNotes: [{ text: '离开前的争执', visibility: 'internal', turnId: 'history-10', at: gameTime }] }];
  const read = reader(GameStateSchema.parse(state));
  const people = await read('memory_recall', { person: '张三', layer: 'relationship' });
  expect(people.evidence.excerpt).toContain('同名的邮差');
  expect(people.evidence.excerpt).toContain('合作伙伴');
  const independent = await read('memory_recall', { person: '阿山', layer: 'npc' });
  for (const kind of ['observed', 'reported', 'suspected', 'unknown']) expect(independent.evidence.excerpt).toContain(kind);
  expect(independent.evidence.references).toContain('/memories/npcSummaries/zhang/0');
  expect(independent.data).toMatchObject({ rows: expect.arrayContaining([expect.objectContaining({
    source: '渔民转告', knowledgeKind: 'reported', visibility: 'npc_private', actors: expect.arrayContaining(['zhang']),
  })]) });
  const former = await read('memory_recall', { person: '旧友', layer: 'relationship' });
  expect(former.evidence.excerpt).toContain('离开前的争执');
  for (const layer of ['short', 'medium', 'long'] as const) {
    const archive = await read('memory_recall', { person: 'zhang', layer, turnId: 'history-130' });
    expect(archive.evidence.references).toEqual(['/memories/' + layer + '/0']);
    expect(archive.data).toMatchObject({ rows: [{ visibility: 'internal', sourceTurnIds: state.memories[layer][0].sourceTurnIds }] });
  }
});

it('按历史地点快照、游戏日期、组织、事件和时间线定位原始回合，旧档不补造日期', async () => {
  const { state } = recallV2Fixture();
  state.journal[129].scene = { worldClock: gameTime, locationAtTurn: { id: 'old-pier', name: '旧渡口' } };
  state.organizations['org-a'] = organizations[0];
  state.timeline[0].actorRefs.push({ kind: 'organization', id: 'org-a' });
  const read = reader(GameStateSchema.parse(state));
  const query = { location: '旧渡口', organization: '相关组织', person: '阿山', from: '2026-10-18', to: '2026-10-18', layer: 'journal' };
  const historical = await read('memory_recall', query);
  expect(historical.data).toMatchObject({ rows: [{ turnNumber: 130, linkedBy: '/timeline/0' }] });
  expect(historical.evidence.excerpt).toContain('原来的寻找计划需要改变');
  expect((await read('memory_recall', { ...query, from: '2026-10-19' })).evidence.kind).toBe('missing');
  const event = await read('memory_recall', { event: '账册护送', layer: 'journal', oldestFirst: true });
  expect(event.data).toMatchObject({ rows: [{ turnNumber: 30 }, { turnNumber: 90 }, { turnNumber: 160 }] });
  const timeline = await read('memory_recall', { organization: 'org-a', layer: 'timeline' });
  expect(timeline.data).toMatchObject({ rows: [{ knowledgeKind: 'established', sourceTurnIds: ['history-130'] }] });
});

it('长伴随人物的关键转折可以跨数百回合串联，同一回合的摘要与正文不重复增加原文条数', async () => {
  const { state } = longCompanionRecallFixture();
  const read = reader(state);
  for (const [query, expected] of [
    ['第一次见面的那天', [8]], ['搬家引发的争吵和后来的和解', [120, 160]], ['旧屋承诺后来有什么变化？', [220, 280]],
  ] as const) {
    const hit = await read('memory_recall', { query, layer: 'journal', person: '小晚', limit: 3 });
    const turns = (hit.data as { rows: { turnNumber: number }[] }).rows.map(row => row.turnNumber);
    expect(turns).toEqual(expect.arrayContaining([...expected]));
    expect(new Set(turns).size).toBe(turns.length);
  }
});

it('伴侣共同经历与修正可常规检索，日记只在明确请求后从既有归档取对应页', async () => {
  const { after } = diaryArchive(15);
  const segmentId = after.pureLove!.activeSegmentId!;
  const segment = after.pureLove!.segments[segmentId];
  segment.timeline.push({ id: 'trip', text: '一起去郊游', occurredAt: null, turnId: 'history-2', at: gameTime, reason: '补录',
    correction: { turnId: 'history-3', at: gameTime, reason: '更正地点' } });
  const state = GameStateSchema.parse(after);
  const game = vi.fn(async () => ({ state }));
  const read = reader(state, { game });
  const blocked = await read('diary_read', { id: 'PL_ARCHIVE_entry_0', allowDiary: true });
  expect(blocked.evidence.kind).toBe('missing');
  expect(game).not.toHaveBeenCalled();
  for (const tool of ['shared_experiences', 'memory_recall']) {
    const record = await read(tool, { query: '郊游', segmentId });
    expect(record.evidence.excerpt).toContain('更正地点');
    expect(record.data).toMatchObject({ rows: expect.arrayContaining([expect.objectContaining({
      sourceTurnIds: ['history-2', 'history-3'], segmentId,
    })]) });
    expect(JSON.stringify(record)).not.toContain('PL_ARCHIVE_start');
    expect((await read(tool, { query: '手写纪念' })).evidence.kind).toBe('missing');
  }
  const authorized = reader(state, { allowDiary: true, question: '查阅伴侣日记' });
  const list = await authorized('diary_read', { segmentId, npcId: 'npc-a', page: 1 });
  expect(list.data).toMatchObject({ total: 15, page: 1, pages: 2, rows: [{ id: 'PL_ARCHIVE_entry_2' }, { id: 'PL_ARCHIVE_entry_1' }, { id: 'PL_ARCHIVE_entry_0' }] });
  const id = 'PL_ARCHIVE_entry_0';
  const diary = await authorized('diary_read', { id, segmentId });
  expect(diary.evidence).toMatchObject({ layer: 'diary', excerpt: state.pureLove!.diaries[0].body });
  expect(diary.data).toMatchObject({ segmentId, npcId: 'npc-a', turnId: 'history-2' });
  expect((await authorized('diary_read', { id, segmentId: 'other' })).evidence.kind).toBe('missing');
  expect((await authorized('diary_read', { id, npcId: 'other' })).evidence.kind).toBe('missing');
  expect(state).toEqual(after);
});

it('原文、留存行动和日记预览都先脱敏后裁剪；UTF-16 续页不拆代理对', async () => {
  const { after: state } = diaryArchive(1);
  const secret = 'SyntheticCredentialNoLeak';
  state.journal[0].story.narrative = '先🦋' + secret + '结束';
  state.journal[0].playerAction = '玩家原话' + secret;
  state.pureLove!.diaries[0].body = '甲'.repeat(85) + secret;
  const read = reader(state, { allowDiary: true, secrets: [secret] });
  const first = await read('journal_read', { turnNumber: 1, limit: 2 });
  expect(first.evidence.excerpt).toBe('先🦋');
  expect(first.data).toMatchObject({ nextOffset: 3, redacted: true });
  const remaining = await read('journal_read', { turnNumber: 1, offset: 3, limit: 11 });
  expect(remaining.evidence.excerpt).not.toContain('Synthetic');
  expect((await read('journal_read', { turnNumber: 1, field: 'playerAction' })).evidence.excerpt).not.toContain(secret);
  expect((await read('diary_read', {})).evidence.excerpt).not.toContain('Synthetic');
  expect(JSON.stringify(await read('diary_read', { id: 'PL_ARCHIVE_entry_0', offset: 94 }))).not.toContain('Credential');
  expect((await reader(historyState(5))('memory_recall', { turnId: 'history-3', layer: 'short' })).evidence.references)
    .toEqual(['/journal/2/story/summary']);
});

it('自然语言中的本名、组织、地点及历史事件能沿正式关联找到只提别名或代词的正文，当前在场者不制造检索命中', async () => {
  const { state } = recallV2Fixture();
  state.npc.worker.onScene = true;
  state.organizations['org-a'] = { ...organizations[0], name: '远洋商会' };
  state.timeline[0].actorRefs.push({ kind: 'organization', id: 'org-a' });
  state.journal[24].scene = { worldClock: gameTime, locationAtTurn: { id: 'attic', name: '北岸仓库' } };
  const read = reader(GameStateSchema.parse(state));
  for (const [query, expected] of [
    ['张三最初的经历和最近的动向', [8, 25, 130, 199]],
    ['远洋商会最初的经过', [130]],
    ['北岸仓库发生了什么', [25]],
    ['账册护送这件事是怎么发展的', [30, 90, 160]],
  ] as const) {
    const hit = await read('memory_recall', { query, layer: 'journal', limit: 20 });
    expect(hit.data).toMatchObject({ rows: expect.arrayContaining(expected.map(turnNumber => expect.objectContaining({ turnNumber }))) });
  }
  expect((await read('memory_recall', { query: '哈雷彗星' })).evidence.kind).toBe('missing');
});

it('玩家原话只读已结算的可核实输入，不消费撤销点或混入当前草稿', async () => {
  const database = 'assistant-story-actions';
  const factory = new IDBFactory();
  const repository = await SaveRepository.open(database, factory);
  try {
    await repository.create(worldState());
    async function commit() {
      const draft = await completeDraft(repository, { variables: await elapsedVariables(repository, '继续日常生活', 60) });
      await repository.commitTurn(submission(draft, ''));
    }
    await commit();
    const { draft } = await repository.loadGame('save-a');
    await repository.bindTurnAction(draft!, '去公园散步', true, true);
    await commit();
    // Current commits keep the exact input. Simulate the older journal shape while preserving its undo suffix.
    const current = await repository.loadGame('save-a');
    const direct = await reader(current.state, { repository })('journal_read', { turnNumber: 2, field: 'playerAction' });
    expect(direct.evidence).toMatchObject({ excerpt: '去公园散步', references: ['/journal/1/playerAction'] });
    delete current.state.journal[1].playerAction;
    const db = await request(factory.open(database));
    try {
      await transaction(db, ['saves'], 'readwrite', tx => request(tx.objectStore('saves').put(current.state)));
    } finally {
      db.close();
    }
    const snapshot = await repository.loadGame('save-a');
    const read = reader(snapshot.state, { repository });
    const undo = await repository.undoStatus('save-a');
    const action = await read('journal_read', { turnNumber: 2, field: 'playerAction' });
    expect(action.evidence.excerpt).toBe('去公园散步');
    expect(action.evidence.references).toEqual(['turnUndo/' + snapshot.state.journal[1].turnId + '/input']);
    expect(await repository.undoStatus('save-a')).toEqual(undo);
    expect(await repository.loadGame('save-a')).toEqual(snapshot);
  } finally {
    repository.close();
  }
});

it('已归档的世界事件能按结果来源与主角知情快照分开查询，不将传闻当成事实', async () => {
  const state = historyState(200);
  state.retiredEvents.storm = {
    id: 'storm', status: 'resolved', retiredAt: gameTime, sourceTurnIds: ['history-40', 'history-63'],
    linkedTaskIds: [], predecessorEventIds: [],
    detail: {
      title: '暴雨救援', actorRefs: [{ kind: 'npc', id: 'npc-a' }], startAt: gameTime, resolvedAt: gameTime,
      visibility: 'partially_known', impact: 'major', resolutionText: '仓库内人员均已撤离',
      resultKnowledge: { facts: ['人员全部撤离'], reported: ['邻居说货单遗失'], suspected: ['可能有人误拿货单'] },
      protagonistKnowledge: { title: '暴雨救援', notice: '只收到警报', knowledgeKind: 'reported', worldUpdateTurnId: 'history-40' },
    },
  };
  const read = reader(GameStateSchema.parse(state));
  const event = await read('memory_recall', { event: '暴雨救援', layer: 'event' });
  expect(event.evidence.references).toContain('/retiredEvents/storm/detail/protagonistKnowledge');
  expect(event.evidence.excerpt).toContain('只收到警报');
  expect(event.data).toMatchObject({ rows: expect.arrayContaining([
    expect.objectContaining({ perspective: '主角已知快照', knowledgeKind: 'reported', sourceTurnIds: ['history-40'] }),
    ...['facts', 'reported', 'suspected'].map(knowledgeKind => expect.objectContaining({
      perspective: '事件结果 · 暴雨救援', knowledgeKind, visibility: 'partially_known',
    })),
  ]) });
  const history = await read('memory_recall', { event: 'storm', layer: 'journal' });
  expect(history.data).toMatchObject({ rows: [{ turnNumber: 63 }, { turnNumber: 40 }] });
});
