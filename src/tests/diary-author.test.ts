import { expect, it } from 'vitest';
import { npcMemoryPolicy, parseNpcSummary } from '../domain/memories/npcMemory';
import { diaryContext } from '../domain/pureLove/diaryContext';
import { GameStateSchema, type GameState } from '../domain/state';
import { diaryMessages } from '../prompts/diary';
import { AiClient } from '../services/ai/client';
import { defaultAiConfig, newChannel } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';
import { payloadMessages } from '../services/ai/inspection';
import { requestSnapshot } from '../services/ai/snapshot';
import { diaryArchive } from './fixtures/diaryArchive';
import { gameTime, npc } from './fixtures/game';
import { npcMemoryState } from './fixtures/npcMemory';

const target = { npcId: 'npc-a', identityKey: 'identity-npc-a', segmentId: 'PL_ARCHIVE_segment', reason: '下夜班后睡不着' };

async function outgoing(input: GameState) {
  const state = GameStateSchema.parse(input);
  const before = structuredClone(state);
  const channel = { ...newChannel('gemini'), defaultModel: 'diary-model' };
  const config = defaultAiConfig();
  config.channels = [channel];
  config.routes.story = { channelId: channel.id, modelId: '' };
  const store = { getItem: () => 'SKIP_key', setItem() {}, removeItem() {} };
  const vault = new CredentialVault(store, store);
  const requests: string[] = [];
  const client = new AiClient(async (_url, init) => {
    requests.push(String(init?.body));
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '又到换班的时候了。' }] } }] });
  });
  await client.generate(requestSnapshot(config, 'diary', vault), await diaryMessages(diaryContext(state, target)));
  expect(state).toEqual(before);
  expect(requests).toHaveLength(1);
  expect(requests[0]).not.toMatch(/SKIP_|PL_ARCHIVE_|手写纪念/);
  const user = payloadMessages(JSON.parse(requests[0]), 'gemini').find(message => message.role === 'user');
  return JSON.parse(user!.content);
}

it('特殊人物按本人资料提供职业成长、习惯、健康与社会联系，不展开他人档案或私密字段', async () => {
  const { after: state } = diaryArchive(3);
  const experience = '在县城长大。'.repeat(100) + '从医专毕业后在急诊科工作。';
  state.npc['scene-person'].background = 'SKIP_他人背景';
  state.npc.hidden = { ...npc('hidden'), protagonistOnly: true };
  const friend = { name: '杨岚', relationship: '同窗', description: '在同一家医院上班。' };
  state.npc[target.npcId] = {
    ...state.npc[target.npcId], kind: 'special', gender: 'male', identity: '夜班护士', aliases: ['小宁'],
    appearance: '头发剪得很短', healthText: '感冒初愈', skills: ['急救'], background: '家里经营药房',
    addressing: { npcToPlayer: '林老师' }, temperament: '直率，说话爱用短句',
    usualLocations: [{ role: 'work', locationId: 'chongqing', knownToProtagonist: false }],
    detailedBackground: experience, activeGoals: ['备考'], habits: ['夜班后去跑步'],
    relationshipNetwork: [{ ...friend, npcId: 'scene-person' }, { ...friend, npcId: 'hidden', description: 'SKIP_主角专属' }],
    privateProfile: { bodyDescription: 'SKIP_私密资料' }, longTermMemories: [], offscreenTaskIds: [],
  };
  expect((await outgoing(state)).npc).toMatchObject({
    name: '陈宁', aliases: ['小宁'], gender: 'male', age: 28, identity: '夜班护士', background: '家里经营药房',
    experience, temperament: '直率，说话爱用短句', appearance: '头发剪得很短', health: '感冒初愈',
    skills: ['急救'], goals: ['备考'], habits: ['夜班后去跑步'], addressing: { npcToPlayer: '林老师' },
    location: '重庆', usualLocations: [{ role: 'work', name: '重庆' }], relationshipNetwork: [friend],
  });
});

it('普通人物同步读取本人近期、命中正文来源的旧记忆及长期总结，保留时间和认知出处', async () => {
  const count = 35;
  const { after: state } = diaryArchive(count);
  const author = state.npc[target.npcId];
  const { memories } = npcMemoryState(count).npc[author.id];
  const source = memories[0], recent = memories.at(-1)!;
  Object.assign(source, { text: '[转述]社区周末要办义诊', knowledgeKind: 'reported', knowledgeSource: '护士长在换班时提及' });
  const recentText = '[推测]' + '对排班的想法。'.repeat(100) + '这周末可能也要上夜班';
  Object.assign(recent, { text: recentText, knowledgeKind: 'suspected', knowledgeSource: '根据换班表推测' });
  const batch = { saveId: state.saveId, saveCreatedAt: state.createdAt, npcId: author.id,
    identityKey: author.identityKey, entries: [source] };
  const summaries = parseNpcSummary(JSON.stringify({
    summaries: [{ groupId: 'reported:npc_private', text: '曾听说有周末义诊的安排。' }], unresolved: [], contradictions: [],
  }), batch, 'summary');
  const legacy = { ...summaries[0], id: 'legacy', text: '早年帮家里看店', npcProvenance: undefined };
  const internal = memories[count - 3];
  Object.assign(internal, { visibility: 'internal', text: 'SKIP_内部记忆', knowledgeSource: 'SKIP_内部出处' });
  state.memories.npcSummaries[author.id] = [legacy, ...summaries, {
    ...legacy, id: 'internal', visibility: 'internal', text: 'SKIP_内部总结',
    createdAtGameTime: internal.createdAtGameTime, sourceTurnIds: internal.sourceTurnIds,
    npcProvenance: { npcId: author.id, identityKey: author.identityKey, sourceMemoryIds: [internal.id],
      knowledgeKind: 'observed', sourceVisibility: 'internal' },
  }];
  state.memories.npcSummaries['scene-person'] = [{ ...legacy, id: 'other', text: 'SKIP_他人总结' }];
  state.npc.hidden = { ...npc('hidden'), protagonistOnly: true };
  memories[count - 2].affectedEntityRefs.push({ kind: 'npc', id: 'hidden' });
  memories[count - 2].text = 'SKIP_主角专属记忆';
  // The only narrative mentioning this author is history-3. Store rows out of chronological order.
  const recalled = memories[2];
  author.memories = memories.slice().reverse();
  const data = (await outgoing(state)).npc;
  expect(data.memories).toHaveLength(npcMemoryPolicy.contextRawLimit);
  expect(data.memories[0]).toMatchObject({ text: recalled.text, at: recalled.createdAtGameTime, knowledgeKind: 'observed' });
  expect(data.memories.at(-1)).toMatchObject({ text: recent.text, at: recent.createdAtGameTime,
    knowledgeKind: 'suspected', knowledgeSource: recent.knowledgeSource });
  expect(data.longTermMemories).toEqual([
    { at: legacy.createdAtGameTime, text: legacy.text, knowledgeKind: 'unknown' },
    { at: source.createdAtGameTime, text: summaries[0].text, knowledgeKind: 'reported', knowledgeSources: [source.knowledgeSource] },
  ]);
});

it('重新建立关系后仍保留本人的已知子女，排除内部和其他伴侣的亲子记录', async () => {
  const { after: state } = diaryArchive(3);
  const love = state.pureLove!, current = love.segments[target.segmentId];
  const source = { at: gameTime, turnId: 'history-1', reason: 'SKIP_登记依据' };
  for (const id of ['prior', 'other']) {
    const parent = state.npc[id === 'prior' ? target.npcId : 'scene-person'];
    love.segments[id] = { ...current, id, npcId: parent.id, identityKey: parent.identityKey, status: 'ended',
      history: [current.history[0], { ...source, status: 'ended', endedBy: 'unbound' }] };
  }
  for (const id of ['known', 'internal', 'unrelated']) {
    const segment = love.segments[id === 'unrelated' ? 'other' : 'prior'];
    const child = state.npc[id] = { ...npc(id), name: id === 'known' ? '阿禾' : 'SKIP_' + id,
      gender: 'female', age: 7, background: 'SKIP_子女背景' };
    love.children.push({ ...source, segmentId: segment.id, parentNpcId: segment.npcId, childNpcId: id,
      childIdentityKey: child.identityKey, kinship: 'adoptive', bornAt: '2019-05-05T12:00:00Z',
      protagonistParentage: 'confirmed', visibility: id === 'internal' ? 'internal' : 'player_known' });
  }
  expect((await outgoing(state)).children).toEqual([{ name: '阿禾', age: 7, gender: 'female',
    kinship: 'adoptive', bornAt: '2019-05-05T12:00:00Z', protagonistParentage: 'confirmed' }]);
});
