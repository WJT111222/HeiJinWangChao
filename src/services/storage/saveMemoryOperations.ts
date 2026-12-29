import { newSaveControl, readControl, writeControl, assertMemoryLineage } from './turnUndo';
import type { MemoryLineage } from './turnUndo';
import { request, transaction } from './idb';
import { z } from 'zod';
import { GameStateSchema } from '../../domain/state';
import type { GameState } from '../../domain/state';
import { applyCompression, CompressionBatchSchema } from '../../domain/memories/compression';
import type { CompressionBatch } from '../../domain/memories/compression';
import { applyNpcSummary, NpcMemoryBatchSchema } from '../../domain/memories/npcMemory';
import type { NpcMemoryBatch } from '../../domain/memories/npcMemory';
import { NpcSummarySchema, MemoryEntrySchema } from '../../domain/memories/schema';
import { readState } from './saveReadOperations';
import { readStoredState } from './saveLifecycle';

export function loadMemoryStatus(database: IDBDatabase, saveId: string): Promise<{ state: GameState; paused: boolean }> {
  return transaction(database, ['saves', 'saveControls'], 'readonly', async tx => {
    const state = readState(await request(tx.objectStore('saves').get(saveId)), saveId);
    const control = await readControl(tx, saveId);
    return { state, paused: control?.memoryPaused ?? false };
  });
}

export function loadMemoryContext(database: IDBDatabase, saveId: string): Promise<{ state: GameState; lineage: MemoryLineage; paused: boolean }> {
  return transaction(database, ['saves', 'saveControls'], 'readwrite', async tx => {
    const state = readState(await request(tx.objectStore('saves').get(saveId)), saveId);
    let control = await readControl(tx, saveId);
    if (!control) { control = newSaveControl(saveId); await writeControl(tx, control); }
    return { state, lineage: { saveId, epoch: control.epoch }, paused: control.memoryPaused };
  });
}

export function checkMemoryLineage(database: IDBDatabase, lineage: MemoryLineage): Promise<void> {
  return transaction(database, ['saves', 'saveControls'], 'readonly', async tx => {
    readState(await request(tx.objectStore('saves').get(lineage.saveId)), lineage.saveId);
    await assertMemoryLineage(tx, lineage.saveId, lineage);
  });
}

export function saveMemoryCompression(database: IDBDatabase, batch: CompressionBatch, output: z.infer<typeof MemoryEntrySchema>, lineage: MemoryLineage, signal?: AbortSignal): Promise<GameState> {
  const parsed = CompressionBatchSchema.parse(batch), result = MemoryEntrySchema.parse(output);
  return transaction(database, ['saves', 'saveControls'], 'readwrite', async (tx) => {
    await assertMemoryLineage(tx, parsed.saveId, lineage);
    const store = tx.objectStore('saves');
    const current = await readStoredState(tx, parsed.saveId);
    // 从最新整份状态仅替换已核对的记忆批次，不提升世界版本、不写草稿。
    const next = applyCompression(current, parsed, result);
    await request(store.put(next));
    return next;
  }, signal);
}

export function saveNpcSummary(database: IDBDatabase, batch: NpcMemoryBatch, output: z.infer<typeof NpcSummarySchema>[], lineage: MemoryLineage, signal?: AbortSignal): Promise<GameState> {
  const parsed = NpcMemoryBatchSchema.parse(batch), result = z.array(NpcSummarySchema).parse(output);
  return transaction(database, ['saves', 'saveControls'], 'readwrite', async (tx) => {
    await assertMemoryLineage(tx, parsed.saveId, lineage);
    const store = tx.objectStore('saves');
    const current = await readStoredState(tx, parsed.saveId);
    const next = GameStateSchema.parse(applyNpcSummary(current, parsed, result));
    await request(store.put(next));
    return next;
  }, signal);
}
