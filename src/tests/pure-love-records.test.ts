import { IDBFactory } from 'fake-indexeddb';
import { expect, it, onTestFinished } from 'vitest';
import type { DomainCommand } from '../domain/commands';
import { configureTurnStages, createTurnDraft, rerollStory, TurnDraftSchema } from '../domain/drafts';
import { changeManualPartner } from '../domain/pureLove/apply';
import { emptyPureLove, type PureLoveChange, type PureLoveCommand } from '../domain/pureLove/schema';
import type { GameState } from '../domain/state';
import { settleTurn } from '../domain/turnCommit';
import { projectTurn } from '../domain/turnProjection';
import { parseBackup, serializeBackup } from '../services/storage/backup';
import { SaveRepository } from '../services/storage/saveRepository';
import { game, npc } from './fixtures/game';
import { completeDraft, elapsedVariables, submission } from './fixtures/turn';
import { worldResult } from './fixtures/world';

const target = { npcId: 'friend', identityKey: 'identity-friend' };
const child = { childNpcId: 'kid', childIdentityKey: 'identity-kid' };
const during = '2026-10-18T08:00:30+08:00';
const later = '2026-10-18T08:01:30+08:00';
const living = { op: 'livingSituation', text: '两地生活，偶尔一起出行' } as const;
const event = { op: 'timeline', id: 'walk', occurredAt: null, text: '一起在河边散步' } as const;
const keepsake = { op: 'keepsake', id: 'ticket', name: '船票', obtainedAt: during, description: '灰色票根',
  meaning: '那次同行过江的纪念', status: '夹进书里' } as const;
const parentage = { op: 'child', ...child, kinship: 'adoptive', visibility: 'internal' } as const;

function initial(gender: 'male' | 'female' = 'female', bind = true) {
  const state = game();
  state.relationshipMode = 'pureLove';
  state.pureLove = emptyPureLove();
  state.haremGenderPreference = 'any';
  state.npc.friend = { ...npc('friend'), gender, age: 27, appearedInStory: true };
  state.npc.kid = { ...npc('kid'), age: 6, onScene: false };
  state.contactNpcIds = ['friend'];
  if (bind) changeManualPartner(state, target);
  return state;
}

async function database() {
  const repo = await SaveRepository.open('pure-love-records', new IDBFactory());
  onTestFinished(() => repo.close());
  return repo;
}

function records(state: GameState, changes: PureLoveChange[]): PureLoveCommand {
  return { type: 'ApplyPureLoveChanges', commandId: 'records', changes,
    expectedRevision: state.revision, evidence: '第' + state.turnNumber + '轮整理' };
}

async function ready(repo: SaveRepository, commands: DomainCommand[], worldCommands: DomainCommand[] = []) {
  const elapsed = await elapsedVariables(repo, '经过一分钟', 60);
  const world = worldResult(worldCommands);
  return completeDraft(repo, {
    narrative: '两人聊起往事。经过一分钟。', summary: '整理回忆',
    variables: { ...elapsed, commands: [...commands, ...elapsed.commands] },
    world: { ...world, settlement: { accepted: worldCommands.length, skipped: [] } },
  });
}

function settle(state: GameState, changes: PureLoveChange[]) {
  const turnKind = state.turnNumber ? 'regular' : 'opening';
  const draft = rerollStory(createTurnDraft(state.saveId, state.revision, 'test-' + state.revision, turnKind, '', false, false, true),
    { turnKind, narrative: '两人聊起往事。', summary: '整理回忆', variableGuide: [] });
  return settleTurn(state, TurnDraftSchema.parse({
    ...draft, stageStatus: { ...draft.stageStatus, entities: 'ready' },
    entities: {
      storyRevision: draft.storyRevision, candidateRevision: 1, requestRevision: 0, validation: 'structural',
      contactedNpcIds: [], result: { commands: [records(state, changes)], rejectedSuggestions: [], unresolved: [] },
    },
  }), state.updatedAt);
}

it.each(['male', 'female'] as const)('未正式相恋的 %s 可以增量登记、更正并恢复共同记录，不写 NPC、背包或资产', async gender => {
  const repo = await database(), state = await repo.create(initial(gender));
  const segmentId = state.pureLove!.activeSegmentId!, ref = { ...target, segmentId };
  const draft = await ready(repo, [records(state, [
    { ...ref, ...living }, { ...ref, ...event }, { ...ref, ...keepsake }, { ...ref, ...parentage },
    { ...ref, op: 'promise', id: 'letter', content: '互寄明信片', status: 'pending' },
    { ...ref, op: 'jointPlan', id: 'trip', content: '夏天去看海', status: 'preparing' },
  ])]);
  const projected = projectTurn(state, draft);
  expect(projected.pureLove!.segments[segmentId].timeline).toMatchObject([{ id: 'walk', occurredAt: null }]);
  expect((await repo.load(state.saveId)).pureLove).toEqual(state.pureLove);
  const first = (await repo.commitTurn(submission(draft))).state;
  expect(first.pureLove).toEqual(projected.pureLove);
  const next = await ready(repo, [records(first, [
    { ...ref, ...event, op: 'correctTimeline', occurredAt: later, text: '江边同行' },
    { ...ref, ...keepsake, status: '随旧书赠予' },
    { ...ref, op: 'promise', id: 'letter', content: '明信片已寄出', status: 'fulfilled' },
    { ...ref, op: 'jointPlan', id: 'trip', content: '已订车票', status: 'active' },
    { ...ref, ...parentage, kinship: 'step', bornAt: '2020-10-18T10:00:00+08:00' },
    { ...ref, ...child, op: 'discloseChild' },
  ])]);
  const result = (await repo.commitTurn(submission(next))).state;
  const original = { turnId: draft.turnId, at: first.worldClock, reason: '第0轮整理' };
  const changed = { turnId: next.turnId, at: result.worldClock, reason: '第1轮整理' };
  const segment = result.pureLove!.segments[segmentId];
  expect(segment.status).toBe('unconfirmed');
  expect(segment.livingSituation).toEqual({ ...original, text: living.text });
  expect(segment.timeline).toEqual([{ ...original, correction: changed, id: 'walk', occurredAt: later, text: '江边同行' }]);
  expect(segment.keepsakes).toEqual([{ ...changed, id: 'ticket', name: keepsake.name, obtainedAt: during,
    description: keepsake.description, meaning: keepsake.meaning, status: '随旧书赠予' }]);
  expect(segment.promises).toEqual([{ id: 'letter', history: [
    { ...original, content: '互寄明信片', status: 'pending' }, { ...changed, content: '明信片已寄出', status: 'fulfilled' },
  ] }]);
  expect(segment.jointPlans).toEqual([{ id: 'trip', history: [
    { ...original, content: '夏天去看海', status: 'preparing' }, { ...changed, content: '已订车票', status: 'active' },
  ] }]);
  expect(result.pureLove!.children).toEqual([{ ...original, ...child, segmentId, parentNpcId: 'friend',
    protagonistParentage: 'confirmed', kinship: 'step', bornAt: '2020-10-18T10:00:00+08:00', visibility: 'player_known',
    disclosure: changed, corrections: [{ ...changed, visibility: 'internal' }] }]);
  expect(result.npc).toEqual(state.npc);
  expect(result.items).toEqual(state.items);
  expect(result.economy).toEqual(state.economy);
  const replay = await repo.commitTurn(submission(next));
  expect(replay.replayed).toBe(true);
  expect(replay.state.pureLove).toEqual(result.pureLove);

  const { entries: [entry] } = await parseBackup(await serializeBackup(await repo.exportBackup([state.saveId]), 'test'));
  if (!entry.ok) throw Error(entry.error);
  const other = await database();
  await other.importBackup(entry, (await other.compareBackup(entry)).confirmation);
  expect((await other.load(state.saveId)).pureLove).toEqual(result.pureLove);
  entry.state.pureLove!.segments[segmentId].timeline[0].correction!.turnId = 'missing';
  await expect(other.compareBackup(entry)).rejects.toMatchObject({ code: 'CORRUPT_SAVE' });
});

it('再次绑定同一人不覆盖旧段落。历史子女可按原段落知情和移除错记，子女 NPC 保留', () => {
  const state = initial();
  const original = { ...target, segmentId: state.pureLove!.activeSegmentId! };
  const first = settle(state, [{ ...original, ...parentage }, { ...original, ...event }]);
  changeManualPartner(first, null);
  changeManualPartner(first, target);
  const next = { ...target, segmentId: first.pureLove!.activeSegmentId! };
  expect(() => settle(first, [{ ...original, ...event, op: 'correctTimeline' }])).toThrow();
  expect(() => settle(first, [{ ...next, ...parentage, visibility: 'player_known' }])).toThrow();
  expect(() => settle(first, [{ ...next, ...child, op: 'removeChild' }])).toThrow();
  const disclosed = settle(first, [{ ...next, ...event, text: '第二次见面' }, { ...original, ...child, op: 'discloseChild' }]);
  expect(disclosed.pureLove!.segments[original.segmentId]).toEqual(first.pureLove!.segments[original.segmentId]);
  expect(disclosed.pureLove!.segments[next.segmentId].timeline[0].text).toBe('第二次见面');
  expect(disclosed.pureLove!.children[0]).toMatchObject({ segmentId: original.segmentId, visibility: 'player_known' });
  const removed = settle(disclosed, [{ ...original, ...child, op: 'removeChild' }]);
  expect(removed.pureLove!.children).toEqual([]);
  expect(removed.npc.kid).toEqual(state.npc.kid);
});

it('错误身份、段落、重复 ID、缺失引用和亲子自引一并拒绝，未遗留已执行的生活变更', () => {
  const state = initial();
  const ref = { ...target, segmentId: state.pureLove!.activeSegmentId! };
  const before = structuredClone(state);
  const invalid: PureLoveChange[][] = [
    [{ ...ref, ...event, identityKey: 'wrong' }],
    [{ ...ref, ...event, segmentId: 'missing' }],
    [{ ...ref, ...event }, { ...ref, ...event, text: '换种表述' }],
    [{ ...ref, ...event, op: 'correctTimeline' }],
    [{ ...ref, ...parentage, childIdentityKey: 'wrong' }],
    [{ ...ref, ...parentage, childNpcId: 'friend', childIdentityKey: target.identityKey }],
    [{ ...ref, ...child, op: 'discloseChild' }],
    [{ ...ref, ...child, op: 'removeChild' }],
  ];
  for (const changes of invalid) {
    expect(() => settle(state, [{ ...ref, ...living }, ...changes]), JSON.stringify(changes)).toThrow();
    expect(state).toEqual(before);
  }
});

it('未启用现场阶段仍按有效时钟隔离未来记录及其依赖，保留当下的独立更新', () => {
  const state = initial(), before = structuredClone(state);
  const ref = { ...target, segmentId: state.pureLove!.activeSegmentId! };
  const next = settle(state, [{ ...ref, ...living }, { ...ref, ...event, occurredAt: later },
    { ...ref, ...event, op: 'correctTimeline' }, { ...ref, ...keepsake, obtainedAt: later },
    { ...ref, ...parentage, bornAt: later }, { ...ref, ...child, op: 'discloseChild' }]);
  expect(state).toEqual(before);
  expect(next.pureLove!.segments[ref.segmentId]).toMatchObject({
    livingSituation: { text: living.text }, timeline: [], keepsakes: [],
  });
  expect(next.pureLove!.children).toEqual([]);
  expect(next.journal.at(-1)?.settlement?.entities).toMatchObject({
    accepted: 1, skipped: [{ reason: 'time', detail: { partial: true } }],
  });
});

it.each([
  { bound: false, cache: 'entities' },
  { bound: false, cache: 'world' },
  { bound: false, cache: 'none' },
  { bound: true, cache: 'none' },
] as const)('偏好变动隔离无法建档的新段落与场外依赖，保留已有未确立档案的独立更新（$bound / $cache）', async ({ bound, cache }) => {
  const repo = await database(), state = await repo.create(initial('female', bound));
  const segmentId = state.pureLove!.activeSegmentId ?? 'new', ref = { ...target, segmentId };
  const draft = await ready(repo, [
    { type: 'UpdateNpc', commandId: 'link', npcId: 'friend', expectedRevision: 0, evidence: '共同确认',
      changes: { relationshipText: '同行的人', healthText: '身体健康' } },
    records(state, [
      { ...ref, op: 'establish', mutual: true, status: 'dating', relationshipCommandId: 'link' },
      { ...ref, ...living },
    ]),
  ], [
    { type: 'ApplyPureLoveBackground', commandId: 'observation', evidence: '正在备课', ...ref, expectedRevision: 0,
      changes: { innerThought: '明天的讲义还缺最后一张图。' } },
  ]);
  const before = cache === 'none' ? draft : await repo.saveDraft(configureTurnStages(draft,
    cache === 'entities' ? { useEntityStage: false } : { useWorldStage: false }), draft.draftRevision);
  const saved = await repo.setHaremGenderPreference({ saveId: state.saveId, expectedRevision: state.revision,
    expectedDraftRevision: before.draftRevision, expectedTurnId: before.turnId, preference: 'male' });
  const updated = saved.draft!;
  const world = (updated.world ?? updated.inactiveCandidates?.world)!.result;
  expect(world.worldCommands).toHaveLength(bound ? 1 : 0);
  expect(world.settlement).toEqual({ accepted: bound ? 1 : 0, skipped: [] });
  expect(world.visibleHooks).toEqual(draft.world!.result.visibleHooks);
  const restored = cache === 'none' ? updated : await repo.saveDraft(configureTurnStages(updated,
    { useEntityStage: true, useWorldStage: true }), updated.draftRevision);
  const result = (await repo.commitTurn(submission(restored))).state;
  expect(result.npc.friend).toEqual({ ...state.npc.friend, healthText: '身体健康' });
  if (!bound) expect(result.pureLove).toEqual(emptyPureLove());
  else expect(result.pureLove?.segments[segmentId]).toMatchObject({
    status: 'unconfirmed', livingSituation: { text: living.text }, innerThought: { text: '明天的讲义还缺最后一张图。' },
  });
});
