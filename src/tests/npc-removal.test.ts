import { expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { createTurnDraft } from '../domain/drafts';
import { GameStateSchema } from '../domain/state';
import { removeListEntry } from '../domain/listRemoval';
import { npcRemovalReason } from '../domain/npc/removal';
import { setNpcImportance } from '../domain/npc/profiles';
import { playerView } from '../ui/panels/playerView';
import { createSystemConfig, initializeSystem } from '../domain/systemFlow/templates';
import { sharedContext } from '../prompts/sharedContext';
import { SaveRepository } from '../services/storage/saveRepository';
import { commitListRemovalTurn } from './fixtures/listRemoval';
import { npcRemovalGame } from './fixtures/npcRemoval';

const target = { kind: 'npc', id: 'colleague' } as const;
it('解除正式关联后保留人物以外的历史正文、事件、任务和记忆', () => {
  const state = npcRemovalGame();
  const next = removeListEntry(state, target);
  expect(() => GameStateSchema.parse(next)).not.toThrow();
  expect(next.npc.colleague).toBeUndefined();
  expect(next.contactNpcIds).not.toContain('colleague');
  expect(next.phone.threads.colleague).toBeUndefined();
  expect(next.phone.scheduled).toEqual([]);
  expect(next.phone.formerDirectThreads).toEqual([{ name: '许舟', createdAt: state.phone.threads.colleague.createdAt,
    createdTurnId: state.phone.threads.colleague.createdTurnId, messages: state.phone.threads.colleague.messages }]);
  expect(Object.values(next.phone.groups ?? {})[0]).toMatchObject({
    members: ['old'], history: [
      { audience: ['old'], action: { invitees: ['old'] }, outcomes: [{ npcId: 'old', status: 'joined' }] },
      { audience: ['old'], outcomes: [], formerReplies: [{ name: '许舟', text: ' 我记下了。 ' }] },
    ],
  });
  expect(next.phone.moments).toMatchObject([{ author: { kind: 'formerNpc', name: '许舟' },
    npcLikes: [], npcComments: [{ formerName: '许舟', text: '许舟的历史评论' }] }]);
  expect(next.organizations.business).toMatchObject({ keyNpcIds: [], members: [], leadership: [{ publicName: '许舟' }] });
  expect(next.organizations.business.leadership?.[0].npcId).toBeUndefined();
  expect(next.organizations.business.departments?.[0].headNpcId).toBeUndefined();
  expect(next.tasks.delivery).toEqual({ ...state.tasks.delivery, actorRef: undefined });
  expect(next.events.handoff).toEqual({ ...state.events.handoff, actorRefs: [] });
  expect(next.retiredEvents.retired.detail).toEqual({ ...state.retiredEvents.retired.detail, actorRefs: [] });
  expect(next.timeline[0]).toEqual({ ...state.timeline[0], sourceRef: undefined, actorRefs: [] });
  expect(next.journal[0].story).toEqual(state.journal[0].story);
  expect(next.journal[0].relatedActorRefs).toEqual([]);
  expect(next.items.spare.ownerRef).toBeUndefined();
  expect(next.economy.otherAssets.shop.ownerRef).toBeUndefined();
  expect(next.npc.core.kind === 'special' && next.npc.core.relationshipNetwork?.[0]).toEqual({
    name: '许舟', relationship: '同事', description: '合作过。',
  });
  expect(next.npc.core.memories[0].affectedEntityRefs).toEqual([{ kind: 'npc', id: 'core' }]);
  expect(next.memories.long[0]).toMatchObject({ text: '许舟过去的事。', affectedEntityRefs: [] });
  expect(next.memories.npcSummaries.colleague).toBeUndefined();
  expect(next.memories.formerNpcMemories).toMatchObject([{ name: '许舟', memories: [{ affectedEntityRefs: [],
    text: '许舟记下了交接上衣的约定。' }], summaries: [{ affectedEntityRefs: [] }] }]);
  expect(sharedContext(next, 10, '继续', true).SAVE_STATE.memories).not.toHaveProperty('formerNpcMemories');
  expect(JSON.stringify(next)).not.toContain('"colleague"');
  expect(state.npc.colleague).toBeDefined();
});

it('解除家庭与休眠档案中的人物关联，并保留历史文字的可见性', () => {
  let state = npcRemovalGame();
  state.npc.partner.onScene = false;
  state = setNpcImportance(state, 'hidden', state.npc.hidden.identityKey, 'special');
  const other = state.npc.hidden;
  if (other.kind !== 'special') throw new Error('Expected special NPC');
  other.relationshipNetwork = [{ npcId: 'partner', name: '方宁', relationship: '相识', description: '同城认识。' }];
  state = setNpcImportance(state, 'hidden', other.identityKey, 'ordinary');
  const household = state.harem!;
  household.members.partner.plan = { action: '整理记录', status: 'active', visibility: 'internal',
    turnId: 'evening', at: state.worldClock, reason: '仅内部可见的计划依据' };
  const next = removeListEntry(state, { kind: 'npc', id: 'partner' });
  expect(next.harem).toMatchObject({ members: {}, children: [], pairs: [] });
  expect(next.dormantNpcProfiles?.hidden.profile.relationshipNetwork).toEqual([
    { name: '方宁', relationship: '相识', description: '同城认识。' },
  ]);
  expect(next.memories.formerNpcMemories?.[0].relationshipNotes).toMatchObject([
    { text: '共同生活', visibility: 'player_known' },
    { text: '仅内部可见的计划依据', visibility: 'internal' },
    { text: '家人相认', visibility: 'player_known' },
  ]);
  expect(playerView(next).memories.map(entry => entry.text)).toContain('家人相认');
  expect(playerView(next).memories.map(entry => entry.text)).not.toContain('仅内部可见的计划依据');
  expect(JSON.stringify(next)).not.toContain('"partner"');
});

it('在场、创角同伴、绑定系统人物与待结算参与者均受领域保护', () => {
  const state = npcRemovalGame(), draft = createTurnDraft(state.saveId, state.revision, 'pending-npc-turn', 'regular', '');
  expect(npcRemovalReason(state, 'core')).toContain('当前在场');
  expect(npcRemovalReason(state, 'old')).toContain('创角同伴');
  state.system = initializeSystem(createSystemConfig('doll'));
  state.system.specialFeatures.doll!.npcId = 'colleague';
  expect(() => removeListEntry(state, target)).toThrow('系统绑定人物不可删除');
  delete state.system;
  draft.momentPending = [{ kind: 'like', id: 'moment-like', momentId: 'colleague-post', liked: true }];
  expect(() => removeListEntry(state, target, draft)).toThrow('涉及待结算操作');
  delete draft.momentPending;
  draft.phonePending = [{ id: crypto.randomUUID(), baseTurnId: 'evening', at: state.worldClock,
    text: '待结算', reply: { npcId: 'colleague', status: 'unread' } }];
  expect(() => removeListEntry(state, target, draft)).toThrow('涉及待结算操作');
});

it('正式保存、重开、继续回合和两次撤回保留对应时间线', async () => {
  const factory = new IDBFactory();
  let repo = await SaveRepository.open('npc-removal', factory);
  const state = npcRemovalGame();
  try {
    const draft = createTurnDraft(state.saveId, state.revision, 'await-npc', 'regular', '');
    await repo.importBackup({ state, draft }, (await repo.compareBackup({ state, draft })).confirmation);
    await commitListRemovalTurn(repo);
    const version = await repo.loadGame(state.saveId);
    for (const id of ['old', 'core']) await expect(repo.removeListEntry(version, { kind: 'npc', id })).rejects.toMatchObject({ code: 'NPC_REMOVAL' });
    const removed = await repo.removeListEntry(version, target);
    await expect(repo.removeListEntry(version, target)).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
    repo.close();
    repo = await SaveRepository.open('npc-removal', factory);
    expect(await repo.loadGame(state.saveId)).toEqual(removed);
    await commitListRemovalTurn(repo);
    async function undo() {
      const current = await repo.loadGame(state.saveId);
      return repo.undoTurn({ saveId: state.saveId, expectedRevision: current.state.revision,
        expectedDraft: current.draft, operationId: crypto.randomUUID() });
    }
    expect((await undo()).state).toMatchObject({ npc: removed.state.npc, phone: removed.state.phone, memories: removed.state.memories });
    const restored = (await undo()).state;
    for (const key of ['npc', 'phone', 'memories', 'tasks', 'events', 'organizations', 'timeline', 'journal'] as const)
      expect(restored[key], key).toEqual(state[key]);
    expect((await repo.load(state.saveId)).npc.colleague).toEqual(state.npc.colleague);
  } finally { repo.close(); }
});
