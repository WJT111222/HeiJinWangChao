import { afterEach, expect, it } from 'vitest';
import { diaryTargets } from '../domain/pureLove/diaryRequest';
import { pureLoveContext } from '../domain/pureLove/projection';
import { emptyPureLove, type PartnerSegment } from '../domain/pureLove/schema';
import { GameStateSchema } from '../domain/state';
import { contextFor } from '../prompts/context';
import { sharedContext } from '../prompts/sharedContext';
import { stageResponses } from '../services/ai/stageResponses';
import { defaultSettings } from '../ui/settings/model';
import { gameTime, npc } from './fixtures/game';
import { organizationDomainFixture } from './fixtures/organizationDomainScenarios';
import { captureRequest } from './fixtures/promptRequestScenarios';

const source = { turnId: 'history-1', at: gameTime, reason: '只应归档的变更原因' };
const target = { npcId: 'npc-a', identityKey: 'identity-npc-a', segmentId: 'pair' };
const end = '2026-10-18T10:00:00+08:00';

function fixture(turns = 3) {
  const { state, draft } = organizationDomainFixture('exploration', turns, [], []);
  state.relationshipMode = 'pureLove';
  state.locations.pier = { id: 'pier', name: '客运码头' };
  Object.assign(state.npc[target.npcId], { age: 28, gender: 'male', locationId: 'pier',
    background: '曾在港口工作', temperament: '说话干脆' });
  const love = emptyPureLove();
  const segment: PartnerSegment = {
    id: target.segmentId, npcId: target.npcId, identityKey: target.identityKey, origin: 'manual', status: 'unconfirmed',
    history: [{ ...source, status: 'unconfirmed' }], timeline: [], keepsakes: [], promises: [], jointPlans: [],
    livingSituation: { ...source, text: '各有住处' },
    activity: { ...source, observedLocationId: 'pier', text: '核对客运台账', startedAt: gameTime, expectedEndAt: end },
    innerThought: { ...source, text: '下班后再练习书法，今天写{{舟}}。' },
    longTermGoals: { ...source, goals: ['考取引航员资格'] },
  };
  love.activeSegmentId = segment.id;
  love.segments[segment.id] = segment;
  for (const visibility of ['internal', 'player_known'] as const) {
    const child = { ...npc('child-' + visibility), age: 7, onScene: false };
    state.npc[child.id] = child;
    love.children.push({ ...source, segmentId: segment.id, parentNpcId: target.npcId, childNpcId: child.id,
      childIdentityKey: child.identityKey, kinship: 'adoptive', protagonistParentage: 'confirmed', visibility });
  }
  love.diaries.push({ ...target, turnId: source.turnId, at: gameTime, id: 'entry', body: '绝不外传的日记片段' });
  state.pureLove = love;
  return { state, segment, love, draft, mode: draft.turnKind, settings: defaultSettings(), userInput: draft.userInput };
}

afterEach(() => stageResponses.clear());

it.each(['story', 'entities', 'world', 'variables'] as const)('%s 实际出站按权限提供有界事实，人物资料只取自 NPC', async stage => {
  const input = fixture();
  const before = structuredClone(input.state);
  const { messages, request } = await captureRequest({ ...input, stage }, 'openai');
  const body = messages.find(row => row.content.startsWith('<GAME_CONTEXT>'))!.content;
  const { SAVE_STATE, PURE_LOVE_CONTEXT: partner, DIARY_TARGETS } = JSON.parse(body.split('\n')[1]);
  expect(request.body).not.toMatch(/绝不外传的日记片段|只应归档的变更原因|diaries/);
  if (stage === 'world') expect(DIARY_TARGETS).toEqual([{ ...target, lastDiaryAt: gameTime }]);
  else expect(request.body).not.toMatch(/DIARY_TARGETS|lastDiaryAt|diaryRequest/);
  expect(SAVE_STATE).not.toHaveProperty('pureLove');
  expect(input.state).toEqual(before);
  if (stage === 'variables') {
    expect(partner).toBeUndefined();
    expect(request.body).not.toContain('核对客运台账');
    return;
  }
  expect(SAVE_STATE.npc[target.npcId]).toMatchObject({ background: '曾在港口工作', temperament: '说话干脆',
    onScene: false, locationId: 'pier', affinity: 30 });
  expect(SAVE_STATE.protagonist.locationId).toBe('chongqing');
  expect(partner.active).toMatchObject({ ...target, status: 'unconfirmed', activity: { text: '核对客运台账',
    startedAt: gameTime, expectedEndAt: end, lastRecordedOnly: false },
    innerThought: { text: input.segment.innerThought!.text }, longTermGoals: { goals: ['考取引航员资格'] } });
  expect(body).not.toContain('{{舟}}');
  for (const key of ['name', 'affinity', 'locationId', 'activeGoals', 'relationshipText', 'onScene'])
    expect(partner.active).not.toHaveProperty(key);
  expect(partner.active.activity).not.toHaveProperty('observedLocationId');
  expect(partner.children.map((row: { visibility: string }) => row.visibility)).toEqual(
    stage === 'story' ? ['player_known'] : ['internal', 'player_known']);
});

it('World 读取同回合的有效人物、共同生活与跳时结果，保留上次观察，不改正式时钟及档案', () => {
  const input = fixture();
  const { state, draft } = input;
  const expectedRevision = state.revision, evidence = '回到城里商量后各自离开。';
  const base = { storyRevision: draft.storyRevision, candidateRevision: 1, requestRevision: 0 };
  draft.entities = { ...base, validation: 'structural', contactedNpcIds: [target.npcId],
    result: { rejectedSuggestions: [], unresolved: [], commands: [
      { type: 'UpdateNpc', npcId: target.npcId, commandId: 'move', expectedRevision, evidence,
        changes: { locationId: 'chongqing' } },
      { type: 'ApplyPureLoveChanges', commandId: 'arrangement', expectedRevision, evidence,
        changes: [{ ...target, op: 'livingSituation', text: '下个月暂住在同一条街' }] },
    ] } };
  draft.stageStatus.entities = draft.stageStatus.variables = 'ready';
  const later = '2026-12-01T10:00:00+08:00';
  draft.variables = { ...base, validation: 'validated', basedOnEntityRevision: 1,
    result: { rejectedSuggestions: [], unresolved: [], commands: [
      { type: 'SetWorldClock', commandId: 'time', evidence, worldClock: later },
    ] } };
  const before = structuredClone(state);
  const context = contextFor({ ...input, stage: 'world' });
  expect(context).toMatchObject({ BASE_SAVE_REVISION: expectedRevision, worldClock: later,
    SAVE_STATE: { revision: expectedRevision, npc: { [target.npcId]: { locationId: 'chongqing' } } },
    PURE_LOVE_CONTEXT: { active: { ...target, livingSituation: { text: '下个月暂住在同一条街', at: later },
      activity: { text: '核对客运台账', startedAt: gameTime, expectedEndAt: end, lastRecordedOnly: true } } } });
  expect(context.ENTITY_CANDIDATE).toHaveLength(1);
  expect(state).toEqual(before);
});

it('World 关闭、地点变化或预计时间已过，旧观测只作上次记录，不推断行为完成', () => {
  const input = fixture();
  input.settings.runtime.useWorldStage = false;
  expect(contextFor({ ...input, stage: 'story' }).PURE_LOVE_CONTEXT).toMatchObject({ active: {
    activity: { lastRecordedOnly: true }, innerThought: { lastRecordedOnly: true }, longTermGoals: { lastRecordedOnly: true },
  } });
  input.state.npc[target.npcId].locationId = 'chongqing';
  expect(sharedContext(input.state, 1, '', false).PURE_LOVE_CONTEXT!.active!.activity!.lastRecordedOnly).toBe(true);
  input.state.npc[target.npcId].locationId = 'pier';
  input.state.worldClock = end;
  expect(sharedContext(input.state, 1, '', false).PURE_LOVE_CONTEXT!.active!.activity).toMatchObject({
    text: '核对客运台账', lastRecordedOnly: true, startedAt: gameTime, expectedEndAt: end,
  });
});

it('千条记录只投影近期、已召回来源及尚在履行的项目，旧段落不串写，完整存档不裁剪', () => {
  const { state, segment, love } = fixture();
  const unrelated = { ...source, turnId: 'history-2' };
  for (let i = 0; i < 1000; i++) {
    const id = 'row-' + i;
    const info = i ? unrelated : source;
    segment.timeline.push({ ...info, id, text: '经历' + i, occurredAt: null });
    segment.keepsakes.push({ ...info, id, name: '车票' + i, obtainedAt: null, description: '纸票', meaning: '同行', status: '在相册中' });
    segment.promises.push({ id, history: [{ ...info, content: '一起学书法', status: i === 1 ? 'pending' : 'fulfilled' }] });
    segment.jointPlans.push({ id, history: [{ ...info, content: '一起旅行', status: i === 2 ? 'active' : 'completed' }] });
    love.segments[id] = { id, npcId: target.npcId, identityKey: target.identityKey, origin: 'manual', status: 'ended',
      history: [{ ...info, status: 'unconfirmed' }, { ...info, status: 'ended', endedBy: 'unbound' }],
      innerThought: { ...info, text: '旧档心事' }, timeline: [], keepsakes: [], promises: [], jointPlans: [] };
  }
  segment.promises[999].history.push({ ...unrelated, status: 'renegotiated', content: '改学篆刻' });
  const snapshot = GameStateSchema.parse(state);
  const projection = pureLoveContext(snapshot, 'entities', new Set([source.turnId]))!;
  const active = projection.active!;
  expect(projection.previous).toHaveLength(3);
  for (const rows of [active.timeline, active.keepsakes, active.promises, active.jointPlans]) {
    expect(rows).toHaveLength(6);
    expect(rows.map(row => row.id)).toEqual(expect.arrayContaining(['row-0', 'row-999']));
  }
  expect(active.promises).toContainEqual(expect.objectContaining({ id: 'row-1', status: 'pending' }));
  expect(active.jointPlans).toContainEqual(expect.objectContaining({ id: 'row-2', status: 'active' }));
  expect(active.promises.at(-1)).toEqual({ id: 'row-999', status: 'renegotiated', at: gameTime, content: '改学篆刻' });
  expect(JSON.stringify(projection)).not.toMatch(/旧档心事|只应归档的变更原因|绝不外传的日记片段/);
  expect(snapshot.pureLove!.segments.pair.timeline).toHaveLength(1000);
  expect(snapshot.pureLove!.segments.pair.promises[999].history).toHaveLength(2);
});

it('近期记录不能挤掉随原始回合召回的共同经历，更正前后和多个选择条件只投影一次', () => {
  const { state, segment } = fixture(24);
  segment.timeline.push({ ...source, turnId: 'history-3', id: 'key', occurredAt: null, text: '代管诊所的钥匙',
    correction: { ...source, turnId: 'history-4' } });
  for (let i = 12; i <= 24; i++)
    segment.timeline.push({ ...source, turnId: 'history-' + i, id: 'walk-' + i, occurredAt: null, text: '在桥上散步' });
  const context = sharedContext(state, 12, '社区诊所和蓝色钥匙', true);
  expect(context.MEMORY_CONTEXT.recalledTurns.map(turn => turn.turnId)).toContain('history-3');
  const records = context.PURE_LOVE_CONTEXT!.active!.timeline;
  expect(records.filter(row => row.id === 'key')).toEqual([{ id: 'key', occurredAt: null, text: '代管诊所的钥匙' }]);
  expect(new Set(records.map(row => row.id)).size).toBe(6);
  expect(records.at(-1)?.id).toBe('walk-24');
});

it('World 保留仅主角可见 NPC 的原隔离边界', () => {
  const { state } = fixture();
  state.npc[target.npcId].protagonistOnly = true;
  expect(diaryTargets(state, 'later')).toEqual([]);
  const world = sharedContext(state, 1, '', false, { stage: 'world', playerInput: '' });
  expect(world.SAVE_STATE.npc).not.toHaveProperty(target.npcId);
  expect(world.PURE_LOVE_CONTEXT).toEqual({ active: null, children: [], previous: [] });
});
