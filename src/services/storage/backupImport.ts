import { requireData } from '../../domain/common';
import { TurnDraftSchema } from '../../domain/drafts';
import { draftForStorage, stateForStorage } from '../../domain/updateInspection';
import { reserveStageSession, withBrowserLock } from '../../workflows/stageGuard';
import { imageStores, imageTimelineChange, notifyImages, restoreImages } from '../images/library';
import { readSnapshot, type createBackupComparison } from './backupComparison';
import { bookStore } from './bookCache';
import { request } from './idb';
import { oracleStore } from './oracleNotes';
import { workflowTimelineStores } from './saveReadOperations';
import { sameSnapshot } from './snapshotComparison';
import { advanceTheaterVersion, clearTheaters, notifyTheaterChange, putTheater, theaterStores, theaterVersionStore } from './theaters';
import { newSaveControl, writeControl } from './turnUndo';
import { inspectionTransaction, writeWorkflowInspection } from './updateInspection';

type PreparedImport = ReturnType<ReturnType<typeof createBackupComparison>['prepareImport']>;

/** 凭据已同步消费。取得锁后在覆盖写事务内复核快照，提交且退出锁后再通知。 */
export async function importPreparedBackup(
  database: IDBDatabase,
  prepared: PreparedImport,
  deleteRecords: (tx: IDBTransaction, key: IDBValidKey) => Promise<void>,
  retireWorldviews: (saveId: string) => Promise<void>,
) {
  const { state, officialEdition, draft, inspection, theaters, images, confirmed } = prepared;
  const session = reserveStageSession(state.saveId);
  try {
    const result = await withBrowserLock(state.saveId, async () => {
      const imported = await inspectionTransaction(database, [...workflowTimelineStores, oracleStore, bookStore, ...theaterStores, theaterVersionStore,...imageStores], 'readwrite', async (tx) => {
        session.check();
        const current = await readSnapshot(tx, state.saveId);
        requireData(sameSnapshot(current, confirmed.snapshot), 'IMPORT_CONFLICT',
          '本机存档在确认后发生了变化，本次没有导入，本机数据保持原样。请重新选择文件导入。');
        if(images) await restoreImages(tx,images);
        else if(current.imageVersions.length) requireData((current.saves[0]?.value as {createdAt?:string})?.createdAt===state.createdAt,'IMAGE_BACKUP','此备份缺少图片，无法确认本机图片的身份。');
        if (theaters !== undefined) {
          await clearTheaters(tx, state.saveId);
          for (const entry of theaters) await putTheater(tx, entry);
        } else if (current.theaters.length) {
          const local = current.saves[0]?.value as { createdAt?: unknown } | undefined;
          requireData(local?.createdAt === state.createdAt, 'THEATER_BACKUP',
            '旧备份无法核对已有小剧场的存档身份。请先导出本机存档，再使用含小剧场的备份覆盖。');
        }
        const localRevision = (current.drafts[0]?.value as { draftRevision?: unknown } | undefined)?.draftRevision;
        const floor = Number.isSafeInteger(localRevision) && (localRevision as number) >= 0 ? localRevision as number : -1;
        await deleteRecords(tx, state.saveId);
        await request(tx.objectStore('saves').add(stateForStorage(state)));
        // 新实例身份：此前载入的旧页面凭旧身份发起的删除、人物管理都会被拒绝；新 epoch 同时使旧记忆 lineage 失效。
        await writeControl(tx, { ...newSaveControl(state.saveId), instanceId: `instance-${crypto.randomUUID()}`,
          ...(officialEdition ? { officialEdition } : {}) });
        if (draft) await request(tx.objectStore('drafts').put(TurnDraftSchema.parse({
          ...draftForStorage(draft), draftRevision: Math.max(draft.draftRevision, floor) + 1 })));
        if (inspection.draft || inspection.turns.length) await writeWorkflowInspection(tx, state.saveId, inspection);
        // Legacy files leave the local theaters untouched and cannot certify their backup.
        return { state, ...(images?{imageVersion:await request<string>(tx.objectStore('imageVersions').get(state.saveId))}:{}), theaterVersion: theaters === undefined ? undefined : await advanceTheaterVersion(tx, state.saveId) };
      });
      await retireWorldviews(state.saveId);
      return imported;
    });
    notifyTheaterChange();
    notifyImages(imageTimelineChange);
    return result;
  } finally { session.release(); }
}
