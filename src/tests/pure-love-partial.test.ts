import { expect, it } from 'vitest';
import { createTurnDraft, rerollStory, TurnDraftSchema } from '../domain/drafts';
import { changeManualPartner } from '../domain/pureLove/apply';
import { emptyPureLove } from '../domain/pureLove/schema';
import { settleTurn } from '../domain/turnCommit';
import { parsePartialEntities, parsePartialVariables, parsePartialWorld } from '../services/validation/partialOutputs';
import { variableTextEnvelope } from './fixtures/variableReply';
import { npcUpdate, projectedTime, worldDraft, worldResult, worldState } from './fixtures/world';

const person = { npcId: 'npc-a', identityKey: 'identity-npc-a' };
const envelope = (...lines: string[]) => variableTextEnvelope('<命令>\n' + lines.join('\n') + '\n</命令>');
const changes = (...edits: object[]) => 'set pureLove.changes = ' + JSON.stringify(edits);
const future = '2027-01-01T00:00:00+08:00';
const health = 'set npc[npc-a].healthText = "精神很好"';
const link = 'set npc[npc-a].relationshipText = "彼此承诺"';

function setup() {
  const state = worldState();
  state.relationshipMode = 'pureLove';
  state.pureLove = emptyPureLove();
  state.haremGenderPreference = 'any';
  Object.assign(state.npc['npc-a'], { age: 29, gender: 'male' });
  state.contactNpcIds = ['npc-a'];
  changeManualPartner(state, person);
  const target = { ...person, segmentId: state.pureLove.activeSegmentId! };
  const draft = rerollStory(createTurnDraft(state.saveId, state.revision, 't', 'opening', '', true, false, true),
    { turnKind: 'opening', narrative: '车已到站。', summary: '到站。', variableGuide: [] });
  const living = { ...target, op: 'livingSituation', text: '在不同城市工作' };
  const event = { ...target, op: 'timeline', id: 'rail', text: '一起乘火车旅行', occurredAt: null };
  const marriage = { ...target, op: 'establish', status: 'married', mutual: true };
  const run = async (...lines: string[]) => {
    const { contactedNpcIds, ...result } = await parsePartialEntities('<接触者>["npc-a"]</接触者>' + envelope(health, ...lines), state, draft);
    const entities = TurnDraftSchema.parse({ ...draft, stageStatus: { ...draft.stageStatus, entities: 'ready' },
      entities: { candidateRevision: 1, storyRevision: 1, requestRevision: 0, validation: 'structural', contactedNpcIds, result } });
    const variables = await parsePartialVariables(envelope('set worldClock = "' + projectedTime + '"'), state, entities);
    const ready = TurnDraftSchema.parse({ ...entities, stageStatus: { ...entities.stageStatus, variables: 'ready' },
      variables: { candidateRevision: 1, basedOnEntityRevision: 1, storyRevision: 1, requestRevision: 0, validation: 'validated', result: variables } });
    const next = settleTurn(state, ready, state.updatedAt);
    expect(next.npc['npc-a'].healthText).toBe('精神很好');
    expect(next.worldClock).toBe(projectedTime);
    return { next, segment: next.pureLove!.segments[target.segmentId], rejected: result.rejectedSuggestions };
  };
  return { state, run, target, living, event, marriage };
}

it.each(['reference', 'schema', 'child', 'wrong-stage', 'duplicate', 'time'] as const)('人物批内 %s 无损于其余共同记录和后续结算', async kind => {
  const { run, target, living, event } = setup();
  const invalid = {
    reference: { ...event, segmentId: 'missing' },
    schema: { ...target, op: 'keepsake', name: '车票' },
    child: { ...target, op: 'removeChild', childNpcId: 'bad', childIdentityKey: 'identity-bad' },
    'wrong-stage': { ...target, op: 'innerThought', text: '回去再看' },
    duplicate: event,
    time: { ...event, id: 'late', occurredAt: future },
  }[kind];
  const { segment } = await run(changes(living, invalid, event));
  expect(segment.livingSituation?.text).toBe(living.text);
  expect(segment.timeline.map(row => row.id)).toEqual(['rail']);
});

it('现役段落冲突不丢失独立经历，也不提交错误的配套关系描述', async () => {
  const { run, state, marriage, event } = setup();
  const { next, segment } = await run(link, changes({ ...marriage, segmentId: 'wrong' }, event));
  expect(segment.timeline).toHaveLength(1);
  expect(segment.status).toBe('unconfirmed');
  expect(next.npc['npc-a'].relationshipText).toBe(state.npc['npc-a'].relationshipText);
});

it('同一人同回合多次正式变更可以只写最终人物关系', async () => {
  const { run, marriage } = setup();
  const { segment } = await run(link, changes({ ...marriage, status: 'engaged' }, marriage));
  expect(segment.history.map(entry => entry.status)).toEqual(['unconfirmed', 'engaged', 'married']);
});

it('错误活动与日记建议均不影响同条合法想法、普通 NPC 和正文', async () => {
  const { state, target } = setup();
  const changes = { innerThought: '还要整理车票', activity: { text: '乘车', startedAt: future, expectedEndAt: null } };
  const background = { ...target, type: 'ApplyPureLoveBackground', evidence: '车次', expectedRevision: 0, commandId: 'watch', changes };
  const raw = { ...worldResult(), worldCommands: [npcUpdate(), background], diaryRequest: { reason: 3 } };
  const result = await parsePartialWorld(JSON.stringify(raw), state, worldDraft(true, 'opening'));
  expect(result.diaryRequest).toBeUndefined();
  expect(result.worldCommands).toEqual([npcUpdate(), { ...background, changes: { innerThought: changes.innerThought } }]);
});

it('约定和计划按记录识别非相邻精确重交，保留内容相似的其他约定和真实状态往返', async () => {
  const { run, target, event } = setup();
  const promise = { ...target, op: 'promise', id: 'visit', content: '周末见', status: 'pending' };
  const plan = { ...target, op: 'jointPlan', id: 'visit', content: '周末见', status: 'active' };
  const { segment } = await run(changes(promise, plan, event, promise, plan, { ...promise, id: 'later' },
    { ...plan, status: 'blocked' }, plan));
  expect(segment.promises.map(row => row.history.length)).toEqual([1, 1]);
  expect(segment.jointPlans[0].history.map(row => row.status)).toEqual(['active', 'blocked', 'active']);
});

it('共享最终描述的末次身份变更失败时整体撤销该组变更，保留原档案及无关经历', async () => {
  const { state, run, event, marriage } = setup();
  const { next, segment } = await run(link, changes({ ...marriage, status: 'engaged' }, event, { ...marriage, segmentId: 'missing' }));
  expect(segment.history.map(row => row.status)).toEqual(['unconfirmed']);
  expect(segment.timeline.map(row => row.id)).toEqual(['rail']);
  expect(next.npc['npc-a'].relationshipText).toEqual(state.npc['npc-a'].relationshipText);
});

it('临时结束的原段落随共用描述回滚后，重新受理中间的独立经历且不留下过期拒绝提示', async () => {
  const { state, run, event, marriage, target } = setup();
  const current = state.pureLove!.segments[target.segmentId];
  current.status = 'dating';
  current.history.push({ ...current.history[0], status: 'dating' });
  const { next, segment, rejected } = await run(link, changes({ ...target, op: 'end', reason: 'breakup' }, event, marriage));
  expect(segment.status).toBe('dating');
  expect(segment.timeline.map(row => row.id)).toEqual(['rail']);
  expect(rejected.some(row => row.reason.includes('第2项'))).toBe(false);
  expect(next.npc['npc-a'].relationshipText).toBe(state.npc['npc-a'].relationshipText);
});

it('子女自引失败不污染随后独立建议，亲属图不留残项', async () => {
  const { run, target, living } = setup();
  const { next, segment } = await run(changes({ ...target, op: 'child', childNpcId: person.npcId,
    childIdentityKey: person.identityKey, visibility: 'internal', kinship: 'adoptive' }, living));
  expect(next.pureLove!.children).toEqual([]);
  expect(segment.livingSituation?.text).toBe(living.text);
});

it('错误字段与跨阶段命令不丢其他 World 变化，错误身份仍不得写入', async () => {
  const { state, target, event } = setup();
  const valid = { innerThought: '还要整理车票', longTermGoals: ['学习轨道设计'] };
  const background = { ...target, type: 'ApplyPureLoveBackground', evidence: '车次', expectedRevision: 0, commandId: 'watch',
    changes: { ...valid, activity: '错误结构' } };
  const forbidden = { type: 'ApplyPureLoveChanges', commandId: 'wrong', expectedRevision: 0, evidence: '越权', changes: [event] };
  const raw = { ...worldResult(), worldCommands: [forbidden, npcUpdate(), background, background] };
  const result = await parsePartialWorld(JSON.stringify(raw), state, worldDraft(true, 'opening'));
  expect(result.worldCommands).toEqual([npcUpdate(), { ...background, changes: valid }]);
  expect(result.settlement?.skipped).toHaveLength(3);
  const invalid = { ...raw, worldCommands: [npcUpdate(), { ...background, identityKey: 'other' }] };
  const isolated = await parsePartialWorld(JSON.stringify(invalid), state, worldDraft(true, 'opening'));
  expect(isolated.worldCommands).toEqual([npcUpdate()]);
});

it('纯过去视角的错误伴侣与配套关系写入不阻断当前只读世界结算', async () => {
  const { state, target, living, marriage } = setup();
  state.turnNumber = state.revision = 1;
  state.journal.push({ turnId: 'prior', revision: 1, relatedActorRefs: [], story: {
    turnKind: 'opening', narrative: '初次出行。', summary: '初识。', variableGuide: [] } });
  const perspectiveRequest = '从同事的视角', pastRequest = '回顾上周发生的事';
  const proof = { npcId: target.npcId, perspectiveRequest, pastRequest, temporalScope: 'past_only', currentPlotAdvances: false };
  const draft = rerollStory(createTurnDraft(state.saveId, state.revision, 'past', 'regular', perspectiveRequest + pastRequest, false, true, true),
    { turnKind: 'regular', narrative: '上周的回忆。', summary: '往事。', variableGuide: [
      { group: 'time', subjectHint: 'time:retrospective', observedFact: JSON.stringify(proof), textEvidence: '往事' },
    ] });
  const { contactedNpcIds, ...result } = await parsePartialEntities('<接触者>["npc-a"]</接触者>' +
    envelope(link, changes(marriage, living)), state, draft);
  const entities = TurnDraftSchema.parse({ ...draft, stageStatus: { ...draft.stageStatus, entities: 'ready' },
    entities: { candidateRevision: 1, storyRevision: 1, requestRevision: 0, validation: 'structural', contactedNpcIds, result } });
  const background = { ...target, type: 'ApplyPureLoveBackground', evidence: '旧事', expectedRevision: 1, commandId: 'watch',
    changes: { innerThought: '那天的计划' } };
  const world = await parsePartialWorld(JSON.stringify({ ...worldResult(), visibleHooks: [], worldCommands: [background],
    diaryRequest: { ...target, reason: '旧事' } }), state, entities);
  expect(world.worldCommands).toEqual([]);
  expect(world.diaryRequest).toBeUndefined();
  const ready = TurnDraftSchema.parse({ ...entities, stageStatus: { ...entities.stageStatus, world: 'ready' },
    world: { candidateRevision: 1, basedOnEntityRevision: 1, storyRevision: 1, requestRevision: 0, validation: 'validated', result: world } });
  const next = settleTurn(state, ready, state.updatedAt);
  expect(next.worldClock).toBe(state.worldClock);
  expect(next.pureLove).toEqual(state.pureLove);
  expect(next.npc).toEqual(state.npc);
});
