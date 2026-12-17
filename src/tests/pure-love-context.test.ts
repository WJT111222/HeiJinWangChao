import { afterEach, expect, it, vi } from 'vitest';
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
import { gameTime } from './fixtures/game';
import { defaultAiConfig, newChannel } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';
import { requestSnapshot } from '../services/ai/snapshot';
import { AiClient } from '../services/ai/client';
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
    expect(legacy).not.toMatch(/PURE_LOVE_CONTEXT|pureLove\.changes|ApplyPureLove/);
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
      expect(body.length).toBeLessThan(legacy.length);
      expect(body).toContain('RecordNpcMemory');
    } else if (stage === 'story') {
      expect(body).toContain('PURE_LOVE_CONTEXT');
      expect(body).not.toContain('ApplyPureLove');
    } else expect(body).toBe(legacy);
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

function archive() {
  const { state, draft } = organizationDomainFixture('exploration', 1001, [], []);
  const npcId = 'npc-a', identityKey = state.npc[npcId].identityKey;
  Object.assign(state.npc[npcId], { gender: 'female', age: 28 });
  state.contactNpcIds.push(npcId);
  const pureLove = emptyPureLove();
  const segmentId = 'PL_ARCHIVE_segment';
  pureLove.activeSegmentId = segmentId;
  pureLove.segments[segmentId] = {
    id: segmentId, npcId, identityKey, origin: 'manual', status: 'unconfirmed',
    history: [{ at: gameTime, turnId: state.journal[0].turnId, status: 'unconfirmed', reason: 'PL_ARCHIVE_history' }],
    timeline: [], keepsakes: [], promises: [], jointPlans: [],
  };
  const before = GameStateSchema.parse({ ...state, relationshipMode: 'pureLove', pureLove });
  const body = '手写纪念'.repeat(200);
  pureLove.diaries = state.journal.slice(1).map(({ turnId }, index) => ({
    id: 'PL_ARCHIVE_entry_' + index, segmentId, npcId, identityKey, turnId,
    at: new Date(Date.parse(gameTime) + (index + 1) * 60000).toISOString(),
    body: 'PL_ARCHIVE_start_' + index + body + 'PL_ARCHIVE_end_' + index,
  }));
  const after = GameStateSchema.parse({ ...state, relationshipMode: 'pureLove', pureLove });
  return { before, after, draft };
}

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
  expect(projectTurn(state, draft).pureLove).toEqual(state.pureLove);
  expect(() => projectTurn(state, draft, [{ type: 'ApplyPureLoveBackground', commandId: 'observe',
    npcId: segment.npcId, identityKey: segment.identityKey, segmentId: segment.id, expectedRevision: state.revision,
    evidence: '昨日值班', changes: { innerThought: '准备交班。' } }])).toThrow(expect.objectContaining({ code: 'STAGE_PERMISSION' }));
});

it('一千篇长日记不改变四阶段实际请求或召回内容', async () => {
  const { before, after, draft } = archive();
  expect(after.pureLove?.diaries).toHaveLength(1000);
  for (const stage of stages) {
    const body = await outbound(stage, after, draft);
    expect(body).not.toMatch(forbidden);
    if (stage === 'variables') expect(body).not.toContain('PL_ARCHIVE_segment');
    else expect(body).toContain('PL_ARCHIVE_segment');
    expect(body).toBe(await outbound(stage, before, draft));
  }
});

async function auxiliaryRequests(state: GameState) {
  const config = defaultAiConfig(), channel = { ...newChannel(), defaultModel: 'test-model' };
  config.channels = [channel];
  config.routes.story = { channelId: channel.id, modelId: '' };
  const store = { getItem: () => 'mock-credential', setItem() {}, removeItem() {} };
  const vault = new CredentialVault(store, store);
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
  for (const kind of ['short', 'npc'] as const) {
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
  expect(bodies).toHaveLength(5);
  expect(bodies.join('')).not.toMatch(forbidden);
  expect(bodies.join('')).not.toMatch(/PURE_LOVE_CONTEXT|PL_ARCHIVE_|pureLove|ApplyPureLove|removeChild|childNpcId/);
  return bodies;
}

it('千篇日记不进入公共与 NPC 记忆总结、私聊、小剧场或系统商城的出站请求', async () => {
  const { before, after } = archive();
  for (const state of [before, after]) {
    state.memories.short = compressionState().memories.short;
    state.npc['npc-a'].memories = npcMemoryState().npc['npc-a'].memories;
  }
  expect(await auxiliaryRequests(after)).toEqual(await auxiliaryRequests(before));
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
  for (const body of [variables, world]) {
    expect(body).not.toMatch(/ApplyPureLoveChanges|PL_ARCHIVE_transaction/);
    expect(body).toContain(relationshipCommandId);
    expect(body).not.toMatch(forbidden);
  }
});
