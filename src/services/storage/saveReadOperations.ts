import { requireData } from '../../domain/common';
import { normalizeOpeningCity } from '../../domain/openingCity';
import type { GameState } from '../../domain/state';
import { officialEditionSchema, type OfficialEdition } from '../../domain/worldbook/mainWorldbook';
import { request, transaction } from './idb';
import { migrateSave } from './migrations';
import { unreadableSaveSummary, type RawSaveExport, type RawSaveRecord, type SaveSummary } from './saveManagement';
import { theaterVersionStore } from './theaters';
import { timelineStores } from './turnUndo';
import { inspectionTransaction, rawWorkflowInspection, workflowInspectionStore } from './updateInspection';

export const workflowTimelineStores = [...timelineStores, workflowInspectionStore];

export function readState(raw: unknown, saveId: string): GameState {
  requireData(raw !== undefined, 'NOT_FOUND', '存档不存在');
  const state = migrateSave(raw);
  requireData(state.saveId === saveId, 'CORRUPT_SAVE', '存档主键与内容不一致');
  return normalizeOpeningCity(state);
}

export function listRecord(key: IDBValidKey, raw: unknown): SaveSummary {
  try {
    requireData(typeof key === 'string', 'CORRUPT_SAVE', '存档主键不是有效 ID');
    const { saveId, title, revision, turnNumber, schemaVersion, updatedAt, npcManagementRevision, openingCityId, openingCityProfile, phone } = readState(raw, key as string);
    return { status: 'readable', storageKey: key, saveId, title, revision, turnNumber, schemaVersion, updatedAt,
      ...(phone.momentEditVersion ? { momentEditVersion: phone.momentEditVersion } : {}),
      ...(npcManagementRevision === undefined ? {} : { npcManagementRevision }),
      ...(openingCityId === undefined ? {} : { openingCityId }), ...(openingCityProfile ? { openingCityProfile } : {}) };
  } catch {
    // Only classify per-record parsing failures. IDB requests/transactions stay outside
    // this catch, so a storage failure can never masquerade as a broken save or empty list.
    return unreadableSaveSummary(key, raw);
  }
}

export async function rawRecords(store: IDBObjectStore | IDBIndex, key?: IDBValidKey): Promise<RawSaveRecord[]> {
  const keys = await request(store.getAllKeys(key));
  const values = await request<unknown[]>(store.getAll(key));
  return keys.map((key, index) => ({ key, value: values[index] }));
}

// Listing and portable backups must not require a healthy undo index or a live Story witness.
export function storedEdition(raw: unknown): OfficialEdition | undefined {
  const edition = (raw as { officialEdition?: unknown } | null)?.officialEdition;
  return edition === undefined ? undefined : officialEditionSchema.safeParse(edition).data;
}

export function listSaves(database: IDBDatabase): Promise<SaveSummary[]> {
  return transaction(database, ['saves', 'saveControls', theaterVersionStore,'imageVersions'], 'readonly', async (tx) => {
    const records = await rawRecords(tx.objectStore('saves'));
    const controls = await rawRecords(tx.objectStore('saveControls'));
    const imageVersions = new Map((await rawRecords(tx.objectStore('imageVersions'))).map(({key,value})=>[key,value]));
    const theaterVersions = new Map((await rawRecords(tx.objectStore(theaterVersionStore))).map(({ key, value }) => [key, value]));
    // 只取实例身份与备份偏好，控制记录损坏不应让整个列表不可用。
    const bySave = new Map(controls.map(({ key, value }) => [key, value]));
    return records.map(({ key, value }) => {
      const summary = listRecord(key, value), control = bySave.get(key);
      const instance = (control as { instanceId?: unknown } | null)?.instanceId;
      const officialEdition = storedEdition(control);
      const theaterVersion = theaterVersions.get(key), imageVersion=imageVersions.get(key);
      return summary.status === 'readable' ? { ...summary, ...(typeof instance === 'string' && instance ? { instance } : {}),
        ...(officialEdition ? { officialEdition } : {}),
        ...(typeof imageVersion==='string'?{imageVersion}:{}),
        ...(typeof theaterVersion === 'string' ? { theaterVersion } : {}) } : summary;
    });
  });
}

// Recovery export reads a consistent, raw snapshot, irrespective of save/schema version.
// Association uses the actual save key, never a saveId recovered from untrusted contents.
export function exportRawSave(database: IDBDatabase, storageKey: IDBValidKey): Promise<RawSaveExport> {
  requireData(storageKey !== undefined && storageKey !== null, 'INVALID_KEY', '未选择存档记录');
  return inspectionTransaction(database, workflowTimelineStores, 'readonly', async tx => {
    const saves = await rawRecords(tx.objectStore('saves'), storageKey);
    requireData(saves.length === 1, 'NOT_FOUND', '此存档已不存在，请刷新列表。');
    const drafts = await rawRecords(tx.objectStore('drafts'), storageKey);
    const turnReceipts = await rawRecords(tx.objectStore('turnReceipts').index('saveId'), storageKey);
    const workflowInspection = await rawWorkflowInspection(tx, storageKey);
    return { format: 'heijin-raw-save', version: 1, records: { saves, drafts, turnReceipts,
      ...(workflowInspection.length ? { workflowInspection } : {}),
      turnUndo: await rawRecords(tx.objectStore('turnUndo').index('saveId'), storageKey),
      saveControls: await rawRecords(tx.objectStore('saveControls'), storageKey) } };
  });
}
