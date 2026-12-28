import { IDBFactory } from 'fake-indexeddb';
import { expect, it, onTestFinished, vi } from 'vitest';
import { parseCompression, planCompression } from '../domain/memories/compression';
import { parseNpcSummary, planNpcSummary } from '../domain/memories/npcMemory';
import type { GameState } from '../domain/state';
import { systemShopBasis } from '../domain/systemFlow/shop';
import { request, transaction } from '../services/storage/idb';
import { openSaveDatabaseConnection } from '../services/storage/saveDatabaseConnection';
import * as management from '../services/storage/saveManagementOperations';
import * as memory from '../services/storage/saveMemoryOperations';
import { compressionState } from './fixtures/compression';
import { npcMemoryState, npcSummaryOutput } from './fixtures/npcMemory';
import { worldState } from './fixtures/world';

async function seededConnection(state: GameState) {
  const db = await openSaveDatabaseConnection('operations', new IDBFactory(), connection => connection);
  onTestFinished(() => { vi.restoreAllMocks(); db.close(); });
  await transaction(db, ['saves'], 'readwrite', tx => request(tx.objectStore('saves').add(state)));
  return { db, open: vi.spyOn(IDBFactory.prototype, 'open'), transactions: vi.spyOn(db, 'transaction') };
}

it('管理模块只用传入连接，旧编辑依据在各自写事务中失效', async () => {
  const { db, open, transactions } = await seededConnection(worldState());
  expect(() => management.loadVariableSnapshot(db, '')).toThrow();
  const base = await management.loadVariableSnapshot(db, 'save-a');
  const { saveId, revision } = base.state;
  const changed = await management.savePlayerVariables(db, base, { ...base.state, title: '玩家修改' });
  expect(changed.epoch).not.toBe(base.epoch);
  expect(changed.state.npcManagementRevision).toBe(1);
  const conflict = { code: 'REVISION_CONFLICT' };
  await expect(management.updateSystemShop(db, systemShopBasis(base), { kind: 'convertAttention' }, 'shop'))
    .rejects.toMatchObject({ code: 'DRAFT_CONFLICT' });
  await expect(management.removeSaveListEntry(db, base, { kind: 'npc', id: 'scene' })).rejects.toMatchObject(conflict);
  await expect(management.setManualPartner(db, base, null)).rejects.toMatchObject(conflict);
  await expect(management.setOpeningTimeZone(db, base, 'UTC')).rejects.toMatchObject(conflict);
  const promoted = await management.setSaveNpcImportance(db, {
    saveId, expectedRevision: revision, expectedManagementRevision: 1, operationId: 'promote',
    npcId: 'scene', identityKey: base.state.npc.scene.identityKey, choice: 'special',
  });
  expect(promoted.replayed).toBe(false);
  const saved = await management.setHaremGenderPreference(db, { saveId, expectedRevision: revision, preference: 'any' });
  expect(saved.state.npc.scene.importancePreference).toBe('special');
  expect(saved.state.title).toBe('玩家修改');
  const snapshot = ['saves', 'drafts', 'saveControls'];
  const editor = [[...snapshot, 'workflowInspection'], 'readwrite'];
  const timeline = [['saves', 'drafts', 'turnReceipts', 'turnUndo', 'saveControls', 'workflowInspection'], 'readwrite'];
  expect(transactions.mock.calls).toEqual([[snapshot, 'readwrite'], editor, editor, editor, editor, timeline, timeline, timeline]);
  expect(open).not.toHaveBeenCalled();
});

it('记忆模块共享同一连接和时间线，状态查询只读，两类写回保留彼此的结果', async () => {
  const state = compressionState();
  state.npc['npc-a'] = npcMemoryState().npc['npc-a'];
  const { db, open, transactions } = await seededConnection(state);
  const { saveId } = state;
  expect(await memory.loadMemoryStatus(db, saveId)).toEqual({ state, paused: false });
  const { lineage } = await memory.loadMemoryContext(db, saveId);
  await memory.checkMemoryLineage(db, lineage);
  const batch = planCompression(state)!;
  const entry = parseCompression(JSON.stringify({ summary: '旧约定', importantEvents: ['保管钥匙。'] }), batch, 'summary');
  const npc = planNpcSummary(state, 'npc-a')!;
  const summaries = parseNpcSummary(JSON.stringify(npcSummaryOutput(npc)), npc, 'npc-summary');
  const compressed = await memory.saveMemoryCompression(db, batch, entry, lineage);
  const saved = await memory.saveNpcSummary(db, npc, summaries, lineage);
  expect(compressed.memories.medium).toStrictEqual([entry]);
  expect(saved).toStrictEqual({ ...compressed, memories: {
    ...compressed.memories, npcSummaries: { 'npc-a': summaries },
  } });
  expect(saved.revision).toBe(state.revision);
  expect((await memory.loadMemoryStatus(db, saveId)).state).toStrictEqual(saved);
  const stores = ['saves', 'saveControls'];
  const read = [stores, 'readonly'], write = [stores, 'readwrite'];
  expect(transactions.mock.calls).toEqual([read, write, read, write, write, read]);
  expect(open).not.toHaveBeenCalled();
});
