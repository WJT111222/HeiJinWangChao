import { IDBFactory } from 'fake-indexeddb';
import { expect, it, onTestFinished } from 'vitest';
import type { DomainCommand } from '../domain/commands';
import { createTurnDraft, rerollStory } from '../domain/drafts';
import { effectiveEntityCandidate } from '../domain/entityCandidate';
import { changeManualPartner } from '../domain/pureLove/apply';
import { emptyPureLove, type PureLoveCommand } from '../domain/pureLove/schema';
import type { GameState } from '../domain/state';
import { settleTurn } from '../domain/turnCommit';
import { projectTurn } from '../domain/turnProjection';
import { inspectSettlement } from '../domain/updateInspection';
import { SaveRepository } from '../services/storage/saveRepository';
import { parseEntities } from '../services/validation/aiOutputs';
import { parsePartialEntities } from '../services/validation/partialOutputs';
import { game, npc } from './fixtures/game';
import { completeDraft, elapsedVariables, submission } from './fixtures/turn';
import { variableTextEnvelope } from './fixtures/variableReply';
import { worldResult } from './fixtures/world';

const person = { npcId: 'lin', identityKey: 'identity-lin' };
const other = { npcId: 'xu', identityKey: 'identity-xu', segmentId: 'other' };
const together = { ...other, op: 'establish', status: 'dating', mutual: true } as const;
const partial = { reason: 'dependency', detail: { partial: true } };
const evidence = '两人在桥上碰面。';
const late = { lastInteractionAt: '2026-10-18T08:02:00+08:00' };
type Update = Extract<DomainCommand, { type: 'UpdateNpc' }>;

async function inspectedEntities(repo: SaveRepository, saved: GameState) {
  const turn = saved.journal.at(-1)!;
  expect(turn.settlement?.entities?.skipped.every(row => !row.detail)).toBe(true);
  return inspectSettlement(turn, await repo.loadWorkflowInspection(saved.saveId))?.entities;
}

async function seed(bound: boolean) {
  const initial = game();
  initial.relationshipMode = 'pureLove';
  initial.pureLove = emptyPureLove();
  initial.contactNpcIds = ['lin'];
  initial.npc.lin = { ...npc('lin'), age: 27, gender: 'female', appearedInStory: true };
  if (bound) changeManualPartner(initial, person);
  const repo = await SaveRepository.open('pure-love-isolation', new IDBFactory());
  onTestFinished(() => repo.close());
  const state = await repo.create(initial);
  const target = { ...person, segmentId: state.pureLove!.activeSegmentId ?? 'new' };
  return { repo, state, target };
}

async function ready(repo: SaveRepository, commands: DomainCommand[], world: DomainCommand[] = []) {
  const variables = await elapsedVariables(repo, '经过一分钟。', 60);
  return completeDraft(repo, {
    narrative: evidence + '经过一分钟。',
    variables: { ...variables, commands: [...commands, ...variables.commands] },
    world: worldResult(world),
  });
}

async function candidate(fields: Update['changes'], bound = true) {
  const { repo, state, target } = await seed(bound);
  const base = { evidence, expectedRevision: state.revision };
  const relation: Update = { ...base, type: 'UpdateNpc', commandId: 'relation', npcId: person.npcId,
    changes: { relationshipText: '交往中', ...fields } };
  const health: Update = { ...base, type: 'UpdateNpc', commandId: 'health', npcId: person.npcId,
    changes: { healthText: '精神很好' } };
  const love: PureLoveCommand = { ...base, type: 'ApplyPureLoveChanges', commandId: 'love', changes: [
    { ...target, op: 'establish', status: 'dating', mutual: true, relationshipCommandId: relation.commandId },
    { ...target, op: 'timeline', id: 'bridge', occurredAt: null, text: evidence },
  ] };
  const draft = await ready(repo, [relation, health, love], bound ? [{ ...target, ...base,
    type: 'ApplyPureLoveBackground', commandId: 'thought', changes: { innerThought: '下班后去买书。' } }] : []);
  return { repo, state, draft, health, love, target };
}

it.each([
  { fields: late, reason: 'time', field: 'lastInteractionAt' },
  { fields: { locationId: null }, reason: 'constraint', field: 'locationId' },
])('$field 复核隔离关系写入后，保留同一未确立段落的共同记录、场外动态及其他 NPC 写入', async ({ fields, reason, field }) => {
  const { repo, state, draft, health, love, target } = await candidate(fields);
  const restored = (await repo.loadDraft(state.saveId))!;
  const effective = effectiveEntityCandidate(state, restored, restored.variables!.result.commands);
  expect(effective.commands).toEqual([health, { ...love, changes: [love.changes[1]] }]);
  expect(restored).toEqual(draft);
  expect(await repo.load(state.saveId)).toEqual(state);
  const preview = projectTurn(state, restored, restored.world!.result.worldCommands);
  const { state: next } = await repo.commitTurn(submission(restored));
  expect(next.pureLove).toEqual(preview.pureLove);
  expect(next.pureLove!.segments[target.segmentId]).toMatchObject({
    status: 'unconfirmed', history: [{ status: 'unconfirmed' }],
    timeline: [{ id: 'bridge', turnId: draft.turnId }], innerThought: { text: '下班后去买书。' },
  });
  expect(next.npc.lin).toEqual({ ...state.npc.lin, ...health.changes });
  expect(await inspectedEntities(repo, next)).toMatchObject({
    accepted: 2, skipped: [{ commandIndex: 0, reason, field }, { commandIndex: 2, ...partial }],
  });
  expect(await repo.load(state.saveId)).toEqual(next);
  expect((await repo.commitTurn(submission(restored))).replayed).toBe(true);
});

it('同一人物先后经过时间和地点复核，只保留仍有关联写入的关系变化', async () => {
  const { repo, state, target } = await seed(true);
  const base = { evidence, expectedRevision: state.revision };
  const update = { ...base, type: 'UpdateNpc', npcId: person.npcId } as const;
  const establish = { ...target, op: 'establish', mutual: true } as const;
  const draft = await ready(repo, [
    { ...update, commandId: 'early', changes: { relationshipText: '交往中' } },
    { ...update, commandId: 'late', changes: { relationshipText: '已订婚', ...late } },
    { ...update, commandId: 'misplaced', changes: { relationshipText: '已婚', locationId: null } },
    { ...base, type: 'ApplyPureLoveChanges', commandId: 'love', changes: [
      { ...establish, status: 'dating', relationshipCommandId: 'early' },
      { ...establish, status: 'engaged', relationshipCommandId: 'late' },
      { ...establish, status: 'married', relationshipCommandId: 'misplaced' },
    ] },
  ]);
  const next = (await repo.commitTurn(submission(draft))).state;
  expect(next.npc.lin.relationshipText).toBe('交往中');
  expect(next.pureLove!.segments[target.segmentId].history.map(row => row.status)).toEqual(['unconfirmed', 'dating']);
  expect(await inspectedEntities(repo, next)).toMatchObject({
    accepted: 2, skipped: [{ commandIndex: 1, reason: 'time' }, { commandIndex: 2, reason: 'constraint' }, { commandIndex: 3, ...partial }],
  });
});

it('被隔离的关系写入无法新建段落，依赖该段落的时间线一并隔离', async () => {
  const { repo, state, draft, health } = await candidate(late, false);
  const next = (await repo.commitTurn(submission(draft))).state;
  expect(next.pureLove).toEqual(emptyPureLove());
  expect(next.npc.lin).toEqual({ ...state.npc.lin, ...health.changes });
  expect(await inspectedEntities(repo, next)).toMatchObject({
    accepted: 1, skipped: [{ commandIndex: 0, reason: 'time' }, { commandIndex: 2, reason: 'dependency', detail: { partial: false } }],
  });
  expect(await repo.load(state.saveId)).toEqual(next);
});

it('文本协议同批记录原对象的经历并新建另一人，建档时间被隔离后保留原经历', async () => {
  const { repo, state, target } = await seed(true);
  const story = rerollStory(createTurnDraft(state.saveId, state.revision, 'opening', 'opening', '', true, true, true),
    { turnKind: 'opening', narrative: evidence, summary: evidence, variableGuide: [] });
  const { id, ...profile } = { ...npc(other.npcId), age: 26, gender: 'female', ...late };
  const edits = [{ ...target, op: 'timeline', id: 'bridge', occurredAt: null, text: evidence },
    together, { ...other, op: 'livingSituation', text: '异地' }];
  const text = '<接触者>["xu"]</接触者>' + variableTextEnvelope([
    '<命令>', 'set pureLove.changes = ' + JSON.stringify(edits),
    'set npc[' + id + '] = ' + JSON.stringify(profile), '</命令>',
  ].join('\n'));
  const { commands } = await parseEntities(text, state, story);
  expect(commands).toMatchObject([{ type: 'ApplyPureLoveChanges', changes: edits }, { type: 'CreateNpc' }]);
  const draft = await ready(repo, commands);
  const next = (await repo.commitTurn(submission(draft))).state;
  expect(next.npc.xu).toBeUndefined();
  expect(next.pureLove!.activeSegmentId).toBe(target.segmentId);
  expect(next.pureLove!.segments.other).toBeUndefined();
  expect(next.pureLove!.segments[target.segmentId].timeline).toMatchObject([{ id: 'bridge', turnId: draft.turnId }]);
  expect(await inspectedEntities(repo, next)).toMatchObject({
    accepted: 1, skipped: [{ commandIndex: 0, ...partial }, { commandIndex: 1, reason: 'time' }],
  });
});

it('文本协议中间人物建档被隔离，旧人的现役段落仍在，后续新段的描述不单独生效', async () => {
  const { repo, state, target } = await seed(true);
  const story = rerollStory(createTurnDraft(state.saveId, state.revision, 'opening', 'opening', '', true, true, true),
    { turnKind: 'opening', narrative: evidence, summary: evidence, variableGuide: [] });
  const { id, ...profile } = { ...npc(other.npcId), age: 26, gender: 'female', ...late };
  const edits = [{ ...target, op: 'timeline', id: 'bridge', occurredAt: null, text: evidence },
    together, { ...other, op: 'end', reason: 'breakup' },
    { ...person, segmentId: 'reunion', op: 'establish', mutual: true, status: 'married' }];
  const text = '<接触者>["xu","lin"]</接触者>' + variableTextEnvelope([
    '<命令>', 'set pureLove.changes = ' + JSON.stringify(edits), 'set npc[' + id + '] = ' + JSON.stringify(profile),
    'set npc[lin].relationshipText = "已婚"', 'set npc[lin].healthText = "已休息"', '</命令>',
  ].join('\n'));
  const { commands } = await parsePartialEntities(text, state, story);
  expect(commands).toMatchObject([{ type: 'ApplyPureLoveChanges', changes: edits }, { type: 'CreateNpc' },
    { type: 'UpdateNpc', changes: { relationshipText: '已婚' } }, { type: 'UpdateNpc', changes: { healthText: '已休息' } }]);
  const draft = await ready(repo, commands);
  const { state: next } = await repo.commitTurn(submission(draft));
  expect(next.npc.xu).toBeUndefined();
  expect(next.npc.lin).toEqual({ ...state.npc.lin, healthText: '已休息' });
  expect(Object.keys(next.pureLove!.segments)).toEqual([target.segmentId]);
  expect(next.pureLove!.segments[target.segmentId]).toMatchObject({ status: 'unconfirmed', timeline: [{ id: 'bridge' }] });
});

it('正式结束的关联命令被隔离后不能建立下一段关系，保留现役对象的经历与普通人物更新', async () => {
  const { repo, draft: opening, target } = await candidate({});
  const { state } = await repo.commitTurn(submission(opening));
  const base = { evidence, expectedRevision: state.revision };
  const draft = await ready(repo, [
    { ...base, type: 'UpdateNpc', commandId: 'farewell', npcId: person.npcId,
      changes: { locationId: null, relationshipText: '分开了' } },
    { evidence, type: 'CreateNpc', commandId: 'new-person',
      npc: { ...npc(other.npcId), age: 26, gender: 'female', relationshipText: '恋人' } },
    { ...base, type: 'UpdateNpc', commandId: 'rested', npcId: person.npcId, changes: { healthText: '已休息' } },
    { ...base, type: 'ApplyPureLoveChanges', commandId: 'switch', changes: [
      { ...target, op: 'timeline', id: 'walk', occurredAt: null, text: '一起散步' },
      { ...target, op: 'end', reason: 'breakup', relationshipCommandId: 'farewell' },
      { ...together, relationshipCommandId: 'new-person' },
      { ...other, op: 'livingSituation', text: '异地' },
    ] },
  ]);
  const next = (await repo.commitTurn(submission(draft))).state;
  expect(next.npc.lin).toEqual({ ...state.npc.lin, healthText: '已休息' });
  expect(next.npc.xu.identityKey).toBe(other.identityKey);
  expect(next.pureLove!.activeSegmentId).toBe(target.segmentId);
  expect(next.pureLove!.segments.other).toBeUndefined();
  expect(next.pureLove!.segments[target.segmentId]).toMatchObject({
    status: 'dating', history: state.pureLove!.segments[target.segmentId].history, timeline: [{ id: 'bridge' }, { id: 'walk' }],
  });
  expect(await inspectedEntities(repo, next)).toMatchObject({
    accepted: 3, skipped: [{ commandIndex: 0, reason: 'constraint' }, { commandIndex: 3, ...partial }],
  });
  expect(await repo.load(state.saveId)).toEqual(next);
});

it.each([false, true])('时钟复核撤销结婚后，同步撤销依赖的离婚描述和共用它的变更（共用 %s）', async shared => {
  const { repo, draft: opening, target } = await candidate({});
  const { state } = await repo.commitTurn(submission(opening));
  const base = { evidence, expectedRevision: state.revision };
  const update = { ...base, type: 'UpdateNpc', npcId: person.npcId } as const;
  const establish = { ...target, op: 'establish', mutual: true } as const;
  const health = shared ? {} : { healthText: '已休息' };
  const draft = await ready(repo, [
    { ...update, commandId: 'marriage', changes: { relationshipText: '已婚', lastInteractionAt: '2027-01-01T08:00:00+08:00' } },
    { ...update, commandId: 'farewell', changes: { relationshipText: '已离婚', ...health } },
    { ...base, type: 'ApplyPureLoveChanges', commandId: 'switch', changes: [
      ...(shared ? [{ ...establish, status: 'engaged' as const, relationshipCommandId: 'farewell' }] : []),
      { ...establish, status: 'married', relationshipCommandId: 'marriage' },
      { ...target, op: 'timeline', id: 'walk', occurredAt: null, text: '一起散步' },
      { ...target, op: 'end', reason: 'divorce', relationshipCommandId: 'farewell' },
    ] },
  ]);
  const preview = projectTurn(state, draft);
  const { state: next } = await repo.commitTurn(submission(draft));
  expect(next.npc.lin).toEqual({ ...state.npc.lin, ...health });
  expect(next.pureLove!.segments[target.segmentId]).toMatchObject({
    status: 'dating', history: state.pureLove!.segments[target.segmentId].history, timeline: [{ id: 'bridge' }, { id: 'walk' }],
  });
  expect(preview.npc.lin).toEqual(next.npc.lin);
  expect(preview.pureLove).toEqual(next.pureLove);
  expect(await inspectedEntities(repo, next)).toMatchObject({
    accepted: shared ? 1 : 2, skipped: [{ commandIndex: 0, reason: 'time' },
      { commandIndex: 1, reason: 'dependency', detail: { partial: !shared, fields: ['relationshipText'] } }, { commandIndex: 2, ...partial }],
  });
  expect(await repo.load(state.saveId)).toEqual(next);
  expect((await repo.commitTurn(submission(draft))).replayed).toBe(true);
});

it('时空复核通过时保留合法关系，并继续拒绝候选原本就伪造的关系引用', async () => {
  const { repo, state, draft, target } = await candidate({ lastInteractionAt: '2026-10-18T08:01:00+08:00' });
  const forged = structuredClone(draft);
  const command = forged.entities!.result.commands[2];
  if (command.type !== 'ApplyPureLoveChanges' || command.changes[0].op !== 'establish') throw Error('缺少关系候选');
  command.changes[0].relationshipCommandId = 'health';
  expect(() => settleTurn(state, forged, state.updatedAt)).toThrow(expect.objectContaining({ code: 'PARTNER_REFERENCE' }));
  expect(await repo.load(state.saveId)).toEqual(state);
  const next = (await repo.commitTurn(submission(draft))).state;
  expect(next.npc.lin.relationshipText).toBe('交往中');
  expect(next.pureLove!.segments[target.segmentId]).toMatchObject({ status: 'dating', timeline: [{ id: 'bridge' }] });
});
