import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';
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

const report = {
  accepted: 0, skipped: [{ commandIndex: 0, groupIndex: 0, group: 'worldCommands' as const, reason: 'permission' as const, category: 'person' as const,
    detail: { action: 'edit' as const, target: { kind: 'npc' as const, id: 'npc-a', name: '同事', internal:true as const },
      command:'UpdateNpc', fields:['lastInteractionAt'], rule:'actor_permission' } }],
};
const capture = async (repo: SaveRepository) => {
  const draft = await completeDraft(repo, { world: { ...worldResult(), settlement: report } });
  const inspection = await repo.loadWorkflowInspection(draft.saveId);
  expect(draft.world?.result.settlement?.skipped[0]).not.toHaveProperty('detail');
  expect(inspectDraft(draft, inspection.draft).world?.result.settlement?.skipped[0].detail).toMatchObject(report.skipped[0].detail);
  return draft;
};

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
    expect(firstTurn.state.schemaVersion).toBe(14);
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


it('a failed inspection write leaves legal advancement and the ordinary rejection report intact', async () => {
  const repo = await SaveRepository.open('inspection-optional', new IDBFactory());
  const original = IDBObjectStore.prototype.put;
  const write = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) {
    if (this.name === workflowInspectionStore) throw new DOMException('Synthetic quota', 'QuotaExceededError');
    return original.apply(this, args);
  });
  try {
    await repo.create(worldState());
    const draft = await completeDraft(repo, { world: { ...worldResult(), settlement: report } });
    const committed = await repo.commitTurn(submission(draft));
    expect(committed.state.turnNumber).toBe(1);
    expect(committed.state.journal[0].settlement?.world?.skipped[0]).toMatchObject({reason:'permission'});
    expect(await repo.loadWorkflowInspection(draft.saveId)).toEqual({turns:[]});
    expect(await repo.load(draft.saveId)).toEqual(committed.state);
  } finally { write.mockRestore(); repo.close(); }
});
