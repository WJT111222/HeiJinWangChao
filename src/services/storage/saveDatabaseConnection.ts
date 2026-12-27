import { DataError } from '../../domain/common';
import { checkImageStores } from '../images/library';
import { bookStore } from './bookCache';
import { historyStores } from './history/model';
import { createOracleStore, oracleStore } from './oracleNotes';
import { databaseErrorDetails, type SaveDatabaseUpgradeDiagnostic, type UpgradeProgress } from './saveDatabaseOpen';
import { createTheaterStores, createTheaterVersionStore, theaterVersionStore } from './theaters';
import { workflowInspectionStore } from './updateInspection';

/** Storage connection boundary, independent of GameState/backup format versions.
 * V7 tracks theater collection changes independently of the main revision.
 * V6 adds independent theater metadata and body stores.
 * V5 adds separate history metadata/payload stores, preserving all V4 records.
 * Versionchange closes older clients before history writes become available.
 * V4 closes deployed V3 clients via their existing versionchange handler before
 * imports become available. Old V3 code cannot reopen and bypass instance CAS.
 * That V4 upgrade required no store, index or saved payload changes. */
// V10 closes older writers before they encounter populated phone conversations in a V11 save.
// V11 closes V10 writers before private-chat drafts and undo snapshots are saved.
// V12 separates local literary notes by save.
// V13 isolates older writers before group operations enter drafts and undo snapshots.
// V14 adds optional workflow diagnostics.
// V15 closes older writers before any V16 saves can enter the same database.
// V16 keeps V15 clients from deleting or overwriting saves with custom talents as unreadable.
// V17 closes V16 clients before they can treat a pure-love save as unreadable and offer to overwrite it.
// This boundary needs no new store or record rewrite. The save document remains at schemaVersion 16.
// V18 closes earlier strict readers before a diary job or preference is persisted.
// V19 excludes V16-save writers before the first V17 monetary snapshot is saved.
// V20 closes older strict readers before international city snapshots can be written.
// V21 excludes V20's strict saveControls reader before storing an edition. No rows are rewritten.
// V22 closes V21 clients before saves, locations, scenes or drafts carry local time data.
// The upgrade does not reinterpret historical offsets or rewrite any records.
export const saveDatabaseVersion = 22;

// Hand off the connection inside onsuccess so a failed constructor still closes it.
export function openSaveDatabaseConnection<T>(
  name: string,
  factory: IDBFactory,
  connect: (database: IDBDatabase, upgradedFrom?: number) => T,
  onSuperseded?: () => void,
  onUpgradeFailure?: (diagnostic: SaveDatabaseUpgradeDiagnostic) => void,
): Promise<T> {
  if (!factory) return Promise.reject(new DataError('STORAGE_UNAVAILABLE', '当前环境不支持 IndexedDB'));
  return new Promise((resolve, reject) => {
    // IndexedDB 结构版本独立于每个存档的 schemaVersion。
    const operation = factory.open(name, saveDatabaseVersion);
    let schemaError: DataError | undefined;
    let upgradedFrom: number | undefined;
    let upgrade: Omit<SaveDatabaseUpgradeDiagnostic, 'openError'> | undefined;
    operation.onupgradeneeded = event => {
      upgradedFrom = event.oldVersion || undefined;
      const db = operation.result, tx = operation.transaction!;
      // Only stores present before this upgrade can have records to migrate.
      const hasLegacyTheaters = db.objectStoreNames.contains('theaterIndex');
      const hasLegacyControls = db.objectStoreNames.contains('saveControls');
      const requestSteps = new WeakMap<EventTarget, string>();
      const details: NonNullable<typeof upgrade> = {
        oldVersion: event.oldVersion, newVersion: event.newVersion, lastStep: '开始升级', transactionError: null,
      };
      upgrade = details;
      tx.addEventListener('abort', () => {
        details.transactionError = tx.error ? databaseErrorDetails(tx.error) : null;
      }, { once: true });
      tx.addEventListener('error', event => {
        const target = event.target;
        if (details.requestError || !target || target === tx || !('error' in target)) return;
        if (!target.error) return;
        const error = databaseErrorDetails(target.error);
        if (error.name === 'AbortError') return;
        details.requestError = error;
        details.requestStep = requestSteps.get(target);
      });
      const progress: UpgradeProgress = {
        step: name => { details.lastStep = name; },
        request: (name, start) => {
          details.lastStep = name;
          const request = start();
          requestSteps.set(request, name);
          return request;
        },
        abort: error => {
          details.exception ??= databaseErrorDetails(error);
          if (error instanceof DataError && error.code === 'STORAGE_SCHEMA') schemaError = error;
          try { tx.abort(); } catch { /* The upgrade was already aborted. */ }
        },
      };
      const createStore = (name: string, options?: IDBObjectStoreParameters, index?: string) => {
        if (db.objectStoreNames.contains(name)) return;
        progress.step(`${name} · 创建仓库`);
        const store = db.createObjectStore(name, options);
        if (index) {
          progress.step(`${name}.${index} · 创建索引`);
          store.createIndex(index, index);
        }
      };
      try {
        checkImageStores(db, tx, event.oldVersion < 8, progress.step);
        if (!db.objectStoreNames.contains('theaterIndex')) createTheaterStores(db, progress.step);
        if (!db.objectStoreNames.contains(theaterVersionStore)) createTheaterVersionStore(tx, hasLegacyTheaters, progress);
        for (const name of historyStores) createStore(name, { keyPath: ['saveId', 'id'] }, 'saveId');
        createStore('saves', { keyPath: 'saveId' });
        createStore('drafts', { keyPath: 'saveId' });
        createStore(workflowInspectionStore);
        createStore('turnUndo', { keyPath: ['saveId', 'turnId'] }, 'saveId');
        createStore('saveControls', { keyPath: 'saveId' });
        createStore(bookStore);
        if (!db.objectStoreNames.contains(oracleStore)) createOracleStore(tx, hasLegacyControls, progress);
        createStore('turnReceipts', { keyPath: ['saveId', 'turnId'] }, 'saveId');
      } catch (error) { progress.abort(error); }
    };
    operation.onerror = () => {
      const error = operation.error;
      if (upgrade) onUpgradeFailure?.({ ...upgrade, openError: databaseErrorDetails(error) });
      reject(schemaError ?? error);
    };
    let blocked = false;
    operation.onblocked = () => { blocked = true; reject(new DataError('STORAGE_BLOCKED', '存档库升级被其他页面占用。请等生成结束后关闭旧版游戏标签页，再点重试。原存档未修改。')); };
    operation.onsuccess = () => {
      const db = operation.result;
      if (blocked) { db.close(); return; }
      db.onversionchange = () => { db.close(); onSuperseded?.(); };
      try {
        checkImageStores(db);
        resolve(connect(db, upgradedFrom));
      } catch (error) {
        db.close();
        reject(error);
      }
    };
  });
}
