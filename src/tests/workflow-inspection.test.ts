import { createTurnDraft } from '../domain/drafts';
import { purchase } from './fixtures/game';
import { IDBDatabase as FakeDatabase, IDBFactory, IDBObjectStore, IDBTransaction as FakeTransaction } from 'fake-indexeddb';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SkippedUpdates } from '../ui/game/RejectedUpdates';
import { inspectDraft, inspectSettlement } from '../domain/updateInspection';
import { UpdateSettlementSchema } from '../domain/updateSettlement';
import { parseBackup, serializeBackup } from '../services/storage/backup';
import { request, transaction } from '../services/storage/idb';
import { SaveRepository, saveDatabaseVersion } from '../services/storage/saveRepository';
import { workflowInspectionStore } from '../services/storage/updateInspection';
import { textUpdateDetails, worldUpdateDetails } from '../services/validation/updateDetails';
import { variableStatements } from '../parsers/variableText/isolation';
import { storageHistory, installHistoricalDatabase } from './fixtures/storageHistory';
import { completeDraft, submission } from './fixtures/turn';
import { worldResult, worldState } from './fixtures/world';
import { plainUpdate } from '../domain/updateInspection';

const report = {
  accepted: 0, skipped: [{ commandIndex: 0, groupIndex: 0, group: 'worldCommands' as const, reason: 'permission' as const, category: 'person' as const,
    detail: { action: 'edit' as const, target: { kind: 'npc' as const, id: 'npc-a', name: '同事', internal:true as const },
      command:'UpdateNpc', fields:['lastInteractionAt'], rule:'actor_permission', partial: false } }],
};
const capture = async (repo: SaveRepository) => {
  const draft = await completeDraft(repo, { world: { ...worldResult(), settlement: report } });
  const inspection = await repo.loadWorkflowInspection(draft.saveId);
  expect(draft.world?.result.settlement?.skipped[0]).not.toHaveProperty('detail');
  expect(inspectDraft(draft, inspection.draft).world?.result.settlement?.skipped[0].detail).toMatchObject(report.skipped[0].detail);
  return draft;
};

it('a canonical receipt does not claim the entire command failed when details are missing', () => {
  const basic = plainUpdate(report.skipped[0]);
  const render = (updates: Parameters<typeof SkippedUpdates>[0]['skipped']) =>
    renderToStaticMarkup(createElement(SkippedUpdates, { skipped: updates, settled: true }));
  expect(render([basic])).toContain('此命令存在未应用的更新，具体影响范围未保留');
  expect(render([basic])).not.toContain('本条更新未应用');
  expect(render([{ ...basic, detail: { rule: 'actor_permission' } }])).not.toContain('本条更新未应用');
  expect(render([{ ...basic, detail: { partial: false } }])).toContain('本条更新未应用');
  expect(render([{ ...basic, detail: { partial: true } }])).toContain('所列资料未应用，其余通过的部分已按规则结算');
});

type FaultTiming = 'sync' | 'async' | 'abort';
function failInspection(method: 'get' | 'put' | 'delete', timing: FaultTiming | AbortController, store = workflowInspectionStore) {
  const original = IDBObjectStore.prototype[method] as (this: IDBObjectStore, ...args: unknown[]) => IDBRequest;
  let calls = 0;
  const fault = vi.spyOn(IDBObjectStore.prototype, method).mockImplementation(function (this: IDBObjectStore, ...args: unknown[]) {
    if (this.name !== store) return original.apply(this, args);
    calls++;
    const error = new DOMException('Synthetic auxiliary failure', 'UnknownError');
    if (timing === 'sync') throw error;
    if (timing === 'abort' || timing instanceof AbortController) {
      const pending = original.apply(this, args);
      if (timing === 'abort') this.transaction.abort();
      else timing.abort();
      return pending;
    }
    // Inject a real failed request into fake-indexeddb's transaction queue.
    const tx = this.transaction as IDBTransaction & { _execRequestAsync(input: { source: IDBObjectStore; operation: () => never }): IDBRequest };
    return tx._execRequestAsync({ source: this, operation: () => { throw error; } });
  });
  return { calls: () => calls, restore: () => fault.mockRestore() };
}

it.each(['sync', 'async', 'abort'] as const)('原始导出遇到 %s 诊断读取错误，仅在诊断中断且已回滚时重读', async mode => {
  const repo = await SaveRepository.open('inspection-raw', new IDBFactory());
  try {
    await repo.create(worldState());
    const { saveId } = await capture(repo);
    const before = await repo.exportRaw(saveId);
    expect(before.records.workflowInspection).toHaveLength(1);
    const expected = structuredClone(before);
    delete expected.records.workflowInspection;
    const fault = failInspection('get', mode);
    const transactions = vi.spyOn(FakeDatabase.prototype, 'transaction');
    const stores = vi.spyOn(FakeTransaction.prototype, 'objectStore');
    try {
      expect(await repo.exportRaw(saveId)).toStrictEqual(expected);
      expect(fault.calls()).toBe(1);
      const timeline = ['saves', 'drafts', 'turnReceipts', 'turnUndo', 'saveControls'];
      expect(transactions.mock.calls).toEqual([
        [[...timeline, 'workflowInspection'], 'readonly'],
        ...(mode === 'abort' ? [[timeline, 'readonly']] : []),
      ]);
      const reads = stores.mock.calls.flat();
      expect(reads.slice(0, 4)).toEqual(['saves', 'drafts', 'turnReceipts', 'workflowInspection']);
      expect(reads.slice(-2)).toEqual(['turnUndo', 'saveControls']);
    } finally {
      stores.mockRestore();
      transactions.mockRestore();
      fault.restore();
    }
    expect(await repo.exportRaw(saveId)).toStrictEqual(before);
  } finally { repo.close(); }
});

it.each(['sync', 'async', 'abort'] as const)('recovers from a %s diagnostic read during commit and inspection', async mode => {
  const repo = await SaveRepository.open(`inspection-get-${mode}`, new IDBFactory());
  try {
    await repo.create(worldState());
    const draft = await capture(repo);
    const fault = failInspection('get', mode);
    try {
      expect(await repo.loadWorkflowInspection(draft.saveId)).toEqual({ turns: [] });
      const committed = await repo.commitTurn(submission(draft));
      expect(committed.state.turnNumber).toBe(1);
      expect(committed.state.journal[0].settlement?.world?.skipped).toEqual(report.skipped.map(plainUpdate));
      expect((await repo.commitTurn(submission(draft))).replayed).toBe(true);
      expect(fault.calls()).toBeGreaterThanOrEqual(2);
    } finally { fault.restore(); }
    expect((await repo.exportRaw(draft.saveId)).records.turnReceipts).toHaveLength(1);
    expect(await repo.loadWorkflowInspection(draft.saveId)).toEqual({ turns: [] });
  } finally { repo.close(); }
});

it.each(['sync', 'async', 'abort'] as const)('recovers from a %s diagnostic delete without attaching stale records', async mode => {
  const repo = await SaveRepository.open(`inspection-delete-${mode}`, new IDBFactory());
  const state = worldState(), id = state.saveId;
  const plain = { ...worldResult(), settlement: { ...report, skipped: report.skipped.map(plainUpdate) } };
  try {
    await repo.create(state);
    const before = await capture(repo);
    const fault = failInspection('delete', mode);
    try {
      await repo.deleteDraft(id, before.draftRevision);
      expect(await repo.loadDraft(id)).toBeUndefined();
      expect(await repo.loadWorkflowInspection(id)).toEqual({ turns: [] });
      expect((await repo.exportRaw(id)).records.workflowInspection).toHaveLength(1);

      const replaced = await completeDraft(repo, { world: plain });
      expect(replaced.turnId).toBe(before.turnId);
      expect(replaced.draftRevision).toBe(before.draftRevision);
      expect(await repo.loadWorkflowInspection(id)).toEqual({ turns: [] });
      const committed = await repo.commitTurn(submission(replaced, ''));
      expect(committed.state.journal[0].settlement?.world?.skipped).toEqual(plain.settlement.skipped);
      const second = await repo.commitTurn(submission(await capture(repo), ''));
      const undone = await repo.undoTurn({ saveId:id, expectedRevision:second.state.revision, expectedDraft:second.draft, operationId:'undo-optional' });
      expect(undone.state.journal).toEqual(committed.state.journal);
      expect((await repo.exportRaw(id)).records.turnReceipts).toEqual([]);
      expect(await repo.loadWorkflowInspection(id)).toEqual({ turns: [] });
      await repo.delete(id, undone.state.revision);
      expect(await repo.list()).toEqual([]);
      expect(fault.calls()).toBeGreaterThan(1);
    } finally { fault.restore(); }
    await repo.create(state);
    const sameKey = await completeDraft(repo, { world: plain });
    await repo.commitTurn(submission(sameKey, ''));
    expect(await repo.loadWorkflowInspection(id)).toEqual({ turns: [] });
  } finally { repo.close(); }
});

it('V14 canonical state and drafts, portable diagnostics, receipt replay, undo and deletion share the repository timeline', async () => {
  const id = 'save-a', factory = new IDBFactory();
  const first = await SaveRepository.open('inspection-first', factory);
  const other = await SaveRepository.open('inspection-first', factory);
  const restored = await SaveRepository.open('inspection-import', factory);
  try {
    await first.create(worldState());
    const initial = await capture(first);
    const draftBackup = (await first.exportBackup([id]))[0];
    const importedPreview = (await parseBackup(await serializeBackup([draftBackup], 'synthetic'))).entries[0];
    expect(importedPreview.ok).toBe(true);
    if (!importedPreview.ok) throw Error('Backup fixture');
    expect(importedPreview.inspection?.draft).toBeDefined();
    expect(importedPreview.draft).toEqual(initial);
    const firstTurn = await first.commitTurn(submission(initial, ''));
    expect(firstTurn.state.schemaVersion).toBe(17);
    expect((await other.commitTurn(submission(initial, ''))).replayed).toBe(true);
    const journal = firstTurn.state.journal[0];
    const canonical = UpdateSettlementSchema.extend({
      skipped: z.array(UpdateSettlementSchema.shape.skipped.element.omit({detail:true})),
    });
    expect(canonical.safeParse(journal.settlement?.world).success).toBe(true);
    expect(journal.settlement).not.toHaveProperty('checked');
    const historical = await other.loadWorkflowInspection(id);
    expect(historical.draft).toBeUndefined();
    expect(inspectSettlement(journal, historical)?.world?.skipped[0].detail).toMatchObject(report.skipped[0].detail);

    const made = (await first.exportBackup([id]))[0];
    const entry = (await parseBackup(await serializeBackup([made], 'synthetic'))).entries[0];
    if (!entry.ok) throw Error('Committed backup fixture');
    await restored.importBackup(entry, (await restored.compareBackup(entry)).confirmation);
    expect(await restored.load(id)).toEqual(firstTurn.state);
    expect(await restored.loadWorkflowInspection(id)).toEqual(historical);
    const earlierBackup = { state: entry.state, draft:entry.draft };
    const beforeRevision = (await restored.list())[0];
    await restored.importBackup(earlierBackup, (await restored.compareBackup(earlierBackup)).confirmation, {overwrite:true});
    expect(await restored.loadWorkflowInspection(id)).toEqual({turns:[]});
    if (beforeRevision.status !== 'readable') throw Error('Readable backup');
    await expect(restored.delete(id, beforeRevision.revision, beforeRevision.instance)).rejects.toMatchObject({code:'REVISION_CONFLICT'});

    const nextDraft = await capture(other);
    const second = await other.commitTurn(submission(nextDraft, ''));
    expect((await first.loadWorkflowInspection(id)).turns).toHaveLength(2);
    const undone = await first.undoTurn({ saveId:id, expectedRevision:second.state.revision, expectedDraft:second.draft, operationId:'undo-diagnostics' });
    expect(await other.loadWorkflowInspection(id)).toEqual(historical);
    expect(undone.state.journal).toEqual(firstTurn.state.journal);
    await other.delete(id, undone.state.revision);
    expect(await first.loadWorkflowInspection(id)).toEqual({turns:[]});
  } finally { first.close(); other.close(); restored.close(); }
});

it('closes a V13 connection before diagnostics can be written and keeps original documents byte-for-byte', async () => {
  const historical = storageHistory.find(item => item.kind === 'saves' && item.version === 13)!;
  const factory = new IDBFactory();
  await installHistoricalDatabase(historical, factory);
  const older = await request(factory.open(historical.name, 13));
  let upgraded = false;
  older.onversionchange = () => { upgraded = true; older.close(); };
  const newer = await SaveRepository.open(historical.name, factory);
  try {
    expect(upgraded).toBe(true);
    await expect(request(factory.open(historical.name, 13))).rejects.toMatchObject({name:'VersionError'});
    const raw = await request(factory.open(historical.name, saveDatabaseVersion));
    const save = historical.stores.find(store => store.name === 'saves')!.rows[0];
    const before = await transaction(raw, ['saves'], 'readonly', tx => request(tx.objectStore('saves').get(save.key)));
    await transaction(raw, [workflowInspectionStore], 'readwrite', tx =>
      request(tx.objectStore(workflowInspectionStore).put({corrupt:true}, save.key)));
    expect((await newer.loadGame(String(save.key))).state.saveId).toBe(save.key);
    expect(await newer.loadWorkflowInspection(String(save.key))).toEqual({turns:[]});
    expect(await transaction(raw, ['saves'], 'readonly', tx => request(tx.objectStore('saves').get(save.key)))).toEqual(before);
    expect(before).toEqual(save.value);
    raw.close();
  } finally { newer.close(); }
});

it('redacts nested objects, array entries, credential variants and malformed paths before persistence', () => {
  const state = worldState();
  const markers = ['test-repeat-api', 'test-cookie-value', 'test-encoded-value', 'test-private-npc', 'test-request-context'];
  const value = { members: [{ privateProfile: { bodyDescription:markers[3] }, authorization:`Bearer ${markers[0]}`,
    COOKIE:markers[1], portfolio:{ value:{SAVE_STATE:markers[4]} }, contact:{token:encodeURIComponent(markers[2])} }] };
  const raw = { type:'UpdateNpc', npcId:'npc-a', changes:value, evidence:markers[4] };
  const world = worldUpdateDetails(state, raw, markers);
  expect(world.target?.internal).toBe(true);
  expect(world.source).toContain('members');
  expect(world.source).toContain('［资料已隐藏］');
  const model = variableStatements(`<命令>set npc[npc-a].appearance = ${JSON.stringify(value)}\nset npc[npc-a].appearance = {"value":oops}\n</命令>`);
  expect(model.ok).toBe(true);
  if (!model.ok) throw Error('Text fixture');
  const text = textUpdateDetails(state, model.value[0], model.value[0].ast!.path.nodes, markers);
  expect(text.source).toContain('members');
  expect(text.source).toContain('资料已隐藏');
  expect(textUpdateDetails(state, model.value[1], [], markers)).not.toHaveProperty('source');
  expect(worldUpdateDetails(state, raw, markers, ['changes','Authorization'])).not.toHaveProperty('source');
  for (const marker of markers) expect(JSON.stringify([world,text])).not.toContain(marker);
});


it.each(['sync', 'async', 'abort'] as const)('a %s inspection write does not block a candidate, commit, or receipt', async mode => {
  const repo = await SaveRepository.open(`inspection-put-${mode}`, new IDBFactory());
  try {
    const { saveId } = await repo.create(worldState());
    const failingCandidate = failInspection('put', mode);
    try {
      const draft = await completeDraft(repo, { world: { ...worldResult(), settlement: report } });
      expect(draft).toEqual(await repo.loadDraft(saveId));
      expect(await repo.loadWorkflowInspection(saveId)).toEqual({ turns: [] });
      expect((await repo.commitTurn(submission(draft))).state.turnNumber).toBe(1);
      expect(failingCandidate.calls()).toBeGreaterThan(0);
    } finally { failingCandidate.restore(); }
    const draft = await capture(repo);
    const failingCommit = failInspection('put', mode);
    try {
      const committed = await repo.commitTurn(submission(draft));
      expect(committed.state.turnNumber).toBe(2);
      expect(committed.state.journal.at(-1)?.settlement?.world?.skipped).toEqual(report.skipped.map(plainUpdate));
      expect(await repo.loadWorkflowInspection(saveId)).toEqual({ turns: [] });
      expect(await repo.load(saveId)).toEqual(committed.state);
      expect((await repo.commitTurn(submission(draft))).replayed).toBe(true);
      expect((await repo.exportRaw(saveId)).records.turnReceipts).toHaveLength(2);
      expect(failingCommit.calls()).toBe(1);
    } finally { failingCommit.restore(); }
  } finally { repo.close(); }
});

it('an exact old backup and an alternate history root never adopt diagnostics left behind after cleanup fails', async () => {
  const repo = await SaveRepository.open('inspection-new-root', new IDBFactory());
  try {
    const { saveId } = await repo.create(worldState());
    await repo.commitTurn(submission(await capture(repo), ''));
    const entry = (await repo.exportBackup([saveId]))[0];
    expect(entry.inspection?.turns).toHaveLength(1);
    const oldExport = (await parseBackup(await serializeBackup([{ ...entry, inspection: undefined }], 'old'))).entries[0];
    if (!oldExport.ok) throw Error('Old backup fixture');
    const stale = (await repo.exportRaw(saveId)).records.workflowInspection;
    const compare = await repo.compareBackup(oldExport);
    const cleanup = failInspection('delete', 'async');
    try { await repo.importBackup(oldExport, compare.confirmation, { overwrite: true }); }
    finally { cleanup.restore(); }
    expect((await repo.exportRaw(saveId)).records.workflowInspection).toEqual(stale);
    expect(await repo.loadWorkflowInspection(saveId)).toEqual({ turns: [] });
    expect((await repo.exportBackup([saveId]))[0].inspection).toBeUndefined();

    const restored = await repo.compareBackup(entry);
    await repo.importBackup(entry, restored.confirmation, { overwrite: true });
    const prior = await repo.loadGame(saveId);
    expect((await repo.loadWorkflowInspection(saveId)).turns).toHaveLength(1);
    const node = await repo.history.create(saveId, '保留这一回合');
    const next = await repo.history.preview(saveId, { kind: 'manual', id: node.id });
    const write = failInspection('put', 'abort');
    try {
      const result = await repo.history.restore(next.confirmation, '换一个行动', true, true);
      expect(result.state.journal).toEqual(prior.state.journal);
      expect(result.instance).not.toBe(prior.instance);
      expect(write.calls()).toBe(1);
    } finally { write.restore(); }
    expect((await repo.exportRaw(saveId)).records.workflowInspection).toHaveLength(1);
    expect(await repo.loadWorkflowInspection(saveId)).toEqual({ turns: [] });
  } finally { repo.close(); }
});

it('history restoration carries details only for the same historical turn, even when both forks reuse turn IDs', async () => {
  const repo = await SaveRepository.open('inspection-shared-history', new IDBFactory());
  try {
    const { saveId } = await repo.create(worldState());
    await repo.commitTurn(submission(await capture(repo), ''));
    const original = (await repo.exportBackup([saveId]))[0];
    const manual = await repo.history.create(saveId, '历史原件');
    const state = structuredClone(original.state);
    state.journal[0].story.narrative += '\n另一条时间线的正文。';
    const branch = { ...original, state };
    await repo.importBackup(branch, (await repo.compareBackup(branch)).confirmation, { overwrite: true });
    expect((await repo.loadWorkflowInspection(saveId)).turns).toHaveLength(1);
    const preview = await repo.history.preview(saveId, { kind: 'manual', id: manual.id });
    await repo.history.restore(preview.confirmation, '回到原件', true, true);
    expect((await repo.load(saveId)).journal).toEqual(original.state.journal);
    expect(await repo.loadWorkflowInspection(saveId)).toEqual({ turns: [] });
  } finally { repo.close(); }
});

it('a formal write failure still rolls back the draft, main record, control and receipt after a diagnostic failure', async () => {
  const repo = await SaveRepository.open('inspection-formal-rollback', new IDBFactory());
  try {
    const { saveId } = await repo.create(worldState());
    const draft = await capture(repo);
    const before = await repo.exportRaw(saveId);
    const auxiliary = failInspection('put', 'async');
    const add = IDBObjectStore.prototype.add;
    const formal = vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (this: IDBObjectStore, ...args) {
      if (this.name === 'turnReceipts') throw new Error('formal receipt write failed');
      return add.apply(this, args);
    });
    try {
      await expect(repo.commitTurn(submission(draft))).rejects.toThrow('formal receipt write failed');
      expect(auxiliary.calls()).toBe(1);
    } finally { formal.mockRestore(); auxiliary.restore(); }
    expect(await repo.exportRaw(saveId)).toEqual(before);
    expect(await repo.loadDraft(saveId)).toEqual(draft);
  } finally { repo.close(); }
});

it('兼容保存仅在首次推进时清除草稿诊断，保留草稿、回执并更新控制行', async () => {
  const repo = await SaveRepository.open('legacy-inspection', new IDBFactory());
  try {
    const { saveId } = await repo.create(worldState());
    const { state } = await repo.commitTurn(submission(await capture(repo), ''));
    await capture(repo);
    const before = (await repo.exportRaw(saveId)).records;
    expect(before.turnReceipts).toHaveLength(1);
    expect(before.drafts).toHaveLength(1);
    const { turns } = await repo.loadWorkflowInspection(saveId);
    expect(turns).toHaveLength(1);
    const oldControl = before.saveControls![0].value as { epoch: string };
    const write = () => repo.save(saveId, state.revision, 'standalone', [purchase()]);
    const next = await write();
    expect(next.revision).toBe(state.revision + 1);
    const after = (await repo.exportRaw(saveId)).records;
    expect(after.drafts).toStrictEqual(before.drafts);
    expect(after.turnReceipts).toStrictEqual(before.turnReceipts);
    expect(after.turnUndo).toEqual([]);
    const control = after.saveControls![0].value;
    expect(control).toMatchObject({ records: [], notice: 'legacy_write', input: '', epoch: expect.any(String) });
    expect(control).not.toMatchObject({ epoch: oldControl.epoch });
    expect(control).not.toHaveProperty('storyOrigin');
    expect(control).not.toHaveProperty('lastUndo');
    expect(after.workflowInspection?.[0].value).toMatchObject({ inspection: { turns } });
    expect(after.workflowInspection?.[0].value).not.toHaveProperty('inspection.draft');
    expect((await repo.loadWorkflowInspection(saveId)).draft).toBeUndefined();
    expect(await write()).toEqual(next);
    expect((await repo.exportRaw(saveId)).records).toStrictEqual(after);
  } finally { repo.close(); }
});

it.each(['sync', 'async', 'abort', 'cancel', 'primary'] as const)(
  '草稿事务 %s：仅诊断中断并回滚时去掉诊断库再写一次', async mode => {
    const repo = await SaveRepository.open('inspection-save-' + mode, new IDBFactory());
    try {
      const { saveId } = await repo.create(worldState());
      const draft = createTurnDraft(saveId, 0, 'test-turn', 'opening', '');
      const controller = new AbortController();
      const fault = mode === 'primary' ? failInspection('put', 'async', 'drafts')
        : failInspection('get', mode === 'cancel' ? controller : mode);
      const transactions = vi.spyOn(FakeDatabase.prototype, 'transaction');
      try {
        const result = repo.saveDraft(draft, null, controller.signal);
        if (mode === 'cancel') await expect(result).rejects.toMatchObject({ name: 'InvalidStateError', code: 11 });
        else if (mode === 'primary') await expect(result).rejects.toMatchObject({ name: 'UnknownError', message: 'Synthetic auxiliary failure' });
        else expect(await result).toStrictEqual(draft);
        expect(fault.calls()).toBe(1);
        const required = ['saves', 'drafts', 'saveControls', 'oracleNotes'];
        expect(transactions.mock.calls).toEqual([
          [[...required, workflowInspectionStore], 'readwrite'],
          ...(mode === 'abort' ? [[required, 'readwrite']] : []),
        ]);
      } finally {
        transactions.mockRestore();
        fault.restore();
      }
      if (mode === 'cancel' || mode === 'primary') {
        expect(await repo.loadDraft(saveId)).toBeUndefined();
        await repo.saveDraft(draft, null);
      }
      expect(await repo.loadDraft(saveId)).toStrictEqual(draft);
    } finally { repo.close(); }
  },
);

it.each([
  ['get', 'async'], ['put', 'async'], ['get', 'abort'], ['put', 'abort'], ['put', 'cancel'],
] as const)('撤回诊断 %s / %s 只在可选请求被中断且未取消时重做业务事务', async (method, mode) => {
  const repo = await SaveRepository.open('undo-inspection', new IDBFactory());
  try {
    const { saveId } = await repo.create(worldState());
    const first = await repo.commitTurn(submission(await capture(repo), ''));
    const retained = await repo.loadWorkflowInspection(saveId);
    expect(retained.turns).toHaveLength(1);
    const second = await repo.commitTurn(submission(await capture(repo), ''));
    const before = await repo.exportRaw(saveId);
    const controller = new AbortController();
    const fault = failInspection(method, mode === 'cancel' ? controller : mode);
    const transactions = vi.spyOn(FakeDatabase.prototype, 'transaction');
    try {
      const result = repo.undoTurn({ saveId, expectedRevision: second.state.revision, expectedDraft: second.draft,
        operationId: 'inspection-undo', signal: controller.signal });
      if (mode === 'cancel') await expect(result).rejects.toMatchObject({ code: 'TRANSACTION_ABORTED' });
      else expect((await result).state.journal).toEqual(first.state.journal);
      const stores = ['saves', 'drafts', 'turnReceipts', 'turnUndo', 'saveControls'];
      expect(fault.calls()).toBe(1);
      expect(transactions.mock.calls).toEqual([
        [[...stores, workflowInspectionStore], 'readwrite'],
        ...(mode === 'abort' ? [[stores, 'readwrite']] : []),
      ]);
    } finally { transactions.mockRestore(); fault.restore(); }
    const after = await repo.exportRaw(saveId);
    if (mode === 'cancel') expect(after).toStrictEqual(before);
    else {
      expect(after.records.turnReceipts).toHaveLength(0);
      expect(after.records.workflowInspection).toStrictEqual(before.records.workflowInspection);
      expect(await repo.loadWorkflowInspection(saveId)).toStrictEqual(retained);
    }
  } finally { repo.close(); }
});
