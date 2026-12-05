import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { commitCommands } from '../domain/commands';
import { createTurnDraft, rerollStory } from '../domain/drafts';
import { removeListEntry } from '../domain/listRemoval';
import { hasPhoneContact } from '../domain/npc/contacts';
import { validateVariableEdit } from '../domain/playerVariables';
import { GameStateSchema } from '../domain/state';
import { sharedContext } from '../prompts/sharedContext';
import { SaveRepository } from '../services/storage/saveRepository';
import { reserveStageSession } from '../workflows/stageGuard';
import { game } from './fixtures/game';
import { listRemovalGame } from './fixtures/listRemoval';
import { completeDraft, elapsedVariables, submission } from './fixtures/turn';

let repo: SaveRepository, factory: IDBFactory;
const item = { kind: 'item', id: 'spare' } as const;
const equipped = { kind: 'item', id: 'shirt' } as const;
const contact = { kind: 'contact', id: 'colleague' } as const;
const saveId = 'phone-fixture';

beforeEach(async () => {
  factory = new IDBFactory();
  repo = await SaveRepository.open('list-removal', factory);
  const state = listRemovalGame();
  const draft = createTurnDraft(saveId, state.revision, 'awaiting', 'regular', '');
  const entry = { state, draft };
  await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation);
});
afterEach(() => { vi.restoreAllMocks(); repo.close(); });

it('同名物品按稳定 ID 移除全部所有权，保留实体、历史、其他物品、装备与金钱', async () => {
  const before = await repo.loadGame(saveId);
  expect(before.state.items.spare.name).toBe(before.state.items.shirt.name);
  const { ownerRef, ...unowned } = before.state.items.spare;
  expect(ownerRef?.id).toBe('hero');
  const domain = removeListEntry(before.state, item);
  expect(domain.items.spare).toEqual(unowned);
  const next = await repo.removeListEntry(before, item);
  expect(next.state).toEqual({ ...domain, updatedAt: next.state.updatedAt, npcManagementRevision: 1 });
  expect(next.draft).toEqual({ ...before.draft, draftRevision: before.draft!.draftRevision + 1 });
  expect(GameStateSchema.safeParse(next.state).success).toBe(true);
  await expect(repo.removeListEntry(before, item)).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
  await expect(repo.removeListEntry(next, item)).rejects.toMatchObject({ code: 'OWNERSHIP' });
  const other = await SaveRepository.open('list-removal', factory);
  try { expect(await other.loadGame(saveId)).toEqual(next); } finally { other.close(); }
});

it('领域和仓库均禁止删除装备，先通过已有装备编辑卸下后可以删除', async () => {
  const before = await repo.loadVariableSnapshot(saveId);
  const raw = await repo.exportRaw(saveId);
  expect(() => removeListEntry(before.state, equipped)).toThrow('请先卸下该物品');
  await expect(repo.removeListEntry(before, equipped)).rejects.toMatchObject({ code: 'ITEM_EQUIPPED' });
  expect(await repo.exportRaw(saveId)).toEqual(raw);
  const edited = structuredClone(before.state);
  delete edited.protagonist.currentWear.topItemId;
  const unequipped = await repo.savePlayerVariables(before, edited);
  await expect(repo.removeListEntry(unequipped, equipped)).resolves.toMatchObject({
    state: { protagonist: { currentWear: { accessoryItemIds: [] } } },
  });
  expect((await repo.load(saveId)).items.shirt.ownerRef).toBeUndefined();
});

it('领域、正式存档与玩家变量编辑均保护特殊人物、初始同伴和核心家庭成员', async () => {
  const before = await repo.loadVariableSnapshot(saveId);
  const raw = await repo.exportRaw(saveId);
  for (const id of ['core', 'old', 'partner', 'daughter']) {
    const target = { kind: 'contact', id } as const;
    expect(() => removeListEntry(before.state, target)).toThrow('重要联系人，不可删除');
    await expect(repo.removeListEntry(before, target)).rejects.toMatchObject({ code: 'IMPORTANT_CONTACT' });
    const edited = structuredClone(before.state);
    delete edited.npc[id].phoneContact;
    expect(() => validateVariableEdit(before.state, edited)).toThrow('重要联系人，不可删除');
    await expect(repo.savePlayerVariables(before, edited)).rejects.toThrow('重要联系人，不可删除');
  }
  expect(await repo.exportRaw(saveId)).toEqual(raw);
});

it('移除联系人仅改通讯录，保留 NPC、组织、任务、事件、聊天及后续重新建立联系', async () => {
  const before = await repo.loadGame(saveId);
  const next = await repo.removeListEntry(before, contact);
  expect(hasPhoneContact(next.state, contact.id)).toBe(false);
  expect(next.state).toEqual({
    ...before.state, updatedAt: next.state.updatedAt, npcManagementRevision: 1,
    contactNpcIds: before.state.contactNpcIds.filter(id => id !== contact.id),
    phone: { ...before.state.phone, removedContactNpcIds: [contact.id] },
  });
  const other = await SaveRepository.open('list-removal', factory);
  try { expect(await other.loadGame(saveId)).toEqual(next); } finally { other.close(); }
  const later = commitCommands(next.state, 'later', next.state.revision, [{
    type: 'UpdateNpc', commandId: 'meet-again', expectedRevision: next.state.revision,
    npcId: contact.id, changes: { healthText: '健康' }, evidence: '再次见面',
  }]);
  expect(hasPhoneContact(later, contact.id)).toBe(false);
  const recalled = commitCommands(later, 'number', later.revision, [{
    type: 'UpdateNpc', commandId: 'know-number', expectedRevision: later.revision,
    npcId: contact.id, changes: { phoneContact: { status: 'known' } }, evidence: '重新交换了号码',
  }]);
  expect(hasPhoneContact(recalled, contact.id)).toBe(true);
  expect(recalled.phone.threads).toEqual(before.state.phone.threads);
});

it('后续阶段上下文读取当前归属与通讯录，同时保留旧剧情和人物记忆', async () => {
  const before = await repo.loadGame(saveId);
  const next = await repo.removeListEntry(await repo.removeListEntry(before, item), contact);
  for (const stage of ['story', 'entities', 'variables', 'world'] as const) {
    const context = sharedContext(next.state, 10, '上衣', true, { stage, playerInput: '上衣' });
    expect(context.SAVE_STATE.items.spare.ownerRef).toBeUndefined();
    expect(context.SAVE_STATE.items.shirt.ownerRef?.id).toBe('hero');
    expect(context.SAVE_STATE.contactNpcIds).not.toContain(contact.id);
    expect(context.SAVE_STATE.npc.colleague).toMatchObject({ memories: before.state.npc.colleague.memories });
    expect(context.SAVE_STATE.npc.colleague).not.toHaveProperty('phoneContact');
    expect(context.MEMORY_CONTEXT.recentTurns[0].variableGuide).toEqual(before.state.journal[0].story.variableGuide);
  }
});

it('生成会话、未结算正文与旧标签草稿不可写入，清除候选之后恢复删除权限', async () => {
  const before = await repo.loadGame(saveId);
  const session = reserveStageSession(saveId);
  try { await expect(repo.removeListEntry(before, item)).rejects.toMatchObject({ code: 'STORY_BUSY' }); }
  finally { session.release(); }
  const bound = await repo.bindTurnAction(before.draft!, '准备出门', true, true, true, before.instance);
  const candidate = rerollStory(bound, { turnKind: 'regular', narrative: '准备出门。', summary: '', variableGuide: [] });
  await repo.saveDraft(candidate, bound.draftRevision, undefined, bound);
  await expect(repo.removeListEntry(before, item)).rejects.toMatchObject({ code: 'DRAFT_CONFLICT' });
  await expect(repo.removeListEntry(await repo.loadGame(saveId), item)).rejects.toMatchObject({ code: 'STORY_BUSY' });
  await repo.deleteDraft(saveId, candidate.draftRevision, candidate, before.instance);
  const current = await repo.loadGame(saveId);
  await repo.removeListEntry(current, item);
  await expect(repo.saveDraft(candidate, bound.draftRevision, undefined, bound)).rejects.toMatchObject({ code: 'DRAFT_CONFLICT' });
});

it('事务中途失败时，正式存档、草稿和控制记录全部回滚', async () => {
  const before = await repo.loadGame(saveId);
  const raw = await repo.exportRaw(saveId);
  const put = IDBObjectStore.prototype.put;
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) {
    if (this.name === 'drafts') throw new DOMException('mock failure', 'QuotaExceededError');
    return put.apply(this, args);
  });
  await expect(repo.removeListEntry(before, contact)).rejects.toThrow('mock failure');
  vi.restoreAllMocks();
  expect(await repo.exportRaw(saveId)).toEqual(raw);
});

it('撤回恢复目标回合的物品与通讯录快照，保留历史并拒绝旧视图', async () => {
  const fixture = listRemovalGame();
  const state = game();
  state.items = fixture.items;
  state.npc.colleague = { ...fixture.npc.colleague, memories: [] };
  state.contactNpcIds = ['colleague'];
  await repo.create(state);
  const first = await repo.commitTurn(submission(await completeDraft(repo), ''));
  await repo.bindTurnAction(first.draft, '继续日常', true, true);
  const second = await repo.commitTurn(submission(await completeDraft(repo, { variables: await elapsedVariables(repo, '继续日常', 60) }), ''));
  const removed = await repo.removeListEntry(await repo.removeListEntry(second, item), contact);
  const restored = await repo.undoTurn({ saveId: 'save-a', expectedRevision: removed.state.revision,
    expectedDraft: removed.draft, operationId: 'undo-list-fixture' });
  expect(restored.state.items.spare).toEqual(first.state.items.spare);
  expect(hasPhoneContact(restored.state, contact.id)).toBe(true);
  expect(restored.state.journal).toEqual(first.state.journal);
  await expect(repo.removeListEntry(removed, item)).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
});
