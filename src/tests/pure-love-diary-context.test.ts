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
  expect(bodies[0]).not.toMatch(/SECRET_|PL_ARCHIVE_|手写纪念|identity-npc-a|history-\d|ApplyPureLove/);
  return bodies[0];
}

it.each(['female', 'male'] as const)('%s 只用本人已知事实，触发时冻结的未确立关系与个人动态不会被后续回合改写', async gender => {
  const { before: state } = diaryArchive(2);
  const npc = state.npc[request.npcId];
  const { memories } = npcMemoryState(3).npc[request.npcId];
  memories[0].visibility = 'internal';
  memories[0].text = 'SECRET_internal';
  memories[1].knowledgeKind = 'suspected';
  memories[1].text = '[推测]明天也许会下雪';
  memories[2].knowledgeSource = 'SECRET_source';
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
      { knowledgeKind: 'suspected', text: memories[1].text }, { knowledgeKind: 'observed', text: memories[2].text },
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
