import { legacyMoneyFixture } from './fixtures/legacyMoney';
import { expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { createTurnDraft, rerollStory } from '../domain/drafts';
import { GameStateSchema } from '../domain/state';
import { commitCommands } from '../domain/commands';
import { migrateSave } from '../services/storage/migrations';
import { parseWorld } from '../services/validation/aiOutputs';
import { npcKnowledgeContext } from '../domain/memories/npcMemory';
import { removeListEntry } from '../domain/listRemoval';
import { npcRemovalReason } from '../domain/npc/removal';
import { setNpcImportance } from '../domain/npc/profiles';
import { playerView } from '../ui/panels/playerView';
import { createSystemConfig, initializeSystem } from '../domain/systemFlow/templates';
import { sharedContext } from '../prompts/sharedContext';
import { SaveRepository } from '../services/storage/saveRepository';
import { parseBackup, serializeBackup } from '../services/storage/backup';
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
  expect(next.tasks.delivery).toEqual({ ...state.tasks.delivery, actorRef: undefined, status: 'cancelled' });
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
    expect(await repo.turnComparison(removed.state)).toEqual({ available: true, before: state });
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

it('正式主事件和子事件失去唯一参与者后，保留原计划并可正常结案', async () => {
  const state = npcRemovalGame();
  const clock = state.worldClock, start = '2026-10-18T20:00:00+08:00';
  const planned = { ...state.events.handoff, startAt: start, estimatedEndAt: clock, status: 'active' as const,
    backgroundText: '已有阶段计划。', goalText: '完成清点。' };
  const main = { ...planned, id: 'main-plan', eventKind: 'main' as const, linkedTaskIds: [] };
  const { estimatedEndAt: fixedEndAt, ...child } = planned;
  state.events[main.id] = main;
  state.events.handoff = { ...child, eventKind: 'sub', parentEventId: main.id, fixedEndAt };
  expect(GameStateSchema.parse(state)).toEqual(state);
  const deleted = removeListEntry(state, target);
  expect(deleted.events[main.id]).toEqual({ ...main, actorRefs: [] });
  expect(deleted.events.handoff).toEqual({ ...state.events.handoff, actorRefs: [] });

  const action = '核对清点结果';
  const draft = createTurnDraft(state.saveId, state.revision, 'settle-stage', 'regular', '');
  const finish = (value: typeof deleted.events[string]) => ({
    type: 'SaveEvent' as const, commandId: 'close-' + value.id, evidence: '现有清点记录已关闭。',
    event: { ...value, status: 'resolved' as const, resolvedAt: clock, resolutionText: '清点记录结束。',
      outcome: 'success' as const, sourceTurnIds: ['evening', draft.turnId] },
  });
  const repo = await SaveRepository.open('removed-stage-settlement', new IDBFactory());
  try {
    const backup = { state: deleted, draft };
    await repo.importBackup(backup, (await repo.compareBackup(backup)).confirmation);
    const live = await repo.loadGame(state.saveId);
    await repo.bindTurnAction(live.draft!, action, true, true, true, live.instance);
    const narrative = '按已整理的清点记录，确认阶段已经结案。';
    const parsedDraft = rerollStory((await repo.loadDraft(state.saveId))!,
      { turnKind: 'regular', narrative, summary: '清点结案', variableGuide: [] });
    const { completeDraft, elapsedVariables, submission } = await import('./fixtures/turn');
    const ready = await completeDraft(repo, { narrative, variables: await elapsedVariables(repo, '经过一分钟', 60), world: parseWorld(JSON.stringify({
      worldCommands: [], taskCommands: [], eventCommands: [finish(deleted.events.handoff), finish(deleted.events[main.id])],
      visibleHooks: [], unresolved: [],
    }), deleted, parsedDraft) });
    const result = await repo.commitTurn(submission(ready, ''), live.instance);
    expect(result.state.events[main.id]).toMatchObject({ status: 'resolved', actorRefs: [] });
    expect(result.state.events.handoff).toMatchObject({ status: 'resolved', actorRefs: [], linkedTaskIds: ['delivery'] });
    expect(result.state.tasks.delivery).toMatchObject({ status: 'cancelled', linkedEventId: 'handoff' });
    expect(await repo.load(state.saveId)).toEqual(result.state);
  } finally { repo.close(); }
  const newActorless = { ...finish(deleted.events.handoff), event: { ...finish(deleted.events.handoff).event, id: 'new-plan' } };
  expect(() => commitCommands(deleted, draft.turnId, deleted.revision, [newActorless])).toThrow();
});

it('World 可以推进已失去参与者的事件，新增事件和现有参与者仍受保护', () => {
  const state = npcRemovalGame();
  const estimatedEndAt = new Date(Date.parse(state.worldClock) + 60_000).toISOString();
  const original = { ...state.events.handoff, eventKind: 'main' as const, status: 'scheduled' as const,
    startAt: state.worldClock, estimatedEndAt, backgroundText: '已有清点计划。', goalText: '清点交接材料。' };
  state.events.handoff = original;
  const draft = rerollStory(createTurnDraft(state.saveId, state.revision, 'continue-event', 'regular', '继续清点'),
    { turnKind: 'regular', narrative: '清点工作开始，新的预计结束时间已经确定。', summary: '开始清点', variableGuide: [] });
  const updated = { ...original, status: 'active' as const, actorRefs: [],
    estimatedEndAt: new Date(Date.parse(estimatedEndAt) + 120_000).toISOString(), sourceTurnIds: ['evening', draft.turnId] };
  const response = (event: typeof updated) => JSON.stringify({
    worldCommands: [], taskCommands: [], eventCommands: [
      { type: 'SaveEvent', commandId: 'advance-event', evidence: '清点已开始，预计结束时间延后。', event },
    ], visibleHooks: [], unresolved: [],
  });

  const invalidPlan = expect.objectContaining({ details: expect.objectContaining({ worldRule: 'event_plan' }) });
  expect(() => parseWorld(response(updated), state, draft)).toThrow(invalidPlan);
  const deleted = removeListEntry(state, target);
  expect(() => parseWorld(response({ ...updated, id: 'new-event' }), deleted, draft)).toThrow(invalidPlan);
  const result = parseWorld(response(updated), deleted, draft);
  const next = commitCommands(deleted, draft.turnId, deleted.revision, result.eventCommands);
  expect(next.events.handoff).toMatchObject({
    status: 'active', actorRefs: [], estimatedEndAt: updated.estimatedEndAt, linkedTaskIds: ['delivery'],
  });
});

it('删除后取消三种未终态任务，保留终态成果、交接及双向事件链接', () => {
  const state = npcRemovalGame(), delivery = state.tasks.delivery;
  for (const status of ['planned', 'active', 'blocked'] as const) {
    state.tasks[status] = { ...delivery, id: status, status };
    state.events.handoff.linkedTaskIds.push(status);
  }
  const resolution = { at: state.worldClock, outcome: 'success' as const,
    result: '清点表已完成。', reason: '已正式验收。', sourceTurnId: 'evening' };
  state.tasks.done = { ...delivery, id: 'done', status: 'completed', startAt: state.worldClock,
    dueAt: state.worldClock, resolution };
  state.events.handoff.linkedTaskIds.push('done');
  state.tasks.active.startAt = state.worldClock;
  state.tasks.active.handoff = { fromTaskId: 'done', at: state.worldClock, channel: '书面',
    content: '交接清点表。', necessity: '复核资料。', knowledgeKind: 'observed' };
  const deleted = removeListEntry(state, target);
  for (const status of ['planned', 'active', 'blocked'] as const)
    expect(deleted.tasks[status]).toEqual({ ...state.tasks[status], actorRef: undefined, status: 'cancelled' });
  expect(deleted.tasks.done).toEqual({ ...state.tasks.done, actorRef: undefined });
  expect(deleted.events.handoff.linkedTaskIds).toEqual(state.events.handoff.linkedTaskIds);
  expect(() => commitCommands(deleted, 'reassign', deleted.revision, [{ type: 'SaveTask', commandId: 'bad',
    evidence: '试图改派。', task: { ...deleted.tasks.active, actorRef: { kind: 'protagonist', id: deleted.protagonist.id } } }]))
    .toThrow();
});

it('V12 在用和休眠长期记忆迁入统一层，删除后保留有效总结来源', () => {
  let state = npcRemovalGame();
  state = setNpcImportance(state, 'hidden', state.npc.hidden.identityKey, 'special');
  state = setNpcImportance(state, 'hidden', state.npc.hidden.identityKey, 'ordinary');
  const core = state.npc.core;
  if (core.kind !== 'special') throw new Error('Expected special NPC');
  const source = core.memories.pop()!;
  core.longTermMemories = [source];
  state.dormantNpcProfiles!.hidden.profile.longTermMemories = [{ ...source, id: 'dormant-memory',
    affectedEntityRefs: [{ kind: 'npc', id: 'hidden' }, { kind: 'npc', id: 'colleague' }] }];
  state.memories.npcSummaries.core = [{
    id: 'legacy-summary', text: '保留的旧总结。', affectedEntityRefs: source.affectedEntityRefs,
    sourceTurnIds: source.sourceTurnIds, createdAtGameTime: source.createdAtGameTime, visibility: 'npc_private',
    npcProvenance: { npcId: 'core', identityKey: core.identityKey, sourceMemoryIds: [source.id],
      knowledgeKind: 'unknown', sourceVisibility: source.visibility },
  }];
  const raw = legacyMoneyFixture({ ...state, schemaVersion: 12 });
  const original = structuredClone(raw);
  const migrated = migrateSave(raw);
  expect(migrated.schemaVersion).toBe(17);
  expect(raw).toEqual(original);
  const deleted = removeListEntry(migrated, target);
  expect(deleted.npc.core.memories.map(memory => memory.affectedEntityRefs)).toEqual([[{ kind: 'npc', id: 'core' }]]);
  expect(deleted.npc.hidden.memories[0]).toMatchObject({ id: 'dormant-memory', affectedEntityRefs: [{ kind: 'npc', id: 'hidden' }] });
  expect(deleted.dormantNpcProfiles?.hidden.profile.longTermMemories).toEqual([]);
  expect(npcKnowledgeContext(deleted, 'core').summaries).toEqual(deleted.memories.npcSummaries.core);
  expect(deleted.memories.npcSummaries.core[0].npcProvenance).toEqual(raw.memories.npcSummaries.core[0].npcProvenance);
  expect(JSON.stringify(deleted)).not.toContain('"colleague"');
});


it('V12 备份迁移可回读，V14 删除档导出后可恢复归档和已取消任务', async () => {
  const old = npcRemovalGame();
  const raw = legacyMoneyFixture({ ...old, schemaVersion: 12 });
  const repo = await SaveRepository.open('npc-version-roundtrip', new IDBFactory());
  const imported = await SaveRepository.open('npc-restored-roundtrip', new IDBFactory());
  try {
    const initial = { state: migrateSave(raw) };
    await repo.importBackup(initial, (await repo.compareBackup(initial)).confirmation);
    const before = await repo.loadGame(old.saveId);
    const deleted = await repo.removeListEntry(before, target);
    const [entry] = await repo.exportBackup([old.saveId], false);
    const text = await serializeBackup([entry], '1.2.2');
    const [readback] = (await parseBackup(text)).entries;
    expect(readback.ok).toBe(true);
    if (!readback.ok) throw new Error(readback.error);
    expect(readback.state).toEqual(deleted.state);
    await imported.importBackup(readback, (await imported.compareBackup(readback)).confirmation);
    expect(await imported.load(old.saveId)).toEqual(deleted.state);
  } finally { repo.close(); imported.close(); }
});
