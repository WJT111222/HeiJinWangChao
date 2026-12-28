import { IDBDatabase as FakeDatabase, IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createTurnDraft, rerollStory, TurnDraftSchema } from '../domain/drafts';
import * as images from '../services/images/library';
import { request, transaction } from '../services/storage/idb';
import { SaveRepository } from '../services/storage/saveRepository';
import * as theaters from '../services/storage/theaters';
import { issue194 } from './fixtures/issue194';
import { completeDraft, saveFixtureStory, submission } from './fixtures/turn';
import { worldDraft, worldState } from './fixtures/world';

const name = 'save-draft-atomicity', saveId = 'save-a';
const draftStores = ['saves', 'drafts', 'saveControls', 'oracleNotes', 'workflowInspection'];
const deleteStores = ['drafts', 'saveControls', 'workflowInspection'];
let repo: SaveRepository, db: IDBDatabase;

beforeEach(async () => {
  const factory = new IDBFactory();
  vi.stubGlobal('indexedDB', factory);
  repo = await SaveRepository.open(name, factory);
  db = await request(factory.open(name));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  db.close();
  repo.close();
});

function snapshot() {
  const names = Array.from(db.objectStoreNames);
  return transaction(db, names, 'readonly', tx => Promise.all(names.map(async name => {
    const store = tx.objectStore(name);
    const [keys, values] = await Promise.all([request(store.getAllKeys()), request(store.getAll())]);
    return { name, keys, values };
  })));
}

// 首次在末笔真实请求成功时中止。原样再执行一次，核对正常路径确实到此为止。
async function abortLast<T>(run: () => Promise<T>, stores: string[], writes: string[], publishesStory = false) {
  const before = await snapshot();
  const last = writes.at(-1) ?? 'drafts.get';
  const transactions = vi.spyOn(FakeDatabase.prototype, 'transaction');
  const imagesChanged = vi.spyOn(images, 'notifyImages');
  const theatersChanged = vi.spyOn(theaters, 'notifyTheaterChange');
  const successes: string[] = [], events: string[] = [];
  let inject = true;
  for (const method of ['get', 'put', 'delete'] as const) {
    const original = IDBObjectStore.prototype[method] as (this: IDBObjectStore, ...args: unknown[]) => IDBRequest;
    vi.spyOn(IDBObjectStore.prototype, method).mockImplementation(function (this: IDBObjectStore, ...args: unknown[]) {
      const pending = original.apply(this, args);
      const tx = this.transaction;
      if (tx.db.name !== name) return pending;
      const id = this.name + '.' + method;
      pending.addEventListener('success', () => {
        successes.push(id);
        if (id !== last) return;
        events.push('success');
        tx.addEventListener('abort', () => events.push('abort'));
        tx.addEventListener('complete', () => events.push('complete'));
        if (inject) tx.abort();
      });
      return pending;
    });
  }

  await expect(run().catch(error => {
    events.push('rejected');
    throw error;
  })).rejects.toMatchObject({ code: 'TRANSACTION_ABORTED', message: '事务已回滚' });
  expect(events).toEqual(['success', 'abort', 'rejected']);
  expect(successes.filter(id => !id.endsWith('.get'))).toEqual(writes);
  expect(successes.at(-1)).toBe(last);
  expect(transactions.mock.calls).toEqual([
    ...(publishesStory ? [[['turnWorldviews'], 'readonly']] : []),
    [stores, writes.length ? 'readwrite' : 'readonly'],
  ]);
  expect(imagesChanged).not.toHaveBeenCalled();
  expect(theatersChanged).not.toHaveBeenCalled();
  expect(await snapshot()).toStrictEqual(before);

  inject = false;
  const aborted = successes.splice(0);
  const result = await run();
  expect(successes).toEqual(aborted);
  expect(events).toEqual(['success', 'abort', 'rejected', 'success', 'complete']);
  vi.restoreAllMocks();
  return result;
}

const opening = () => createTurnDraft(saveId, 0, 'turn-a', 'opening', '');
const story = worldDraft(true, 'opening').story!;

it('loadDraft 末笔读取成功后中止，不提前交付草稿', async () => {
  await repo.create(worldState());
  const draft = await repo.saveDraft(opening(), null);
  expect(await abortLast(() => repo.loadDraft(saveId), ['drafts'], [])).toStrictEqual(draft);
});

it('bindTurnAction 末笔中止，绑定与控制行一起回滚', async () => {
  await repo.create(worldState());
  await repo.commitTurn(submission(await completeDraft(repo), ''));
  const draft = (await repo.loadDraft(saveId))!;
  const bound = await abortLast(() => repo.bindTurnAction(draft, '继续生活', true, true),
    ['saves', 'drafts', 'saveControls', 'workflowInspection'], ['saveControls.put', 'drafts.put']);
  expect(bound.userInput).toBe('继续生活');
});

it('saveDraft 初次写入成功后中止，不遗留草稿', async () => {
  await repo.create(worldState());
  await abortLast(() => repo.saveDraft(opening(), null), draftStores, ['drafts.put']);
});

it.each([false, true])('saveDraft 末笔中止，正文来源与一次性纸条一起回滚（消费纸条 %s）', async once => {
  await repo.create(worldState());
  const base = await repo.saveDraft(opening(), null);
  const lease = await repo.prepareWorldview(base, false);
  const note = once ? (await repo.writeOracleNote(saveId, await repo.readOracleNote(saveId), '安排会面', true)).note : null;
  const next = rerollStory(base, story);
  const saved = await abortLast(() => repo.saveDraft(next, 0, undefined, base, lease, note?.id), draftStores,
    [...(once ? ['oracleNotes.put'] : []), 'saveControls.put', 'drafts.put'], true);
  expect((await repo.prepareWorldview(saved, true)).generation).toBe(lease.generation);
  expect((await repo.readOracleNote(saveId)).note).toBeNull();
});

it('saveRecoveredStory 末笔中止，保留失败草稿及原始控制行', async () => {
  const a = issue194();
  a.draft.stageStatus.world = 'failed';
  a.draft.failures.push({ stage: 'world', attempt: 1, storyRevision: a.draft.storyRevision, errorCode: 'invalid_output', retryable: false });
  const selection = { eventId: a.source.id, entryId: a.source.protagonistEntry.id, notificationOnly: true as const, finishReading: true as const };
  const text = '主角听完三家分店的工作汇报，只收悉结果。';
  const recovered = { ...a.draft.story!, narrative: text, variableGuide: [{ group: 'event' as const, observedFact: text, textEvidence: text,
    eventInteraction: { eventId: selection.eventId, entryId: selection.entryId, action: 'acknowledged' as const } }] };
  await repo.importBackup(a, (await repo.compareBackup(a)).confirmation);
  const draft = (await repo.loadDraft(a.state.saveId))!;
  const lease = await repo.prepareWorldview(draft, false);
  const saved = await abortLast(() => repo.saveRecoveredStory(draft, recovered, selection, undefined, lease),
    draftStores, ['saveControls.put', 'drafts.put'], true);
  expect(saved.story?.narrative).toBe(text);
});

async function withInspection() {
  await repo.create(worldState());
  const base = await repo.saveDraft(opening(), null);
  const selected = await saveFixtureStory(repo, rerollStory(base, story), 0);
  const next = TurnDraftSchema.parse({
    ...selected, draftRevision: selected.draftRevision + 1, stageStatus: { ...selected.stageStatus, entities: 'ready' },
    entities: { storyRevision: selected.storyRevision, requestRevision: 0, candidateRevision: 1, validation: 'structural',
      contactedNpcIds: [], result: { commands: [], unresolved: [], rejectedSuggestions: [], settlement: { accepted: 0, skipped: [
        { commandIndex: 0, groupIndex: 0, group: 'entities', reason: 'permission', category: 'person',
          detail: { action: 'edit', rule: 'actor_permission', partial: false } },
      ] } } },
  });
  return () => repo.saveDraft(next, selected.draftRevision, undefined, selected);
}

it('saveDraft 末笔诊断写入成功后中止，保留原草稿且不触发诊断降级重做', async () => {
  await abortLast(await withInspection(), draftStores, ['drafts.put', 'workflowInspection.put']);
  expect((await repo.loadWorkflowInspection(saveId)).draft).toBeDefined();
});

it('deleteDraft 物理删除后末笔诊断清理成功再中止，草稿、控制行和诊断一起回滚', async () => {
  const save = await withInspection();
  const draft = await save();
  expect((await repo.loadWorkflowInspection(saveId)).draft).toBeDefined();
  await abortLast(() => repo.deleteDraft(saveId, draft.draftRevision), deleteStores,
    ['saveControls.put', 'drafts.delete', 'workflowInspection.delete']);
  expect(await repo.loadDraft(saveId)).toBeUndefined();
  expect((await repo.loadWorkflowInspection(saveId)).draft).toBeUndefined();
});

it('deleteDraft 有待处理私聊时重置写入成功后中止，不丢失原回合及待处理项', async () => {
  const state = worldState();
  state.npc['npc-a'].phoneContact = { status: 'known' };
  await repo.create(state);
  await repo.commitTurn(submission(await completeDraft(repo), ''));
  const live = await repo.loadGame(saveId);
  const draft = await repo.appendPhoneExchange(live.state, live.draft, live.instance ?? null, {
    id: crypto.randomUUID(), at: live.state.worldClock, baseTurnId: live.state.journal.at(-1)!.turnId,
    text: '明天见。', reply: { npcId: 'npc-a', status: 'replied', text: '好的。' },
  }, new AbortController().signal);
  await abortLast(() => repo.deleteDraft(saveId, draft.draftRevision), deleteStores, ['saveControls.put', 'drafts.put']);
  const reset = await repo.loadDraft(saveId);
  expect(reset?.turnId).not.toBe(draft.turnId);
  expect(reset?.phonePending).toStrictEqual(draft.phonePending);
});
