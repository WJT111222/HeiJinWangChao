import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { commitCommands } from '../domain/commands';
import { createTurnDraft, rerollStory } from '../domain/drafts';
import { removeListEntry } from '../domain/listRemoval';
import { hasPhoneContact } from '../domain/npc/contacts';
import { validateVariableEdit } from '../domain/playerVariables';
import { deliverPhone, recordPhone, schedulePhone } from '../domain/phone';
import { restoreChat } from '../domain/phoneChat';
import { phoneContext } from '../prompts/phoneContext';
import { migrateSave } from '../services/storage/migrations';
import { AiClient } from '../services/ai/client';
import { defaultAiConfig } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';
import { defaultSettings } from '../ui/settings/model';
import { sendPrivateChat } from '../workflows/phoneChat';
import { sendGroupChat } from '../workflows/groupChat';
import { GameStateSchema } from '../domain/state';
import { sharedContext } from '../prompts/sharedContext';
import { SaveRepository } from '../services/storage/saveRepository';
import { reserveStageSession, StageGuard } from '../workflows/stageGuard';
import { commitListRemovalTurn, listRemovalGame } from './fixtures/listRemoval';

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

it('同名物品按稳定 ID 删除当前实体和全部数量，保留历史、其他物品、装备与金钱', async () => {
  const before = await repo.loadGame(saveId);
  expect(before.state.items.spare.name).toBe(before.state.items.shirt.name);
  const items = { ...before.state.items };
  delete items.spare;
  const domain = removeListEntry(before.state, item);
  expect(domain).toEqual({ ...before.state, items });
  expect(() => commitCommands(domain, 'later', domain.revision, [{
    type: 'TransferItem', itemId: item.id, from: null,
    to: { kind: 'protagonist', id: 'hero' }, commandId: 'reuse-spare', evidence: '尝试从旧记录拾取上衣',
  }])).toThrow(expect.objectContaining({ code: 'OWNERSHIP' }));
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
  expect((await repo.load(saveId)).items.shirt).toBeUndefined();
});

it('通讯录入口保留重要联系人的操作规则，存档编辑器可修订任意联系资料', async () => {
  const before = await repo.loadVariableSnapshot(saveId);
  const raw = await repo.exportRaw(saveId);
  for (const id of ['core', 'old', 'partner', 'daughter']) {
    const target = { kind: 'contact', id } as const;
    expect(() => removeListEntry(before.state, target)).toThrow('重要联系人，不可删除');
    await expect(repo.removeListEntry(before, target)).rejects.toMatchObject({ code: 'IMPORTANT_CONTACT' });
    const edited = structuredClone(before.state);
    delete edited.npc[id].phoneContact;
    const preview = validateVariableEdit(before.state, edited);
    expect(preview.npc[id].phoneContact).toBeUndefined();
    expect(preview.contactNpcIds).not.toContain(id);
  }
  expect(await repo.exportRaw(saveId)).toEqual(raw);
  const edit = structuredClone(before.state);
  delete edit.npc.core.phoneContact;
  expect((await repo.savePlayerVariables(before, edit)).state.npc.core.phoneContact).toBeUndefined();
});

it('移除联系方式和私聊记录，保留 NPC、组织、任务、事件以及重新建立联系的能力', async () => {
  const before = await repo.loadGame(saveId);
  const next = await repo.removeListEntry(before, contact);
  expect(hasPhoneContact(next.state, contact.id)).toBe(false);
  const expected = structuredClone(before.state);
  delete expected.npc.colleague.phoneContact;
  delete expected.phone.threads.colleague;
  expected.phone.scheduled = [];
  expected.contactNpcIds = expected.contactNpcIds.filter(id => id !== contact.id);
  expect(next.state).toEqual({ ...expected, updatedAt: next.state.updatedAt, npcManagementRevision: 1 });
  const other = await SaveRepository.open('list-removal', factory);
  try { expect(await other.loadGame(saveId)).toEqual(next); } finally { other.close(); }
  const later = commitCommands(next.state, 'later', next.state.revision, [{
    type: 'UpdateNpc', commandId: 'meet-again', expectedRevision: next.state.revision,
    npcId: contact.id, changes: { healthText: '健康' }, evidence: '再次见面',
  }]);
  expect(hasPhoneContact(later, contact.id)).toBe(false);
  const message = { messageId: 'fresh-message', sender: 'npc', medium: 'text', text: '新的约定' } as const;
  expect(() => recordPhone(later, contact.id, message, 'later', false)).toThrow('须先获得号码');
  expect(() => schedulePhone(later, { messageId: 'new-letter', npcId: contact.id,
    dueAt: later.worldClock, text: '旧关系不能恢复' }, 'later')).toThrow('须先获得号码');
  const registration = { type: 'RegisterContact', commandId: 'register-number', npcId: contact.id,
    reason: '重新登记联系号码', evidence: '重新交换了号码' } as const;
  expect(() => commitCommands(later, 'old-number', later.revision, [registration])).toThrow('须先获得号码');
  const recalled = commitCommands(later, 'number', later.revision, [{
    type: 'UpdateNpc', commandId: 'know-number', expectedRevision: later.revision,
    npcId: contact.id, changes: { phoneContact: { status: 'known' } }, evidence: '重新交换了号码',
  }, registration]);
  expect(hasPhoneContact(recalled, contact.id)).toBe(true);
  expect(recalled.contactNpcIds).toContain(contact.id);
  expect(recalled.phone.threads.colleague).toBeUndefined();
  recordPhone(recalled, contact.id, message, 'number', false);
  expect(recalled.phone.threads.colleague.messages.map(row => row.id)).toEqual(['fresh-message']);
});

it('后续阶段上下文读取当前归属与通讯录，同时保留旧剧情和人物记忆', async () => {
  const before = await repo.loadGame(saveId);
  const next = await repo.removeListEntry(await repo.removeListEntry(before, item), contact);
  for (const stage of ['story', 'entities', 'variables', 'world'] as const) {
    const context = sharedContext(next.state, 10, '上衣', true, { stage, playerInput: '上衣' });
    expect(context.SAVE_STATE.items).not.toHaveProperty('spare');
    expect(context.SAVE_STATE.items.shirt.ownerRef?.id).toBe('hero');
    expect(context.SAVE_STATE.contactNpcIds).not.toContain(contact.id);
    expect(context.SAVE_STATE.npc.colleague).toMatchObject({ memories: before.state.npc.colleague.memories });
    expect(context.SAVE_STATE.npc.colleague).not.toHaveProperty('phoneContact');
    expect(context.MEMORY_CONTEXT.recentTurns[0].variableGuide).toEqual(before.state.journal[0].story.variableGuide);
  }
  for (const stage of ['story', 'entities', 'world'] as const) {
    const context = JSON.stringify(phoneContext(next.state, stage, '与许舟交谈'));
    expect(context).not.toContain('old-message');
    expect(context).not.toContain('waiting-letter');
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

it.each(['private', 'group'] as const)('待结算 %s 聊天阻止删除，保留整个待结算事务', async kind => {
  const before = await repo.loadGame(saveId);
  const id = crypto.randomUUID();
  const base = { id, at: before.state.worldClock, baseTurnId: 'evening' };
  const row = kind === 'private'
    ? { ...base, reply: { npcId: contact.id, status: 'unread' as const }, text: '本轮待结算' }
    : { ...base, kind: 'group' as const, groupId: id,
      action: { type: 'create' as const, name: '工作群', category: '工作' as const, invitees: [contact.id, 'partner'] },
      audience: [contact.id, 'partner'],
      outcomes: [{ npcId: contact.id, status: 'joined' as const }, { npcId: 'partner', status: 'joined' as const }] };
  const draft = await repo.appendPhoneExchange(before.state, before.draft, before.instance ?? null, row, new AbortController().signal);
  const raw = await repo.exportRaw(saveId);
  expect(() => removeListEntry(before.state, contact, draft)).toThrow('待结算聊天');
  await expect(repo.removeListEntry({ ...before, draft }, contact)).rejects.toMatchObject({ code: 'PHONE_PENDING' });
  expect(await repo.exportRaw(saveId)).toEqual(raw);
  const removed = await repo.removeListEntry({ ...before, draft }, item);
  expect(removed.draft?.phonePending).toEqual([row]);
});

it('旧私聊、迟到回执和新群邀请均被拒绝，且发送前就拒绝', async () => {
  const before = await repo.loadGame(saveId);
  const next = await repo.removeListEntry(before, contact);
  const ephemeral = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  const config = defaultAiConfig(), settings = defaultSettings(), vault = new CredentialVault(ephemeral, ephemeral);
  const client = new AiClient();
  const generate = vi.spyOn(client, 'generate');
  const input = { ...next, instance: next.instance ?? null, config, settings, vault, npcId: contact.id, text: '旧会话' };
  await expect(sendPrivateChat(repo, new StageGuard(), input, client)).rejects.toMatchObject({ code: 'PHONE_TARGET' });
  await expect(sendPrivateChat(repo, new StageGuard(), { ...input, ...before, instance: before.instance ?? null }, client))
    .rejects.toMatchObject({ code: 'DRAFT_CONFLICT' });
  await expect(sendGroupChat(repo, new StageGuard(), { ...input, groupId: crypto.randomUUID(),
    action: { type: 'create', category: '工作', name: '新群', invitees: [contact.id, 'partner'] } }, client))
    .rejects.toMatchObject({ code: 'PHONE_TARGET' });
  const row = { id: crypto.randomUUID(), at: next.state.worldClock, baseTurnId: 'evening', text: '迟到的私聊',
    reply: { npcId: contact.id, status: 'unread' as const } };
  await expect(repo.appendPhoneExchange(next.state, next.draft, next.instance ?? null, row, new AbortController().signal))
    .rejects.toMatchObject({ code: 'PHONE_TARGET' });
  expect(() => restoreChat(next.state, [row], 'keep')).toThrow('没有相关联系人的有效号码');
  expect(restoreChat(next.state, [row], 'discard')).toEqual([]);
  expect(generate).not.toHaveBeenCalled();
  expect(await repo.loadGame(saveId)).toEqual(next);
});

it('旧号码缺失的存档保留历史私聊，旧排期可正常投递', async () => {
  const before = await repo.loadGame(saveId);
  const old = structuredClone(before.state);
  delete old.npc.colleague.phoneContact;
  const restored = migrateSave(old);
  expect(restored.phone).toEqual(before.state.phone);
  expect(phoneContext(restored, 'story', '许舟').PHONE_STORY?.threads[0].recent[0].text).toBe('历史消息：上衣已送到');
  restored.worldClock = restored.phone.scheduled[0].dueAt;
  deliverPhone(restored, 'next');
  expect(restored.phone.scheduled).toEqual([]);
  expect(restored.phone.threads.colleague.messages.map(message => message.id)).toEqual(['old-message', 'waiting-letter']);
});

it('连续删除后依次撤回至删除后、删除前，完整恢复目标快照及重新生成的上下文', async () => {
  const original = listRemovalGame(true);
  original.saveId = 'save-a';
  const start = { state: original, draft: createTurnDraft('save-a', original.revision, 'initial-awaiting', 'regular', '') };
  await repo.importBackup(start, (await repo.compareBackup(start)).confirmation);
  const before = await commitListRemovalTurn(repo);
  const snapshots = (await repo.exportRaw('save-a')).records.turnUndo;
  let removed = await repo.loadGame('save-a');
  for (const target of [item, contact, { kind: 'item', id: 'stock-0' }, { kind: 'contact', id: 'peer-0' }] as const)
    removed = await repo.removeListEntry(removed, target);
  expect((await repo.exportRaw('save-a')).records.turnUndo).toEqual(snapshots);
  await commitListRemovalTurn(repo);
  await commitListRemovalTurn(repo);
  async function undo() {
    const current = await repo.loadGame('save-a');
    return repo.undoTurn({ saveId: 'save-a', expectedRevision: current.state.revision,
      expectedDraft: current.draft, operationId: crypto.randomUUID() });
  }
  for (let i = 0; i < 2; i++) {
    const restored = await undo();
    expect(restored.state.items).toEqual(removed.state.items);
    expect(restored.state.phone).toEqual(removed.state.phone);
    expect(restored.state.contactNpcIds).toEqual(removed.state.contactNpcIds);
    expect(restored.state.npc).toEqual(removed.state.npc);
  }
  const restored = await undo();
  expect(restored.state.items).toEqual(original.items);
  expect(restored.state.phone).toEqual(original.phone);
  expect(restored.state.contactNpcIds).toEqual(original.contactNpcIds);
  expect(restored.state.npc).toEqual(original.npc);
  expect(restored.state.journal).toEqual(original.journal);
  expect(await repo.load('save-a')).toEqual(restored.state);
  const context = sharedContext(restored.state, 10, '与许舟商量备用上衣', true);
  expect(context.SAVE_STATE.items.spare).toEqual(original.items.spare);
  expect(context.SAVE_STATE.npc.colleague).toMatchObject({ phoneContact: original.npc.colleague.phoneContact });
  expect(phoneContext(restored.state, 'story', '许舟').PHONE_STORY?.threads).toHaveLength(1);
  await expect(repo.removeListEntry(removed, item)).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
  const regenerated = await commitListRemovalTurn(repo);
  expect(regenerated.state.items).toEqual(before.state.items);
  expect(regenerated.state.phone).toEqual(before.state.phone);
});
