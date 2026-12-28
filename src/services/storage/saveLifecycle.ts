import { clearDraftInspection, deleteWorkflowInspection, inspectionTransaction } from './updateInspection';
import { bookStore } from './bookCache';
import { oracleStore } from './oracleNotes';
import { withWorldbookLibrary } from '../worldbook/mainWorldview';
import { clearManualHistory, historyStores } from './history/model';
import { assertPartnerSources } from '../../domain/pureLove/validation';
import { advanceSaveEpoch, newSaveControl, readControl, writeControl, clearUndoRecords } from './turnUndo';
import { request, transaction } from './idb';
import { CountSchema, IdSchema, requireData } from '../../domain/common';
import { commitCommands, type DomainCommand } from '../../domain/commands';
import { GameStateSchema, type GameState } from '../../domain/state';
import { normalizeOpeningCity, openingCityScope } from '../../domain/openingCity';
import { openingEdition, type OfficialEdition } from '../../domain/worldbook/mainWorldbook';
import { TurnDraftSchema, type TurnDraft } from '../../domain/drafts';
import { listRecord, rawRecords, readState, workflowTimelineStores } from './saveReadOperations';
import { clearTheaters, notifyTheaterChange, theaterStores, theaterVersionStore } from './theaters';
import { notifyImages, imageTimelineChange, imageStores, clearImages } from '../images/library';

export const replacedMessage = '这份存档已被替换（例如在其他标签导入了备份），本次没有修改。请刷新后重新操作。';

// Only call in the existing readwrite transaction. A later validation/CAS failure
// aborts this write too; identity normalization never increments the game revision.
export async function readStoredState(tx: IDBTransaction, saveId: string): Promise<GameState> {
  const store = tx.objectStore('saves');
  const raw = await request(store.get(saveId));
  const state = readState(raw, saveId);
  if (raw.schemaVersion !== state.schemaVersion || raw.openingCityId === undefined || raw.phone?.version !== state.phone.version)
    await request(store.put(state));
  return state;
}

/** 只读取实例身份，不严格解析整条控制记录：控制记录损坏时读档与删除仍按原行为工作（身份视为原存档）。 */
export async function storedInstance(tx: IDBTransaction, key: IDBValidKey): Promise<string | null> {
  const id = ((await request(tx.objectStore('saveControls').get(key))) as { instanceId?: unknown } | null | undefined)?.instanceId;
  return typeof id === 'string' ? id : null;
}

export async function deleteRecords(tx: IDBTransaction, key: IDBValidKey): Promise<void> {
  await request(tx.objectStore('drafts').delete(key));
  await deleteWorkflowInspection(tx, key);
  const receipts = tx.objectStore('turnReceipts');
  const keys = await request(receipts.index('saveId').getAllKeys(key));
  for (const receiptKey of keys) await request(receipts.delete(receiptKey));
  await clearUndoRecords(tx, key);
  await request(tx.objectStore(oracleStore).delete(key));
  await request(tx.objectStore(bookStore).delete(IDBKeyRange.bound([key],[key,[]])));
  await request(tx.objectStore('saveControls').delete(key));
  await request(tx.objectStore('saves').delete(key));
}

export function createSave(database: IDBDatabase, state: GameState, explicitEdition?: OfficialEdition): Promise<GameState> {
  const parsed = normalizeOpeningCity(GameStateSchema.parse(state));
  assertPartnerSources(parsed);
  requireData(parsed.revision === 0 && parsed.turnNumber === 0 && parsed.journal.length === 0
    && parsed.appliedCommands.length === 0, 'INITIAL_VERSION', '新存档必须从未提交状态创建');
  const officialEdition = openingEdition(openingCityScope(parsed), explicitEdition);
  return transaction(database, ['saves', 'saveControls'], 'readwrite', async (tx) => {
    const store = tx.objectStore('saves');
    requireData(await request(store.get(parsed.saveId)) === undefined, 'DUPLICATE_SAVE', '存档已存在');
    await request(store.add(parsed));
    // Keep lazy control creation for ordinary domestic saves. The default is chosen only here.
    if (explicitEdition || officialEdition !== 'v2')
      await writeControl(tx, { ...newSaveControl(parsed.saveId), officialEdition });
    return parsed;
  });
}

export function loadSave(database: IDBDatabase, saveId: string): Promise<GameState> {
  IdSchema.parse(saveId);
  return transaction(database, ['saves'], 'readonly', async tx =>
    readState(await request(tx.objectStore('saves').get(saveId)), saveId));
}

export function loadSaveGame(database: IDBDatabase, saveId: string): Promise<{ state: GameState; draft?: TurnDraft; instance?: string }> {
  IdSchema.parse(saveId);
  return transaction(database, ['saves', 'drafts', 'saveControls'], 'readonly', async (tx) => {
    // Opening a save only needs the migrated view. A failed write-back must
    // never prevent opening an otherwise readable record.
    const state = readState(await request(tx.objectStore('saves').get(saveId)), saveId);
    const rawDraft: unknown = await request(tx.objectStore('drafts').get(saveId));
    const draft = rawDraft === undefined ? undefined : TurnDraftSchema.parse(rawDraft);
    requireData(!draft || draft.saveId === saveId, 'CORRUPT_DRAFT', '草稿主键不符');
    const instance = await storedInstance(tx, saveId);
    return { state, draft, ...(instance ? { instance } : {}) };
  });
}

export function saveCommands(database: IDBDatabase, saveId: string, expectedRevision: number, turnId: string,
  commands: readonly DomainCommand[]): Promise<GameState> {
  IdSchema.parse(saveId); CountSchema.parse(expectedRevision);
  return inspectionTransaction(database, workflowTimelineStores, 'readwrite', async (tx) => {
    const store = tx.objectStore('saves');
    const current = await readStoredState(tx, saveId);
    const next = commitCommands(current, turnId, expectedRevision, commands);
    if (next.revision !== current.revision) {
      const control = await readControl(tx, saveId) ?? newSaveControl(saveId);
      await clearUndoRecords(tx, saveId); control.records = []; control.notice = 'legacy_write';
      delete control.storyOrigin;
      advanceSaveEpoch(control); delete control.lastUndo; control.input = '';
      await writeControl(tx, control); await request(store.put(next));
      await clearDraftInspection(tx, saveId);
    }
    return next;
  });
}

export async function deleteSave(database: IDBDatabase, saveId: string, expectedRevision: number,
  expectedInstance: string | null, expectedManagementRevision: number, signal?: AbortSignal): Promise<void> {
  IdSchema.parse(saveId); CountSchema.parse(expectedRevision);
  if (expectedInstance !== null) IdSchema.parse(expectedInstance);
  // Deletion may interrupt an active stage. Cleanup only the immutable keys observed
  // before deletion, even if another tab immediately recreates the same save.
  const keys = await withWorldbookLibrary(lib => lib.worldviewKeys(saveId, database.name)).catch(() => []);
  await inspectionTransaction(database, [...workflowTimelineStores, oracleStore, bookStore, ...historyStores, ...theaterStores, theaterVersionStore,...imageStores], 'readwrite', async (tx) => {
    const current = await readStoredState(tx, saveId);
    requireData(await storedInstance(tx, saveId) === expectedInstance, 'REVISION_CONFLICT', replacedMessage);
    requireData(current.revision === expectedRevision && (current.npcManagementRevision ?? 0) === expectedManagementRevision,
      'REVISION_CONFLICT', '删除时存档版本已变化');
    await clearImages(tx,saveId);
    await clearManualHistory(tx, saveId);
    await clearTheaters(tx, saveId);
    await request(tx.objectStore(theaterVersionStore).delete(saveId));
    await deleteRecords(tx, saveId);
  }, signal);
  notifyTheaterChange();
  notifyImages(imageTimelineChange);
  if (keys.length) await withWorldbookLibrary(lib => lib.forgetWorldviewKeys(keys)).catch(() => {});
}

export async function deleteUnreadableSave(database: IDBDatabase, storageKey: IDBValidKey, signal?: AbortSignal): Promise<void> {
  requireData(storageKey !== undefined && storageKey !== null, 'INVALID_KEY', '未选择存档记录');
  await inspectionTransaction(database, [...workflowTimelineStores, oracleStore, bookStore, ...historyStores, ...theaterStores, theaterVersionStore,...imageStores], 'readwrite', async tx => {
    const records = await rawRecords(tx.objectStore('saves'), storageKey);
    requireData(records.length === 1, 'NOT_FOUND', '此存档已不存在，请刷新列表。');
    requireData(listRecord(storageKey, records[0].value).status === 'unreadable', 'SAVE_READABLE', '此存档现在可以读取，请刷新列表后重新选择。');
    // V1 raw export does not contain binary history payloads. Until a reversible
    // rescue format exists, even orphaned/corrupt history must prevent deletion.
    // Check both indexes by the physical save key in this same write transaction;
    // neither a successful raw download nor unreadable metadata permits deletion.
    for (const name of historyStores) requireData(
      await request(tx.objectStore(name).index('saveId').count(storageKey)) === 0,
      'HISTORY_RECOVERY_REQUIRED',
      '已阻止删除：此存档仍有关联的手动历史收藏或残留载荷，原始数据导出不包含这些收藏。本次未删除任何数据，请保留本机数据并联系维护者恢复。');
    for (const name of theaterStores) requireData(await request(tx.objectStore(name).index('saveId').count(storageKey)) === 0,
      'THEATER_RECOVERY_REQUIRED', '已阻止删除：原始数据导出不包含这份存档的小剧场，请先恢复存档。');
    requireData(!await request(tx.objectStore('imageFiles').index('saveId').count(storageKey)) && !await request(tx.objectStore('imageCollections').getKey(storageKey)), 'IMAGE_RECOVERY_REQUIRED','原始数据不包含图片，请先恢复存档。');
    await clearImages(tx,storageKey);
    await request(tx.objectStore(theaterVersionStore).delete(storageKey));
    await deleteRecords(tx, storageKey);
  }, signal);
  notifyTheaterChange();
  notifyImages(imageTimelineChange);
}
