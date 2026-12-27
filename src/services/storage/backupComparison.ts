import { z } from 'zod';
import { fingerprint } from '../../domain/commands';
import { requireData } from '../../domain/common';
import { TurnDraftSchema, type TurnDraft } from '../../domain/drafts';
import { normalizeOpeningCity } from '../../domain/openingCity';
import { assertSameRelationshipMode, assertSaveBindings } from '../../domain/playMode';
import { RelationshipModeSchema } from '../../domain/pureLove/schema';
import { assertPartnerSources } from '../../domain/pureLove/validation';
import { currentSaveVersion, GameStateSchema, type GameState } from '../../domain/state';
import { parseTheaters, type TheaterRecord } from '../../domain/theater/record';
import { matchInspection, type WorkflowInspection } from '../../domain/updateInspection';
import { officialEditionSchema, type OfficialEdition } from '../../domain/worldbook/mainWorldbook';
import { imageStores, normalizeBackupImages, type PortableImages } from '../images/library';
import { backupSummary, compatibleDraft, type BackupEntry } from './backup';
import { request } from './idb';
import { oracleStore } from './oracleNotes';
import { rawRecords, readState, storedEdition, workflowTimelineStores } from './saveReadOperations';
import { sameValue, snapshotStores, type LocalSnapshot } from './snapshotComparison';
import { exportTheaters, theaterStores } from './theaters';
import { inspectionTransaction, readWorkflowInspection, safeWorkflowInspection } from './updateInspection';

declare const confirmationBrand: unique symbol;
/**
 * compareBackup 给出的一次性确认凭据。只在内存中传递：本身是空的冻结对象，
 * 不含也不暴露任何存档内容（JSON 序列化结果为 {}）；导入时消耗，不能重复使用。
 */
export interface BackupImportConfirmation { readonly [confirmationBrand]: true }

/**
 * 导入前与本机的比较结果（UI 合约）。
 * - new：本机没有该 saveId 的存档记录。
 * - same：正式存档完全相同（整份数据逐项比较，含记忆、NPC 管理等不推进回合版本的内容），
 *   且官方世界书版本、未结算草稿及备份中明确提供的附属数据也相同。UI 应显示「已是最新」。
 * - overwrite：本机存档可读取，正式存档、官方版本、草稿或附属数据有差异。
 * - overwrite-unreadable：本机同 ID 记录存在但无法读取。
 * - overwrite-orphaned：本机没有正式存档，但留有同 ID 的草稿、回执、撤回或控制记录；导入会清除它们，
 *   因此同样需要明确覆盖，不能当作新建。
 * 每种结果都附带 confirmation：它同时绑定本机快照与当时比较的备份内容；导入时备份内容必须与确认时完全一致，
 * 并在写事务内按它重新核对本机全部相关记录。
 */
export type BackupComparison =
  | { kind: 'new'; confirmation: BackupImportConfirmation }
  | { kind: 'same'; local: BackupEntry['summary']; confirmation: BackupImportConfirmation }
  | { kind: 'overwrite'; local: BackupEntry['summary']; differences: { state: boolean; draft: boolean; images?: boolean; theaters?: boolean; inspection?: boolean; officialEdition?: boolean }; confirmation: BackupImportConfirmation }
  | { kind: 'overwrite-unreadable'; confirmation: BackupImportConfirmation }
  | { kind: 'overwrite-orphaned'; records: { drafts: number; turnReceipts: number; turnUndo: number; saveControls: number }; confirmation: BackupImportConfirmation };

const emptySnapshot = (snapshot: LocalSnapshot) => snapshotStores.every((name) => snapshot[name].length === 0);
/** 备份条目的确定性内容指纹：规范化后的正式存档与兼容草稿（同步计算，可在事务外比较）。 */
const incomingFingerprint = (state: GameState, draft: TurnDraft | undefined, theaters: TheaterRecord[] | undefined, inspection: WorkflowInspection,
  officialEdition: OfficialEdition | undefined) =>
  fingerprint({ state, draft: draft ?? null, theaters: theaters ?? null, inspection, officialEdition });
export type BackupSource = Pick<BackupEntry, 'state' | 'draft' | 'theaters' | 'images' | 'imageSources' | 'inspection' | 'officialEdition'>;
function normalizeBackupSource(entry: BackupSource) {
  const state = normalizeOpeningCity(GameStateSchema.parse(entry.state));
  const officialEdition = officialEditionSchema.optional().parse(entry.officialEdition);
  assertPartnerSources(state);
  const { draft } = compatibleDraft(state, entry.draft);
  const inspection = matchInspection(state, draft, entry.inspection ? safeWorkflowInspection(entry.inspection) : { turns: [] });
  const theaters = entry.theaters === undefined ? undefined : parseTheaters(entry.theaters, state.saveId);
  const images = normalizeBackupImages(entry, state);
  return {
    state,
    officialEdition,
    draft,
    inspection,
    theaters,
    images,
    incoming: incomingFingerprint(state, draft, theaters, inspection, officialEdition),
  };
}

// 比较和正式导入复用同一份原始快照读取逻辑，各自在调用方的事务中执行。
export async function readSnapshot(tx: IDBTransaction, key: IDBValidKey): Promise<LocalSnapshot> {
  return {
    saves: await rawRecords(tx.objectStore('saves'), key),
    drafts: await rawRecords(tx.objectStore('drafts'), key),
    turnReceipts: await rawRecords(tx.objectStore('turnReceipts').index('saveId'), key),
    turnUndo: await rawRecords(tx.objectStore('turnUndo').index('saveId'), key),
    saveControls: await rawRecords(tx.objectStore('saveControls'), key),
    oracleNotes: await rawRecords(tx.objectStore(oracleStore), key),
    imageVersions: await rawRecords(tx.objectStore('imageVersions'),key),
    theaters: await rawRecords(tx.objectStore('theaterIndex').index('saveId'), key),
  };
}

// 仓库模块仅初始化一次。所有实例共享凭据表，跨实例误用同样消费凭据。
export function createBackupComparison<Repository extends object>() {
  const confirmations = new WeakMap<BackupImportConfirmation, { repository: Repository; saveId: string; incoming: string; images?: PortableImages; snapshot: LocalSnapshot }>();

  async function compareBackup(repository: Repository, database: IDBDatabase, entry: BackupSource): Promise<BackupComparison> {
    const { state: backup, officialEdition, draft: backupDraft, inspection, theaters, images, incoming } = normalizeBackupSource(entry);
    const { snapshot, theaterDifference, imageDifference, localInspection } = await inspectionTransaction(database, [...workflowTimelineStores, oracleStore, ...theaterStores,...imageStores], 'readonly', async tx => {
      const snapshot = await readSnapshot(tx, backup.saveId);
      const theaterDifference = theaters !== undefined && fingerprint(await exportTheaters(tx, backup.saveId)) !== fingerprint(
        [...theaters].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      let imageDifference = false;
      if (images) {
        const local = snapshot.imageVersions.length ? await request(tx.objectStore('imageCollections').get(backup.saveId)) : undefined;
        imageDifference = !local || fingerprint(local) !== fingerprint({pictures: images.pictures, anchors: images.anchors});
        if (!imageDifference) {
          const files = tx.objectStore('imageFiles');
          imageDifference = await request(files.index('saveId').count(backup.saveId)) !== images.files.length;
          for (const file of images.files) {
            if (imageDifference) break;
            imageDifference = (await request(files.get([backup.saveId, file.id])))?.data !== file.data;
          }
        }
      }
      return { snapshot, theaterDifference, imageDifference, localInspection: entry.inspection !== undefined
        ? await readWorkflowInspection(tx, backup.saveId) : undefined };
    });
    const confirmation = Object.freeze({}) as BackupImportConfirmation;
    confirmations.set(confirmation, { repository, saveId: backup.saveId, incoming, images, snapshot });
    if (!snapshot.saves.length) return emptySnapshot(snapshot) ? { kind: 'new', confirmation } : {
      kind: 'overwrite-orphaned', confirmation, records: { drafts: snapshot.drafts.length, turnReceipts: snapshot.turnReceipts.length,
        turnUndo: snapshot.turnUndo.length, saveControls: snapshot.saveControls.length } };
    let local: GameState;
    // 解析用副本：迁移与校验绝不能改动作为确认依据的原始快照。
    try { local = readState(structuredClone(snapshot.saves[0].value), backup.saveId); }
    catch {
      // 损坏记录仍可能明确保存着模式或旧后宫数据。无法辨认时保留原有显式覆盖恢复路径。
      const stored = z.object({ saveId: z.literal(backup.saveId), relationshipMode: RelationshipModeSchema.optional(),
        schemaVersion: z.number().int().optional(), harem: z.unknown().optional(), pureLove: z.unknown().optional(),
      }).safeParse(snapshot.saves[0].value);
      if (stored.success) {
        const { relationshipMode, schemaVersion, harem, pureLove } = stored.data;
        // A damaged legacy save may have neither an explicit mode nor a household yet.
        if (relationshipMode || harem || pureLove || (schemaVersion && schemaVersion <= currentSaveVersion))
          assertSameRelationshipMode({ relationshipMode: relationshipMode ?? (pureLove ? 'pureLove' : 'harem') }, backup);
      }
      return { kind: 'overwrite-unreadable', confirmation };
    }
    assertSaveBindings(local, backup);
    const rawDraft = snapshot.drafts[0]?.value === undefined ? undefined : structuredClone(snapshot.drafts[0].value);
    const localDraft = rawDraft === undefined ? undefined : TurnDraftSchema.safeParse(rawDraft);
    const inspectionDifference = entry.inspection !== undefined && fingerprint(inspection) !== fingerprint(localInspection);
    const editionDifference = (storedEdition(snapshot.saveControls[0]?.value) ?? 'v2') !== (officialEdition ?? 'v2');
    const differences = {
      ...(editionDifference ? { officialEdition: true } : {}),
      ...(inspectionDifference ? { inspection: true } : {}),
      ...(imageDifference ? {images:true} : {}),
      ...(theaterDifference ? { theaters: true } : {}),
      state: fingerprint(local) !== fingerprint(backup),
      draft: localDraft === undefined ? backupDraft !== undefined
        : !localDraft.success || backupDraft === undefined || fingerprint(localDraft.data) !== fingerprint(backupDraft),
    };
    const summary = backupSummary(local);
    return differences.state || differences.draft || differences.theaters || differences.images || differences.inspection || differences.officialEdition
      ? { kind: 'overwrite', local: summary, differences, confirmation }
      : { kind: 'same', local: summary, confirmation };
  }

  // 在申请会话和浏览器锁之前同步完成。规范化失败保留凭据，取出后不再返还。
  function prepareImport(repository: Repository, entry: BackupSource, confirmation: BackupImportConfirmation,
    options: { overwrite?: boolean }) {
    const { state, officialEdition, draft, inspection, theaters, images, incoming } = normalizeBackupSource(entry);
    const confirmed = confirmations.get(confirmation);
    confirmations.delete(confirmation);
    requireData(confirmed?.repository === repository && confirmed.saveId === state.saveId
      && confirmed.incoming === incoming && sameValue(confirmed.images, images),
      'IMPORT_CONFIRMATION_INVALID', '导入确认已失效或与所选备份不符，请重新选择文件导入。');
    requireData(emptySnapshot(confirmed.snapshot) || options.overwrite === true, 'SAVE_EXISTS', confirmed.snapshot.saves.length
      ? '本机已有这份存档，需要确认覆盖后才能导入。' : '本机留有这份存档的残留记录，需要确认覆盖后才能导入。');
    return { state, officialEdition, draft, inspection, theaters, images, confirmed };
  }

  return { compareBackup, prepareImport };
}
