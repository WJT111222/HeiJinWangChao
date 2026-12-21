import { IDBFactory } from 'fake-indexeddb';
import { afterEach, expect, it, vi } from 'vitest';
import { bookSources } from '../domain/blackbook';
import { recallJournal } from '../domain/memories/recall';
import { seedTopic } from '../domain/phoneTopic';
import { GameStateSchema, type GameState } from '../domain/state';
import { emptyPureLove } from '../domain/pureLove/schema';
import { projectTurn } from '../domain/turnProjection';
import { selectVariableDomains } from '../prompts/variableDomains';
import { selectWorldDomains } from '../prompts/worldDomains';
import { readPromptResource } from '../prompts/loader';
import { promptOverridesKey } from '../prompts/overrides';
import { stageResponses } from '../services/ai/stageResponses';
import { defaultSettings } from '../ui/settings/model';
import { captureRequest } from './fixtures/promptRequestScenarios';
import { organizationDomainFixture } from './fixtures/organizationDomainScenarios';
import { diaryArchive as archive } from './fixtures/diaryArchive';
import { defaultAiConfig, newChannel } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';
import { requestSnapshot } from '../services/ai/snapshot';
import { AiClient } from '../services/ai/client';
import { parseSceneWithClockRepair } from '../services/ai/clockRepair';
import { SaveRepository } from '../services/storage/saveRepository';
import { expandBook, refreshBook } from '../workflows/blackbook';
import { sendGroupChat } from '../workflows/groupChat';
import { StageGuard } from '../workflows/stageGuard';
import { compressionState } from './fixtures/compression';
import { npcMemoryState } from './fixtures/npcMemory';
import { MemoryMaintenance } from '../workflows/memoryMaintenance';
import { privateChatMessages } from '../workflows/phoneChat';
import { prepareTheater, theaterMessages } from '../workflows/theater';
import { composeSystemShop } from '../workflows/systemShop';
import { createSystemConfig, initializeSystem } from '../domain/systemFlow/templates';

const settings = defaultSettings();
const stages = ['story', 'entities', 'variables', 'world'] as const;
const forbidden = /ApplyHarem|HAREM_WORLD_POLICY|harem\.changes|后宫专属事实|家庭总体局势|relationshipMode|diaries|PL_ARCHIVE_(?!segment)/;
type Scenario = ReturnType<typeof organizationDomainFixture>;

afterEach(() => {
  vi.unstubAllGlobals();
  stageResponses.clear();
});

async function outbound(stage: typeof stages[number], state: GameState, draft: Scenario['draft']) {
  const domains = stage === 'story' ? undefined : stage === 'world'
    ? selectWorldDomains(projectTurn(state, draft), draft).domains
    : selectVariableDomains(state, draft, stage).domains;
  const result = await captureRequest({ stage, state, draft, settings, mode: draft.turnKind, userInput: draft.userInput, domains }, 'openai');
  return result.request.body;
}

function withoutTextCatalog(body: string) {
  const request = JSON.parse(body) as { messages: { role: string; content: string }[] };
  const message = request.messages.find(row => row.content.startsWith('<STABLE_GAME_CONTEXT>\n'))!;
  const [open, json, close] = message.content.split('\n');
  const context = JSON.parse(json);
  expect(context).toHaveProperty('TEXT_COMMAND_CATALOG');
  delete context.TEXT_COMMAND_CATALOG;
  message.content = [open, JSON.stringify(context), close].join('\n');
  return request;
}

it.each([
  ['exploration', 0], ['exploration', 2], ['adventure', 0], ['adventure', 2],
] as const)('%s 已有 %s 回合，未绑定纯爱档隔离后宫命令，旧档与显式后宫的请求逐字节一致', async (mode, turns) => {
  const { state, draft } = organizationDomainFixture(mode, turns, [], []);
  state.haremGenderPreference = 'any';
  const pure = GameStateSchema.parse({ ...state, relationshipMode: 'pureLove', pureLove: emptyPureLove() });
  for (const stage of stages) {
    const legacy = await outbound(stage, state, draft);
    const body = await outbound(stage, pure, draft);
    // Read harem after pure love to catch a shared catalog cache mutated by the previous request.
    expect(await outbound(stage, { ...state, relationshipMode: 'harem' }, draft)).toBe(legacy);
    expect(body).not.toMatch(forbidden);
    expect(body).toContain('haremGenderPreference');
    expect(legacy).not.toMatch(/PURE_LOVE_CONTEXT|pureLove\.changes|ApplyPureLove|DIARY_TARGETS|diaryRequest|lastDiaryAt/);
    if (stage !== 'entities') expect(body).not.toMatch(/pureLove\.changes|ApplyPureLoveChanges|removeChild/);
    if (stage !== 'world') expect(body).not.toContain('ApplyPureLoveBackground');
    if (stage === 'entities') {
      expect(legacy).toContain('后宫专属事实');
      expect(legacy).toContain('ApplyHaremChanges');
      expect(body).toContain('pureLove.changes');
      expect(body).toContain('privateProfile');
      expect(body).toContain('affinityChange');
    } else if (stage === 'world') {
      expect(legacy).toContain('ApplyHaremBackground');
      expect(body).toContain('ApplyPureLoveBackground');
      expect(body).toContain('diaryRequest');
      expect(body).not.toContain('\\"DIARY_TARGETS\\":');
      expect(body.length).toBeLessThan(legacy.length);
      expect(body).toContain('RecordNpcMemory');
    } else if (stage === 'story') {
      expect(body).toContain('PURE_LOVE_CONTEXT');
      expect(body).not.toContain('ApplyPureLove');
    } else {
      expect(legacy).toContain('harem.changes');
      expect(legacy).toContain('ApplyHaremChanges');
      expect(withoutTextCatalog(body)).toEqual(withoutTextCatalog(legacy));
    }
  }
});

it('沿用已保存 NPC 模板时只排除内置后宫段，保留玩家补充', async () => {
  const id = 'variableGroups.npc_ordinary.update';
  const text = (await readPromptResource(id)).replace('确认已有独立子女 NPC ', '玩家补充：保留本段。\n确认已有独立子女 NPC ');
  const raw = JSON.stringify({ overrides: { [id]: text } });
  vi.stubGlobal('localStorage', { getItem: (key: string) => key === promptOverridesKey ? raw : null });
  const { state, draft } = organizationDomainFixture('exploration', 2, [], []);
  const body = await outbound('entities', { ...state, relationshipMode: 'pureLove', pureLove: emptyPureLove() }, draft);
  expect(body).toContain('玩家补充：保留本段。');
  expect(body).not.toMatch(forbidden);
});

it('纯过去视角的 World 请求说明只读，回顾不改变当前伴侣动态', async () => {
  const { before: state, draft } = archive();
  const segment = state.pureLove!.segments.PL_ARCHIVE_segment;
  const proof = { npcId: segment.npcId, perspectiveRequest: '切换到陈宁的视角', pastRequest: '回顾昨天的值班',
    temporalScope: 'past_only', currentPlotAdvances: false };
  draft.userInput = proof.perspectiveRequest + '，' + proof.pastRequest;
  draft.story!.variableGuide = [{ group: 'time', subjectHint: 'time:retrospective',
    observedFact: JSON.stringify(proof), textEvidence: '昨天的值班' }];
  const body = await outbound('world', state, draft);
  expect(body).toContain('纯过去视角不更新当前伴侣动态。');
  expect(body).toContain('past_only');
  expect(body).not.toContain('\\"DIARY_TARGETS\\":');
  expect(projectTurn(state, draft).pureLove).toEqual(state.pureLove);
  expect(() => projectTurn(state, draft, [{ type: 'ApplyPureLoveBackground', commandId: 'observe',
    npcId: segment.npcId, identityKey: segment.identityKey, segmentId: segment.id, expectedRevision: state.revision,
    evidence: '昨日值班', changes: { innerThought: '准备交班。' } }])).toThrow(expect.objectContaining({ code: 'STAGE_PERMISSION' }));
});

it('一千篇长日记仅使 World 获知最近一次写作时间，其余实际请求及召回内容逐字节不变', async () => {
  const { before, after, draft } = archive();
  expect(after.pureLove?.diaries).toHaveLength(1000);
  for (const stage of stages) {
    const cues = { stage, playerInput: '蓝色钥匙，手写纪念，PL_ARCHIVE_start_77' };
    const recall = recallJournal(after, 3, cues);
    expect(recall).toEqual(recallJournal(before, 3, cues));
    expect(JSON.stringify(recall.recalledTurns)).toContain('蓝色钥匙');
    expect(JSON.stringify(recall.recalledTurns)).not.toMatch(/手写纪念|PL_ARCHIVE_/);
    const body = await outbound(stage, after, draft);
    expect(body).not.toMatch(forbidden);
    if (stage === 'variables') expect(body).not.toContain('PL_ARCHIVE_segment');
    else expect(body).toContain('PL_ARCHIVE_segment');
    const empty = await outbound(stage, before, draft);
    if (stage !== 'world') {
      expect(body).not.toMatch(/DIARY_TARGETS|diaryRequest|lastDiaryAt/);
      expect(body).toBe(empty);
      continue;
    }
    const latest = after.pureLove!.diaries.at(-1)!;
    expect(empty).toContain('\\"lastDiaryAt\\":null');
    expect(body).toBe(empty.replace('\\"lastDiaryAt\\":null', '\\"lastDiaryAt\\":\\"' + latest.at + '\\"'));
    before.pureLove!.diaries = [latest];
    expect(await outbound(stage, before, draft)).toBe(body);
  }
});

it('关闭自动日记后不发送对象或上次写作时间，伴侣常规动态仍可用', async () => {
  const { before, after, draft } = archive();
  before.pureLove!.autoDiary = after.pureLove!.autoDiary = false;
  const body = await outbound('world', after, draft);
  expect(body).toBe(await outbound('world', before, draft));
  expect(body).not.toContain('\\"DIARY_TARGETS\\":');
  expect(body).toContain('ApplyPureLoveBackground');
  expect(body).toContain('PL_ARCHIVE_segment');
});

function auxiliaryChannel() {
  const config = defaultAiConfig(), channel = { ...newChannel(), defaultModel: 'test-model' };
  config.channels = [channel];
  config.routes.story = { channelId: channel.id, modelId: '' };
  const store = { getItem: () => 'mock-credential', setItem() {}, removeItem() {} };
  return { config, vault: new CredentialVault(store, store) };
}

async function auxiliaryRequests(state: GameState, draft: Scenario['draft']) {
  const { config, vault } = auxiliaryChannel();
  const bodies: string[] = [];
  const client = new AiClient(async (_url, init) => {
    bodies.push(String(init?.body));
    return Response.json({}, { status: 401 });
  });
  const runner = new MemoryMaintenance({
    load: async () => state,
    loadMemoryContext: async () => ({ state, lineage: { saveId: state.saveId, epoch: 'mock-epoch' }, paused: false }),
    checkMemoryLineage: async () => {},
    saveMemoryCompression: async () => { throw Error('unexpected save'); },
    saveNpcSummary: async () => { throw Error('unexpected save'); },
  }, client, async (_id, work) => work());
  const failure = { code: 'authorization' };
  for (const kind of ['short', 'medium', 'npc'] as const) {
    await expect(runner.run({ saveId: state.saveId, config, vault, timeoutSeconds: 10, kind,
      npcId: kind === 'npc' ? 'npc-a' : undefined })).rejects.toMatchObject(failure);
  }
  const phone = await privateChatMessages(state, undefined, 'npc-a', '近况如何', settings);
  await expect(client.generate(requestSnapshot(config, 'phone', vault), phone)).rejects.toMatchObject(failure);
  const project = await prepareTheater({ title: '', theme: '新城', target: 1500, perspective: 'third', stream: false }, settings, config, vault);
  const theater = theaterMessages(project(state), 'initial');
  await expect(client.generate(requestSnapshot(config, 'theater', vault), theater)).rejects.toMatchObject(failure);
  const shop = await composeSystemShop({ ...state, system: initializeSystem(createSystemConfig('custom')) });
  await expect(client.generate(requestSnapshot(config, 'variables', vault), shop.messages)).rejects.toMatchObject(failure);
  const repairSettings = defaultSettings();
  repairSettings.runtime.failureAutoRetry = true;
  await expect(parseSceneWithClockRepair('<命令>\nset worldClock = "半小时后"\n</命令>', {
    state, draft, settings: repairSettings, client, snapshot: requestSnapshot(config, 'variables', vault),
    secrets: ['mock-credential'], budgetAvailable: true, originalResponseId: 'fixture-clock', generation: stageResponses.generation(),
  })).rejects.toMatchObject(failure);
  expect(bodies).toHaveLength(7);
  expect(bodies.join('')).not.toMatch(forbidden);
  expect(bodies.join('')).not.toMatch(/PURE_LOVE_CONTEXT|PL_ARCHIVE_|pureLove|ApplyPureLove|removeChild|childNpcId|lastDiaryAt|diaryRequest|DIARY_TARGETS/);
  return bodies;
}

it('千篇日记不进入短期、中期与 NPC 记忆总结、私聊、小剧场、系统商城或时钟补算的出站请求', async () => {
  const { before, after, draft } = archive();
  for (const state of [before, after]) {
    state.memories.short = compressionState().memories.short;
    state.memories.medium = compressionState('medium').memories.medium.map((row, i) => ({
      ...row, id: 'medium-' + i, sourceTurnIds: [state.journal[50 + i].turnId],
    }));
    state.npc['npc-a'].memories = npcMemoryState().npc['npc-a'].memories;
  }
  expect(await auxiliaryRequests(after, draft)).toEqual(await auxiliaryRequests(before, draft));
});

it('千篇日记不进入小黑书刷新及帖子、群聊邀请、调度或独立回复', async () => {
  const { before, after } = archive();
  const members = ['npc-a', 'scene-person'];
  const groupId = crypto.randomUUID();
  const { config, vault } = auxiliaryChannel();
  async function capture(state: GameState) {
    const repo = await SaveRepository.open('diary-phone', new IDBFactory());
    try {
      for (const id of members) state.npc[id].phoneContact = { status: 'known' };
      seedTopic(state, { commandId: 'news', title: '夜市', summary: '渡口开市', related: false,
        expiresAt: '2099-01-01T00:00:00Z' }, state.journal.at(-1)!.turnId);
      await repo.importBackup({ state }, (await repo.compareBackup({ state })).confirmation);
      const input = async () => {
        const live = await repo.loadGame(state.saveId);
        return { ...live, instance: live.instance ?? null, config, vault, settings };
      };
      const bodies: string[] = [];
      const client = new AiClient(async (_url, init) => {
        const body = String(init?.body);
        bodies.push(body);
        const data = JSON.parse(JSON.parse(body).messages.at(-1).content);
        if (!data.group) return Response.json({}, { status: 401 });
        const result = !data.npc ? members.map(npcId => ({ npcId, status: 'reply' }))
          : data.group.action.type === 'create' ? { npcId: data.npc.id, status: 'joined' }
          : { npcId: data.npc.id, status: 'replied', text: '知道了' };
        return Response.json({ choices: [{ message: { content: JSON.stringify(result) }, finish_reason: 'stop' }] });
      });
      const live = await input();
      const topics = bookSources(live.state, live.instance).topics;
      await expect(refreshBook(repo, new StageGuard(), live, client)).rejects.toMatchObject({ code: 'authorization' });
      await expect(expandBook(repo, new StageGuard(), live, topics, client)).rejects.toMatchObject({ code: 'authorization' });
      await sendGroupChat(repo, new StageGuard(), { ...live, groupId,
        action: { type: 'create', name: '渡口', category: '工作', invitees: members } }, client);
      await sendGroupChat(repo, new StageGuard(), { ...await input(), groupId,
        action: { type: 'message', text: '一起出发' } }, client);
      expect(bodies).toHaveLength(7);
      expect(bodies.join('')).not.toMatch(/PL_ARCHIVE_|手写纪念|lastDiaryAt|diaryRequest|DIARY_TARGETS/);
      return bodies;
    } finally {
      repo.close();
    }
  }
  expect(await capture(after)).toEqual(await capture(before));
});

it('现场与场外不转发纯爱命令，场外读取生效的关系投影，普通 NPC 关系命令继续转发', async () => {
  const { state, draft } = organizationDomainFixture('exploration', 2, [], []);
  const npcId = 'npc-a', identityKey = state.npc[npcId].identityKey;
  Object.assign(state.npc[npcId], { gender: 'female', age: 28 });
  state.relationshipMode = 'pureLove';
  state.pureLove = emptyPureLove();
  state.contactNpcIds.push(npcId);
  const evidence = '两人明确确认，从今天起正式成为恋人。';
  draft.story!.narrative = evidence;
  const candidate = { storyRevision: draft.storyRevision, candidateRevision: 1, requestRevision: 0 };
  const relationshipCommandId = 'ordinary-npc-relationship', expectedRevision = state.revision;
  draft.entities = {
    ...candidate, validation: 'structural', contactedNpcIds: [npcId],
    result: { unresolved: [], rejectedSuggestions: [], commands: [
      { type: 'UpdateNpc', commandId: relationshipCommandId, npcId, expectedRevision, evidence, changes: { relationshipText: '恋人' } },
      { type: 'ApplyPureLoveChanges', commandId: 'PL_ARCHIVE_transaction', expectedRevision, evidence, changes: [
        { op: 'establish', npcId, identityKey, status: 'dating', mutual: true, quote: evidence, relationshipCommandId, segmentId: 'PL_ARCHIVE_segment' },
      ] },
    ] },
  };
  draft.stageStatus.entities = 'ready';
  const variables = await outbound('variables', state, draft);
  draft.variables = { ...candidate, validation: 'validated', basedOnEntityRevision: 1, result: { commands: [], rejectedSuggestions: [], unresolved: [] } };
  draft.stageStatus.variables = 'ready';
  expect(projectTurn(state, draft).pureLove?.activeSegmentId).toBe('PL_ARCHIVE_segment');
  const world = await outbound('world', state, draft);
  expect(variables).not.toMatch(/PL_ARCHIVE_segment|PURE_LOVE_CONTEXT/);
  expect(world).toContain('PL_ARCHIVE_segment');
  expect(world).toContain('dating');
  expect(world).toContain('\\"DIARY_TARGETS\\":[{');
  expect(world).toContain('\\"lastDiaryAt\\":null');
  for (const body of [variables, world]) {
    expect(body).not.toMatch(/ApplyPureLoveChanges|PL_ARCHIVE_transaction/);
    expect(body).toContain(relationshipCommandId);
    expect(body).not.toMatch(forbidden);
  }
});
