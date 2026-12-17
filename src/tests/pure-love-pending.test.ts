import { IDBFactory } from 'fake-indexeddb';
import { expect, it } from 'vitest';
import type { DomainCommand } from '../domain/commands';
import { configureTurnStages, createTurnDraft, rerollStory, TurnDraftSchema } from '../domain/drafts';
import { changeManualPartner } from '../domain/pureLove/apply';
import {
  pureLoveDependentIsolationReason, pureLovePreferenceConflictReason, reconcilePendingPureLove,
} from '../domain/pureLove/pending';
import { emptyPureLove, type PureLoveCommand } from '../domain/pureLove/schema';
import { settleTurn } from '../domain/turnCommit';
import { SaveRepository } from '../services/storage/saveRepository';
import { validateTurnCandidates } from '../services/validation/turnCommit';
import { npc } from './fixtures/game';
import { completeDraft, saveFixtureStory, submission } from './fixtures/turn';
import { projectedTime, worldState } from './fixtures/world';

const quote = '两人明确同意成为恋人。';
const narrative = '两人相约在诊所门口。' + quote + '十分钟后各自离开。';
type Change = PureLoveCommand['changes'][number];
const establish = (npcId: string, relationshipCommandId = 'relation', segmentId = 'new') => ({
  op: 'establish' as const, npcId, identityKey: `identity-${npcId}`, segmentId,
  mutual: true as const, quote, relationshipCommandId, status: 'dating' as const,
});
function relationship(...changes: Change[]): PureLoveCommand {
  return { type: 'ApplyPureLoveChanges', commandId: 'partner', expectedRevision: 0, evidence: quote, changes };
}
function update(npcId: string, commandId = 'relation', relationshipText = '双方已确认恋爱关系') {
  return { type: 'UpdateNpc' as const, commandId, expectedRevision: 0, evidence: quote, npcId, changes: { relationshipText } };
}
function initial() {
  const state = worldState();
  state.relationshipMode = 'pureLove';
  state.pureLove = emptyPureLove();
  state.haremGenderPreference = 'any';
  state.npc.scene = { ...state.npc.scene, gender: 'female', age: 32 };
  return state;
}
async function prepare(repo: SaveRepository, commands: DomainCommand[]) {
  return completeDraft(repo, {
    narrative,
    entitiesSettlement: { accepted: commands.length, skipped: [], formatWarning: true },
    variables: {
      commands: [...commands, { type: 'SetWorldClock', commandId: 'clock', evidence: '经过十分钟', worldClock: projectedTime }],
      rejectedSuggestions: [], unresolved: [],
    },
  });
}

it.each([false, true])('改偏好后重启，保留正文和其他更新，拒绝过期提交且同一回合只结算一次（缓存 %s）', async cached => {
  const factory = new IDBFactory();
  const name = `pure-love-pending-${cached}`;
  let repo = await SaveRepository.open(name, factory);
  try {
    const state = await repo.create(initial());
    const id = cached ? 'new-person' : 'scene';
    const independent: DomainCommand = cached
      ? { type: 'CreateNpc', commandId: 'new-person', evidence: '两人在诊所相识',
        npc: { ...npc(id), name: '庄远', gender: 'male', age: 32, relationshipText: '朋友' } }
      : update(id, 'earlier', '约好下周共同复诊的朋友');
    const linked: DomainCommand = cached ? update(id) : {
      ...update(id), changes: { ...update(id).changes, healthText: '已康复' },
      affinityChange: { from: 30, to: 32, reason: '共同复诊时建立信任' },
    };
    const ready = await prepare(repo, [independent, linked, relationship(establish(id))]);
    validateTurnCandidates(state, ready);
    const before = cached ? await repo.saveDraft(configureTurnStages(ready, { useEntityStage: false }), ready.draftRevision) : ready;
    const preference = cached ? 'female' : 'male';
    const saved = await repo.setHaremGenderPreference({
      saveId: state.saveId, expectedRevision: state.revision, expectedDraftRevision: before.draftRevision,
      expectedTurnId: before.turnId, preference,
    });
    expect(saved.state.npc).toEqual(state.npc);
    expect(saved.draft?.draftRevision).toBe(before.draftRevision + 1);
    expect(saved.draft?.story).toEqual(ready.story);
    expect(saved.draft?.storyRevision).toBe(ready.storyRevision);
    const scope = cached ? saved.draft!.inactiveCandidates! : saved.draft!;
    expect(scope.variables).toEqual(ready.variables);
    expect(scope.world).toEqual(ready.world);
    const result = scope.entities!.result;
    expect(result.commands).toEqual(cached ? [independent] : [independent,
      { ...linked, changes: { relationshipText: '约好下周共同复诊的朋友', healthText: '已康复' } }]);
    expect(result.settlement).toEqual({ accepted: cached ? 1 : 2, skipped: [], formatWarning: true });
    expect(result.rejectedSuggestions).toEqual([
      { reference: id, reason: pureLovePreferenceConflictReason },
      { reference: id, reason: pureLoveDependentIsolationReason },
    ]);
    repo.close();
    repo = await SaveRepository.open(name, factory);
    const loaded = await repo.loadGame(state.saveId);
    expect(loaded.state.haremGenderPreference).toBe(preference);
    expect(loaded.draft).toEqual(saved.draft);
    expect(reconcilePendingPureLove(loaded.state, loaded.draft!)).toBe(loaded.draft);
    await expect(repo.commitTurn(submission(ready))).rejects.toMatchObject({ code: 'DRAFT_CONFLICT' });
    await expect(repo.saveDraft({ ...before, draftRevision: before.draftRevision + 1 }, before.draftRevision, undefined, before))
      .rejects.toMatchObject({ code: 'DRAFT_CONFLICT' });
    const restored = cached
      ? await repo.saveDraft(configureTurnStages(loaded.draft!, { useEntityStage: true }), loaded.draft!.draftRevision)
      : loaded.draft!;
    validateTurnCandidates(loaded.state, restored);
    const committed = await repo.commitTurn(submission(restored));
    expect(committed.state.journal.at(-1)?.story.narrative).toBe(narrative);
    expect(committed.state.journal.at(-1)?.settlement?.entities).toEqual(result.settlement);
    expect(committed.state.worldClock).toBe(projectedTime);
    expect(committed.state.pureLove).toEqual(emptyPureLove());
    expect(committed.state.npc[id]).toMatchObject(cached
      ? { name: '庄远', relationshipText: '朋友', affinity: 30 }
      : { relationshipText: '约好下周共同复诊的朋友', healthText: '已康复', affinity: 32 });
    expect((await repo.commitTurn(submission(restored))).replayed).toBe(true);
  } finally { repo.close(); }
});

it('重 Roll 后旧缓存和旧引用均不能复活，重做候选按新偏好独立结算', async () => {
  const repo = await SaveRepository.open('pure-love-reroll', new IDBFactory());
  try {
    const state = await repo.create(initial());
    const ready = await prepare(repo, [update('scene'), relationship(establish('scene'))]);
    const hidden = await repo.saveDraft(configureTurnStages(ready, { useEntityStage: false }), ready.draftRevision);
    const { draft } = await repo.setHaremGenderPreference({
      saveId: state.saveId, expectedRevision: state.revision, expectedDraftRevision: hidden.draftRevision,
      expectedTurnId: hidden.turnId, preference: 'male',
    });
    expect(draft?.inactiveCandidates?.entities?.result.commands).toEqual([]);
    const rerolled = await saveFixtureStory(repo, rerollStory(draft!, { ...draft!.story!, narrative: '两人只是互道晚安。' }), draft!.draftRevision);
    const enabled = await repo.saveDraft(configureTurnStages(rerolled, { useEntityStage: true }), rerolled.draftRevision);
    expect(enabled.inactiveCandidates).toBeUndefined();
    expect(enabled.entities).toBeUndefined();
    await expect(repo.commitTurn(submission(ready))).rejects.toMatchObject({ code: 'DRAFT_CONFLICT' });
    const replacement = await completeDraft(repo, { narrative: '互道晚安后，各自回家。' });
    const committed = await repo.commitTurn(submission(replacement));
    expect(committed.state.pureLove).toEqual(emptyPureLove());
    expect(committed.state.npc.scene.relationshipText).toBe(state.npc.scene.relationshipText);
    expect(committed.state.journal.at(-1)?.story.narrative).toBe(replacement.story?.narrative);
  } finally { repo.close(); }
});

function candidate(commands: DomainCommand[], text = narrative) {
  const draft = rerollStory(createTurnDraft('save-a', 0, 'pending', 'opening', '', false, false, true), {
    turnKind: 'opening', narrative: text, summary: '复诊', variableGuide: [],
  });
  return TurnDraftSchema.parse({
    ...draft, stageStatus: { ...draft.stageStatus, entities: 'ready' },
    entities: { storyRevision: draft.storyRevision, candidateRevision: 1, validation: 'structural', contactedNpcIds: ['scene'],
      result: { commands, rejectedSuggestions: [{ reason: '原拒绝记录' }], unresolved: ['保留疑点'],
        settlement: { accepted: commands.length, skipped: [] } } },
  });
}

it('手动绑定的对象首次确立关系仍受新偏好约束，档案和既有资料保留', () => {
  const state = initial();
  state.contactNpcIds = ['scene'];
  changeManualPartner(state, { npcId: 'scene', identityKey: state.npc.scene.identityKey });
  state.haremGenderPreference = 'male';
  const before = structuredClone(state);
  const draft = candidate([update('scene'), relationship(establish('scene', 'relation', state.pureLove!.activeSegmentId!))]);
  const revised = reconcilePendingPureLove(state, draft);
  expect(revised.entities?.result.commands).toEqual([]);
  expect(settleTurn(state, revised, state.updatedAt).pureLove).toEqual(before.pureLove);
  expect(state).toEqual(before);
});

it('同人新关系冲突只隔离新段落及其依赖，旧关系的升级、结束和无关资料仍有效', () => {
  const state = initial();
  state.haremGenderPreference = 'male';
  state.pureLove!.activeSegmentId = 'old';
  state.pureLove!.segments.old = {
    id: 'old', npcId: 'scene', identityKey: 'identity-scene', origin: 'story', status: 'dating',
    history: [{ status: 'dating', reason: '确立关系', turnId: 'previous', at: state.worldClock }],
    timeline: [], keepsakes: [], promises: [], jointPlans: [],
  };
  const upgrade = { ...establish('scene', 'old-upgrade', 'old'), status: 'engaged' as const, quote: '两人订婚' };
  const end = { op: 'end' as const, npcId: 'scene', identityKey: 'identity-scene', segmentId: 'old',
    reason: 'breakup' as const, quote: '双方分手', relationshipCommandId: 'old-end' };
  const linked = { ...update('scene'), changes: { relationshipText: '重新相恋', healthText: '身体健康' } };
  const old = [update('scene', 'old-upgrade', '订婚'), update('scene', 'old-end', '解除婚约')];
  const draft = candidate([...old, linked, update('scene', 'new-end', '再次分手'),
    relationship(upgrade, end, establish('scene'), { ...end, segmentId: 'new', quote: '再次分手', relationshipCommandId: 'new-end' })],
    '两人订婚后，双方分手。重逢时，' + quote + '后来彼此决定再次分手。');
  const before = structuredClone(draft);
  const revised = reconcilePendingPureLove(state, draft);
  const result = revised.entities!.result;
  expect(draft).toEqual(before);
  expect(result.commands).toEqual([...old, { ...linked, changes: { healthText: '身体健康' } }, relationship(upgrade, end)]);
  expect(result.settlement?.accepted).toBe(4);
  expect(result.unresolved).toEqual(['保留疑点']);
  expect(result.rejectedSuggestions.map(item => item.reason)).toEqual([
    '原拒绝记录', pureLovePreferenceConflictReason, pureLoveDependentIsolationReason,
    pureLoveDependentIsolationReason, pureLoveDependentIsolationReason,
  ]);
  const committed = settleTurn(state, revised, state.updatedAt);
  expect(committed.pureLove!.segments.old.history.map(entry => entry.status)).toEqual(['dating', 'engaged', 'ended']);
  expect(committed.pureLove!.segments.new).toBeUndefined();
  expect(committed.npc.scene).toMatchObject({ relationshipText: '解除婚约', healthText: '身体健康' });
});

it('补录性别后按稳定身份复核，未知身份与普通建档不被当作偏好冲突删除', () => {
  const state = initial();
  state.npc.scene.gender = 'unknown';
  state.haremGenderPreference = 'male';
  const person = { ...update('scene'), changes: { relationshipText: '恋人', gender: 'female' as const } };
  const draft = candidate([person, relationship(establish('scene'))]);
  expect(reconcilePendingPureLove(state, draft).entities?.result.commands).toEqual([{ ...person, changes: { gender: 'female' } }]);
  const unknown = candidate([update('scene'), relationship(establish('scene'))]);
  expect(reconcilePendingPureLove(state, unknown)).toBe(unknown);
  const stale = candidate([person, relationship({ ...establish('scene'), identityKey: 'another-id' })]);
  expect(reconcilePendingPureLove(state, stale)).toBe(stale);
  const creation: DomainCommand = { type: 'CreateNpc', commandId: 'new', evidence: quote,
    npc: { ...npc('new'), gender: 'female', age: 26, relationshipText: '多年同事' } };
  const newlyCreated = candidate([creation, relationship(establish('new', 'new'))]);
  expect(reconcilePendingPureLove(state, newlyCreated).entities?.result.commands).toEqual([creation]);
  expect(reconcilePendingPureLove({ ...state, haremGenderPreference: 'any' }, draft)).toBe(draft);
  expect(reconcilePendingPureLove(worldState(), draft)).toBe(draft);
});

it('同人跨段共用最终关系说明，缓存后偏好改变时不留下不成立的说明或半次关系变更', () => {
  const state = initial();
  state.pureLove!.activeSegmentId = 'old';
  state.pureLove!.segments.old = {
    id: 'old', npcId: 'scene', identityKey: 'identity-scene', origin: 'story', status: 'dating',
    history: [{ status: 'dating', reason: '确立关系', turnId: 'previous', at: state.worldClock }],
    timeline: [], keepsakes: [], promises: [], jointPlans: [],
  };
  const draft = candidate([update('scene', 'relation', '重新相恋'), relationship({
    op: 'end', npcId: 'scene', identityKey: 'identity-scene', segmentId: 'old',
    reason: 'breakup', relationshipCommandId: 'relation',
  }, establish('scene'))], narrative);
  expect(settleTurn(state, draft, state.updatedAt).pureLove!.activeSegmentId).toBe('new');
  state.haremGenderPreference = 'male';
  const revised = reconcilePendingPureLove(state, draft);
  const saved = settleTurn(state, revised, state.updatedAt);
  expect(saved.npc.scene.relationshipText).toBe(state.npc.scene.relationshipText);
  expect(saved.pureLove).toEqual(state.pureLove);
});
