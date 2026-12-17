import { IDBFactory } from 'fake-indexeddb';
import { expect, it } from 'vitest';
import { diaryContext } from '../domain/pureLove/diaryContext';
import { GameStateSchema } from '../domain/state';
import { diaryMessages } from '../prompts/diary';
import { AiClient } from '../services/ai/client';
import { defaultAiConfig, newChannel } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';
import { requestSnapshot } from '../services/ai/snapshot';
import { parseBackup, serializeBackup } from '../services/storage/backup';
import { SaveRepository } from '../services/storage/saveRepository';
import { diaryArchive } from './fixtures/diaryArchive';
import { gameTime } from './fixtures/game';
import { npcMemoryState } from './fixtures/npcMemory';

const request = { npcId: 'npc-a', identityKey: 'identity-npc-a', segmentId: 'PL_ARCHIVE_segment', reason: '想记下值班的见闻' };

async function outbound(context: string) {
  const config = defaultAiConfig();
  const channel = { ...newChannel(), defaultModel: 'diary-model' };
  config.channels = [channel];
  config.routes.story = { channelId: channel.id, modelId: '' };
  const store = { getItem: () => 'SECRET_credential', setItem() {}, removeItem() {} };
  const vault = new CredentialVault(store, store);
  const bodies: string[] = [];
  const client = new AiClient(async (_url, init) => {
    bodies.push(String(init?.body));
    return Response.json({ choices: [{ message: { content: ' 晚风很凉。\n\n  明天休息。' }, finish_reason: 'stop' }] });
  });
  await client.generate(requestSnapshot(config, 'diary', vault), await diaryMessages(context));
  expect(bodies).toHaveLength(1);
  expect(bodies[0]).not.toMatch(/SECRET_|PL_ARCHIVE_|手写纪念|identity-npc-a|ApplyPureLove/);
  // Turn IDs belong to the requested source and selected texts only, never to archive notes.
  const { sourceTurnId, narrativeTurns, ...other } = JSON.parse(JSON.parse(bodies[0]).messages[1].content);
  expect(sourceTurnId).toMatch(/^history-\d+$/);
  expect(narrativeTurns).toBeInstanceOf(Array);
  expect(JSON.stringify(other)).not.toMatch(/history-\d/);
  return bodies[0];
}

it.each(['female', 'male'] as const)('%s 保留作者记忆的认知来源，未确立关系与个人动态不会被后续回合改写', async gender => {
  const { before: state } = diaryArchive(2);
  const npc = state.npc[request.npcId];
  const { memories } = npcMemoryState(3).npc[request.npcId];
  memories[0].visibility = 'internal';
  memories[0].text = 'SECRET_internal';
  memories[1].knowledgeKind = 'suspected';
  memories[1].text = '[推测]明天也许会下雪';
  memories[2].knowledgeSource = '交接班时亲眼看见';
  state.npc[request.npcId] = {
    ...npc, gender, kind: 'special', detailedBackground: '医专毕业', habits: ['晨跑'], activeGoals: ['轮班'],
    privateProfile: { bodyDescription: 'SECRET_profile' }, offscreenTaskIds: [], longTermMemories: [],
    knownInformation: [{ text: memories[0].text, learnedAt: memories[0].createdAtGameTime, source: 'SECRET_internal' }],
    memories,
  };
  state.npc['scene-person'].background = 'SECRET_other';
  state.protagonist.emotionText = 'SECRET_player';
  state.journal.at(-1)!.story.narrative = 'SECRET_story';
  state.journal.at(-1)!.story.summary = 'SECRET_summary';
  const segment = state.pureLove!.segments[request.segmentId];
  const source = { at: state.worldClock, turnId: 'history-3', reason: 'SECRET_evidence' };
  segment.innerThought = { ...source, text: '终于能休息了' };
  segment.activity = { ...source, text: '交接班', startedAt: null, expectedEndAt: null };
  segment.longTermGoals = { ...source, goals: ['经营诊所'] };
  segment.timeline.push({ ...source, text: '诊所里初次见面', id: 'SECRET_id', occurredAt: null });
  const settled = GameStateSchema.parse(state);
  const context = diaryContext(settled, request);
  const clock = state.worldClock;
  settled.worldClock = '2027-01-01T12:00:00Z';
  settled.pureLove!.segments[request.segmentId].innerThought!.text = 'SECRET_future';
  const { messages } = JSON.parse(await outbound(context));
  expect(messages).toHaveLength(2);
  expect(messages[0].role).toBe('system');
  for (const text of ['第一人称', '500–800', '800–1200', '1200–2000']) expect(messages[0].content).toContain(text);
  expect(messages[1]).toEqual({ role: 'user', content: context });
  expect(JSON.parse(context)).toMatchObject({
    worldClock: clock, reason: request.reason, relationship: { status: 'unconfirmed', description: npc.relationshipText },
    npc: { gender, name: npc.name, experience: '医专毕业', goals: ['轮班'], memories: [
      { knowledgeKind: 'suspected', text: memories[1].text }, { knowledgeKind: 'observed', text: memories[2].text, knowledgeSource: memories[2].knowledgeSource },
    ] },
    innerThought: { text: '终于能休息了' }, activity: { text: '交接班' }, longTermGoals: { goals: ['经营诊所'] },
    timeline: [{ text: '诊所里初次见面' }],
  });
});

it('末篇快照保留原段落最近更正的共同经历、纪念物和约定，排除新伴侣与过长旧记录', () => {
  const { before: state } = diaryArchive(2);
  const love = state.pureLove!, old = love.segments[request.segmentId];
  const latest = { at: state.worldClock, turnId: 'history-3', reason: 'SECRET_evidence' };
  const start = { ...latest, at: gameTime, turnId: 'history-1' };
  old.history.push({ ...start, status: 'dating' }, { ...latest, status: 'ended', endedBy: 'breakup' });
  old.status = 'ended';
  old.timeline = Array.from({ length: 100 }, (_, index) => ({
    ...start, id: 'timeline-' + index, occurredAt: null, text: index < 90 ? 'SECRET_old' : '散步'.repeat(5000),
  }));
  old.timeline[0].text = '更正后的告别地点';
  old.timeline[0].correction = latest;
  old.keepsakes.push({ ...latest, id: 'gift', name: '手帕', obtainedAt: null, description: '蓝色', meaning: '雨天', status: '归还' });
  old.promises.push({ id: 'visit', history: [
    { ...start, content: 'SECRET_original', status: 'pending' }, { ...latest, content: '探望', status: 'fulfilled' },
  ] });
  const next = state.npc['scene-person'];
  Object.assign(next, { gender: 'male', age: 29, name: 'SECRET_new' });
  love.activeSegmentId = 'new';
  love.segments.new = {
    npcId: next.id, identityKey: next.identityKey, id: 'new', origin: 'story', status: 'dating',
    history: [{ ...latest, status: 'dating' }], timeline: [], promises: [], jointPlans: [], keepsakes: [],
    innerThought: { ...latest, text: 'SECRET_new' },
  };
  const context = diaryContext(GameStateSchema.parse(state), request);
  expect(context).not.toContain('SECRET_');
  expect(context.length).toBeLessThan(5000);
  expect(context).toContain('更正后的告别地点');
  expect(JSON.parse(context)).toMatchObject({
    relationship: { status: 'ended', history: [{ status: 'dating' }, { endedBy: 'breakup' }] },
    keepsakes: [{ name: '手帕', status: '归还' }], promises: [{ content: '探望', status: 'fulfilled' }],
  });
  expect(() => diaryContext(state, { ...request, identityKey: next.identityKey })).toThrow();
});

it('千篇长文存取和备份保留全文，独立日记的实际出站请求与只保留最后一篇时逐字节相同', async () => {
  const { before, after } = diaryArchive();
  const repo = await SaveRepository.open('diary-archive', new IDBFactory());
  try {
    const data = { state: after };
    await repo.importBackup(data, (await repo.compareBackup(data)).confirmation);
    const loaded = await repo.load(after.saveId);
    expect(loaded.pureLove!.diaries).toEqual(after.pureLove!.diaries);
    const file = await serializeBackup(await repo.exportBackup([after.saveId]), 'test');
    const { entries: [entry] } = await parseBackup(file);
    if (!entry.ok) throw Error(entry.error);
    expect(entry.state.pureLove!.diaries).toEqual(after.pureLove!.diaries);
    const context = diaryContext(entry.state, request);
    const latest = after.pureLove!.diaries.at(-1)!;
    expect(JSON.parse(context)).toEqual({ ...JSON.parse(diaryContext(before, request)), lastDiaryAt: latest.at });
    before.pureLove!.diaries = [latest];
    expect(await outbound(context)).toBe(await outbound(diaryContext(before, request)));
  } finally {
    repo.close();
  }
});

it.each([
  { limit: undefined, count: 10 }, { limit: 5, count: 5 }, { limit: 20, count: 20 },
  { limit: 80, count: 22 }, { limit: 0, count: 0 },
])('实际日记请求从稀疏正文中取最近 $count 回合，设置 $limit，只按登记姓名与别名匹配', async ({ limit, count }) => {
  const { before: state } = diaryArchive(99);
  const author = state.npc[request.npcId];
  author.aliases = ['小宁(值班)'];
  author.addressing = { playerToNpc: '陈大夫' };
  const hits = [1, 4, 5, 8, 12, 17, 20, 22, 28, 31, 34, 39, 42, 43, 49, 50, 62, 71, 73, 88, 95, 100];
  const references = [];
  for (const [index, row] of state.journal.entries()) {
    const turnNumber = index + 1;
    const at = new Date(Date.parse(gameTime) - (100 - turnNumber) * 86400000).toISOString();
    row.scene = { worldClock: at, locationId: state.protagonist.locationId };
    row.story.summary = '陈宁 SECRET_summary';
    row.playerAction = '陈宁 SECRET_action';
    row.story.variableGuide = [{ group: 'npc', observedFact: '陈宁 SECRET_variables', textEvidence: '陈宁' }];
    if (!hits.includes(turnNumber)) {
      row.story.narrative = '陈大夫、小宁值班 SECRET_nonmatch';
      continue;
    }
    const name = index % 2 ? author.aliases[0] : author.name;
    row.story.narrative = [name, '只有主角心里明白的那件事。', name, '夜班。'.repeat(turnNumber === 95 ? 6000 : 1),
      '　　窗外起风了。', '【原文完】'].join('\n\n');
    references.push({ turnId: row.turnId, turnNumber, worldClock: at, narrative: row.story.narrative });
  }
  const context = diaryContext(GameStateSchema.parse(state), request, limit);
  const { messages } = JSON.parse(await outbound(context));
  const data = JSON.parse(messages[1].content);
  expect(data).toMatchObject({ diaryReferenceTurns: limit ?? 10, sourceTurnNumber: 100, sourceTurnId: 'history-100' });
  expect(data.narrativeTurns).toEqual(references.slice(references.length - count));
});

it('旧档没有场景时间时照录全文，不推测日期，不因来源回合未命中而遗漏较早的正文', async () => {
  const { before: state } = diaryArchive(99);
  const selected = state.journal[2];
  const { messages } = JSON.parse(await outbound(diaryContext(state, request)));
  const snapshot = JSON.parse(messages[1].content);
  expect(snapshot.sourceTurnId).toBe('history-100');
  expect(snapshot.narrativeTurns).toEqual([{
    turnId: selected.turnId, turnNumber: 3, worldClock: null, narrative: selected.story.narrative,
  }]);
});

it('独立创作指引用人物口吻消化时间空白与不同视角，篇幅随表达需要', async () => {
  const [system] = await diaryMessages('{}');
  expect(system.role).toBe('system');
  for (const phrase of ['第一人称', '翻开日记的契机', '整篇都不出现', '没有被正文记录的日常',
    '亲历', '猜测的不确定', '主角没说出口的心事', '旁白', '不在日记里擅自敲定', '说完就停'])
    expect(system.content).toContain(phrase);
  expect(system.content).not.toContain('写作缘由仅供选材');
  expect(system.content).not.toContain('不能据此认定事实');
});
