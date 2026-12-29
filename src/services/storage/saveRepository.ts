import { DiaryRepository } from './diaryRepository';
import { makeDiaryTask } from '../../domain/pureLove/diaryTask';
import { draftForStorage, inspectDraft, matchInspection, stateForStorage, type WorkflowInspection } from '../../domain/updateInspection';
import { inspectionTransaction, persistDraft, readWorkflowInspection,
  recordTurnInspection, retainedTurnInspections, workflowInspectionStore } from './updateInspection';
import type { ListRemoval } from '../../domain/listRemoval';
import { openSaveDatabaseConnection } from './saveDatabaseConnection';
import type { SaveDatabaseUpgradeDiagnostic } from './saveDatabaseOpen';
import type { SystemShopBasis, SystemShopAction } from '../../domain/systemFlow/shop';
import { isProtagonistOnly } from '../../domain/systemFlow/publicity';
import { BookCache } from './bookCache';
import { oracleStore, readSheet, writeSheet, rememberPaper } from './oracleNotes';
import { MomentEdit, editMomentActions, partitionMomentActions } from '../../domain/momentActions';
import type { MomentEdit as MomentEditInput } from '../../domain/momentActions';
import { historicalPerspective } from '../../domain/timePreflight';
import { validatePendingChat } from '../../domain/phone';
import { PhoneOperation, isPrivate } from '../../domain/phoneChat';
import { withWorldbookLibrary, restoreWorldview, worldviewDigest, missingWorldview, storySourceHash, type StoryWorldview } from '../worldbook/mainWorldview';
import { HistoryRepository } from './history/repository';
import type { PartnerRef } from '../../domain/pureLove/schema';
import { newSaveControl, readControl, writeControl, controlInstance, recordUndo } from './turnUndo';
import type { MemoryLineage, UndoStatus, TurnComparison } from './turnUndo';
import { request, transaction } from './idb';
import { CountSchema, IdSchema, requireData } from '../../domain/common';
import { fingerprint } from '../../domain/commands';
import { z } from 'zod';
import type { DomainCommand } from '../../domain/commands';
import type { KnownChild } from '../../domain/pureLove/playerEdits';
import { GameStateSchema } from '../../domain/state';
import type { GameState } from '../../domain/state';
import type { OfficialEdition } from '../../domain/worldbook/mainWorldbook';
import { TurnDraftSchema, createTurnDraft } from '../../domain/drafts';
import type { TurnDraft } from '../../domain/drafts';
import type { LegacyNotificationSelection } from '../../domain/events/legacyNotification';
import { TurnSubmissionSchema, settleTurn, awaitingPlayerAction } from '../../domain/turnCommit';
import type { TurnSubmission } from '../../domain/turnCommit';
import { validateTurnCandidates } from '../validation/turnCommit';
import { attachFailureDiagnostic } from '../ai/failureDiagnostic';
import { reserveStageSession, withBrowserLock } from '../../workflows/stageGuard';
import type { CompressionBatch } from '../../domain/memories/compression';
import type { NpcMemoryBatch } from '../../domain/memories/npcMemory';
import type { NpcSummarySchema, MemoryEntrySchema } from '../../domain/memories/schema';
import { exportRawSave, listSaves, readState, storedEdition, workflowTimelineStores } from './saveReadOperations';
import type { RawSaveExport, SaveSummary } from './saveManagement';
import { exportTheaters, TheaterRepository, theaterStores, theaterVersionStore } from './theaters';
import { ImageLibrary, imageStores, exportImages, exportImageSources } from '../images/library';
import { createSave, loadSave, loadSaveGame, saveCommands, deleteSave, deleteUnreadableSave,
  readStoredState, storedInstance, deleteRecords, replacedMessage } from './saveLifecycle';
import * as managementOperations from './saveManagementOperations';
import type { VariableSnapshot } from './saveManagementOperations';
import * as memoryOperations from './saveMemoryOperations';
import * as undoOperations from './saveUndoOperations';
import type { TurnUndoRequest } from './saveUndoOperations';
import * as draftOperations from './saveDraftOperations';
import { importPreparedBackup } from './backupImport';
import { createBackupComparison, type BackupComparison, type BackupImportConfirmation, type BackupSource } from './backupComparison';
import { backupSummary, compatibleDraft, maxBackupBytes } from './backup';
import type { BackupEntry } from './backup';

export { saveDatabaseVersion } from './saveDatabaseConnection';

export type { BackupComparison, BackupImportConfirmation } from './backupComparison';

const backupComparison = createBackupComparison<SaveRepository>();

const ReceiptSchema = z.strictObject({
  saveId: IdSchema,
  turnId: IdSchema,
  requestHash: z.string().regex(/^[a-f0-9]{64}$/),
  revision: CountSchema,
  nextTurnId: IdSchema,
});
export interface TurnCommitResult {
  state: GameState;
  draft: TurnDraft;
  replayed: boolean;
  diarySkipped?: true;
}
export interface TurnUndoResult extends TurnCommitResult { input: string }
export type { TurnUndoRequest } from './saveUndoOperations';

type OracleEditBasis = { saveId: string; instance: string | null; epoch: string; version: string | null };

export type { VariableSnapshot } from './saveManagementOperations';

export class SaveRepository {
  private readonly pendingWorldviews = new WeakMap<StoryWorldview, string>();
  readonly history: HistoryRepository;
  readonly books: BookCache;
  readonly images: ImageLibrary;
  readonly theaters: TheaterRepository;
  readonly diaries: DiaryRepository;
  private constructor(private readonly database: IDBDatabase, readonly upgradedFrom?: number) {
    this.books = new BookCache(database);
    this.images = new ImageLibrary(database);
    this.history = new HistoryRepository(database);
    this.theaters = new TheaterRepository(database, readState);
    this.diaries = new DiaryRepository(database, readState);
  }

  static open(name = 'heijinwangchao', factory: IDBFactory = globalThis.indexedDB, onSuperseded?: () => void,
    onUpgradeFailure?: (diagnostic: SaveDatabaseUpgradeDiagnostic) => void): Promise<SaveRepository> {
    return openSaveDatabaseConnection(name, factory, (db, upgradedFrom) => new SaveRepository(db, upgradedFrom),
      onSuperseded, onUpgradeFailure);
  }

  close(): void { this.database.close(); }

  /** Called under the workflow lock. Read the live draft and its local witness together. */
  async prepareWorldview(draft: TurnDraft, resume: boolean, expectedInstance?: string | null, pending?: StoryWorldview): Promise<StoryWorldview> {
    const hash = resume ? await storySourceHash(draft) : undefined;
    const scope = await transaction(this.database, ['saves','drafts','saveControls'], resume ? 'readonly' : 'readwrite', async tx => {
      const state = readState(await request(tx.objectStore('saves').get(draft.saveId)),draft.saveId);
      const current = TurnDraftSchema.parse(await request(tx.objectStore('drafts').get(draft.saveId)));
      requireData(state.revision === draft.baseSaveRevision && fingerprint(current) === fingerprint(draft),
        'DRAFT_CONFLICT', '草稿或存档已变化，请重新读取。');
      let control = await readControl(tx,draft.saveId);
      const instance = controlInstance(control);
      requireData(expectedInstance === undefined || expectedInstance === instance, 'DRAFT_CONFLICT',replacedMessage);
      if (resume && (!control?.storyOrigin || control.storyOrigin.owner !== this.database.name || control.storyOrigin.instance !== instance || control.storyOrigin.sourceHash !== hash))
        throw missingWorldview();
      if (!control) { control = newSaveControl(draft.saveId); await writeControl(tx, control); }
      return { saveId:draft.saveId, instance, epoch:control.epoch, origin:control.storyOrigin, edition:control.officialEdition };
    });
    // A preference change affects fresh captures only. It never invalidates a bound Story or retry.
    const { origin, edition, ...identity } = scope;
    const owner = this.database.name;
    const basis = { ...identity, owner, turnId: draft.turnId, baseRevision: draft.baseSaveRevision,
      draftRevision: draft.draftRevision, storyRevision: draft.storyRevision };
    // A failed replacement leaves the published candidate and its origin intact. Its retry can
    // reuse only the uncommitted snapshot belonging to this same live draft and save instance.
    if (pending) {
      requireData(!resume && this.pendingWorldviews.get(pending) === fingerprint(draft) && Object.entries(basis).every(([key, value]) => pending[key as keyof typeof basis] === value),
        'DRAFT_CONFLICT', '重试来源已变化，请重新读取存档。');
      const worldview = await restoreWorldview(draft.saveId, owner, pending.generation, pending.worldviewHash);
      const retry = Object.freeze({ ...basis, generation: pending.generation, worldviewHash: pending.worldviewHash, worldview });
      this.pendingWorldviews.set(retry, fingerprint(draft));
      return retry;
    }
    if (resume) {
      if (!origin) throw missingWorldview();
      const worldview = await restoreWorldview(draft.saveId, owner, origin.generation, origin.worldviewHash);
      return { ...basis, worldview, generation: origin.generation, worldviewHash: origin.worldviewHash };
    }
    const generation = crypto.randomUUID();
    const worldview = await withWorldbookLibrary(lib =>
      lib.captureWorldview(draft.saveId, owner, generation, origin?.generation, edition ?? 'v2'));
    const issued = Object.freeze({ ...basis, generation, worldview, worldviewHash: await worldviewDigest(worldview) });
    if (draft.stageStatus.story === 'ready' && draft.story) this.pendingWorldviews.set(issued, fingerprint(draft));
    return issued;
  }

  // Cleanup follows a successful formal CAS while its save lock is still held. If the library
  // is unavailable, a future capture compacts this namespace; correctness only relies on the witness.
  private async retireWorldviews(saveId: string) {
    await withWorldbookLibrary(lib => lib.forgetWorldviews(saveId,this.database.name)).catch(() => {});
  }

  /** Management CAS is separate from narrative revision: retain the entire draft,
   * increment its CAS revision, and invalidate pre-management summary/phase responses. */
  /** expectedInstance：载入时拿到的实例身份（原存档省略或 null）；存档被导入替换后，旧页面的管理操作一律拒绝。 */
  loadVariableSnapshot(saveId: string): Promise<VariableSnapshot> {
    return managementOperations.loadVariableSnapshot(this.database, saveId);
  }

  async savePlayerVariables(expected: VariableSnapshot, edited: unknown, known?: KnownChild, signal?: AbortSignal): Promise<VariableSnapshot> {
    return managementOperations.savePlayerVariables(this.database, expected, edited, known, signal);
  }

  /** The shop workflow holds the same per-save lock as turns. Check the captured view again in the write transaction. */
  async updateSystemShop(basis: SystemShopBasis, action: SystemShopAction, operationId: string) {
    return managementOperations.updateSystemShop(this.database, basis, action, operationId);
  }

  async removeListEntry(expected: Pick<VariableSnapshot, 'state' | 'draft' | 'instance'>, target: ListRemoval) {
    return managementOperations.removeSaveListEntry(this.database, expected, target);
  }

  async setNpcImportance(input: {saveId:string;expectedRevision:number;expectedManagementRevision:number;
    expectedDraftRevision?:number;expectedTurnId?:string;npcId:string;identityKey:string;choice:'ordinary'|'special';operationId:string;
    expectedInstance?:string|null}) {
    return managementOperations.setSaveNpcImportance(this.database, input);
  }

  async setOpeningTimeZone(expected: VariableSnapshot, timeZone: string): Promise<VariableSnapshot> {
    return managementOperations.setOpeningTimeZone(this.database, expected, timeZone);
  }

  /** 只在开局已结算、下一回合尚未开始时变更档案对象。沿用人物管理版本，使旧页面的选择失效。 */
  async setManualPartner(expected: Pick<VariableSnapshot, 'state' | 'draft' | 'instance'>, target: PartnerRef | null) {
    return managementOperations.setManualPartner(this.database, expected, target);
  }

  /** 修改本存档的私密偏好，保留正文和不受影响的候选，推进草稿版本以免并发覆盖。 */
  async setHaremGenderPreference(input: { saveId: string; expectedRevision: number; expectedDraftRevision?: number; expectedTurnId?: string; preference: 'female' | 'male' | 'any'; expectedInstance?: string | null }) {
    return managementOperations.setHaremGenderPreference(this.database, input);
  }

  async undoStatus(saveId: string): Promise<UndoStatus> {
    return undoOperations.undoStatus(this.database, saveId);
  }

  async recentStoryActions(expected: GameState, windowSize: number): Promise<Record<string, string>> {
    return undoOperations.recentStoryActions(this.database, expected, windowSize);
  }

  async turnComparison(expected:GameState):Promise<TurnComparison>{
    return undoOperations.turnComparison(this.database, expected);
  }

  async saveUndoInput(expected: TurnDraft, input: string): Promise<void> {
    return undoOperations.saveUndoInput(this.database, expected, input);
  }

  async undoTurn(input: TurnUndoRequest): Promise<TurnUndoResult> {
    return undoOperations.undoTurn(this.database, input);
  }

  /** Workflow data is read on demand and stays outside the gameplay snapshot. */
  async loadWorkflowInspection(saveId: string, expected?: { instance: string | null; revision: number; draftRevision?: number }): Promise<WorkflowInspection> {
    IdSchema.parse(saveId);
    return inspectionTransaction(this.database, ['saves', 'drafts', 'saveControls', workflowInspectionStore], 'readonly', async tx => {
      const inspection = await readWorkflowInspection(tx, saveId, expected ? expected.draftRevision ?? null : undefined);
      if (!inspection.draft && !inspection.turns.length) return inspection;
      const raw: unknown = await request(tx.objectStore('saves').get(saveId));
      if (raw === undefined) return { turns: [] };
      const state = readState(raw, saveId);
      if (expected && (expected.revision !== state.revision || expected.instance !== await storedInstance(tx, saveId))) return { turns: [] };
      return { ...inspection, turns: retainedTurnInspections(state, inspection) };
    });
  }

  /** View eligibility without initializing the timeline when opening a save. */
  async loadMemoryStatus(saveId: string): Promise<{ state: GameState; paused: boolean }> {
    return memoryOperations.loadMemoryStatus(this.database, saveId);
  }

  /** Capture state and the timeline token together BEFORE starting a summary request. */
  async loadMemoryContext(saveId: string): Promise<{ state: GameState; lineage: MemoryLineage; paused: boolean }> {
    return memoryOperations.loadMemoryContext(this.database, saveId);
  }

  async checkMemoryLineage(lineage: MemoryLineage): Promise<void> {
    return memoryOperations.checkMemoryLineage(this.database, lineage);
  }

  async create(state: GameState, explicitEdition?: OfficialEdition): Promise<GameState> {
    return createSave(this.database, state, explicitEdition);
  }

  async readOfficialEdition(saveId: string, instance?: string | null): Promise<OfficialEdition> {
    IdSchema.parse(saveId);
    return transaction(this.database, ['saves', 'saveControls'], 'readonly', async tx => {
      requireData(await request(tx.objectStore('saves').getKey(saveId)) !== undefined, 'NOT_FOUND', '存档不存在');
      const control = await readControl(tx, saveId);
      requireData(instance === undefined || instance === controlInstance(control), 'DRAFT_CONFLICT', replacedMessage);
      return control?.officialEdition ?? 'v2';
    });
  }

  /** Describe the exact saved draft binding without capturing or opening a book library. */
  async readWorldbookBinding(saveId: string, instance: string | null, draft?: TurnDraft) {
    const sourceHash = draft && await storySourceHash(draft);
    return transaction(this.database, ['saves', 'drafts', 'saveControls'], 'readonly', async tx => {
      requireData(await request(tx.objectStore('saves').getKey(saveId)) !== undefined, 'NOT_FOUND', '存档不存在');
      const control = await readControl(tx, saveId);
      requireData(instance === controlInstance(control), 'DRAFT_CONFLICT', replacedMessage);
      const current = await request(tx.objectStore('drafts').get(saveId));
      const origin = control?.storyOrigin;
      const frozen = sourceHash && origin && origin.sourceHash === sourceHash && origin.instance === instance &&
        origin.owner === this.database.name && fingerprint(TurnDraftSchema.safeParse(current).data) === fingerprint(draft)
        ? origin : undefined;
      return { edition: control?.officialEdition ?? 'v2' as const, frozen };
    });
  }

  /** Serialized with publication by IndexedDB, without acquiring or interrupting the generation lock. */
  async setOfficialEdition(saveId: string, instance: string | null | undefined, expected: OfficialEdition, edition: OfficialEdition): Promise<void> {
    IdSchema.parse(saveId);
    return transaction(this.database, ['saves', 'saveControls'], 'readwrite', async tx => {
      requireData(await request(tx.objectStore('saves').getKey(saveId)) !== undefined, 'NOT_FOUND', '存档不存在');
      const control = await readControl(tx, saveId);
      requireData((instance ?? null) === controlInstance(control), 'DRAFT_CONFLICT', replacedMessage);
      requireData((control?.officialEdition ?? 'v2') === expected, 'DRAFT_CONFLICT', '这份存档的官方世界书版本已变化，请刷新后重新选择。');
      if (edition !== expected)
        await writeControl(tx, { ...(control ?? newSaveControl(saveId)), officialEdition: edition });
    });
  }

  async load(saveId: string): Promise<GameState> {
    return loadSave(this.database, saveId);
  }

  /** instance：导入备份后的实例身份（原存档省略），供删除、人物管理等手动操作作为依据传回。 */
  async loadGame(saveId: string): Promise<{ state: GameState; draft?: TurnDraft; instance?: string }> {
    return loadSaveGame(this.database, saveId);
  }

  async saveMemoryCompression(batch: CompressionBatch, output: z.infer<typeof MemoryEntrySchema>, lineage: MemoryLineage, signal?: AbortSignal): Promise<GameState> {
    return memoryOperations.saveMemoryCompression(this.database, batch, output, lineage, signal);
  }

  async saveNpcSummary(batch: NpcMemoryBatch, output: z.infer<typeof NpcSummarySchema>[], lineage: MemoryLineage, signal?: AbortSignal): Promise<GameState> {
    return memoryOperations.saveNpcSummary(this.database, batch, output, lineage, signal);
  }

  async list(): Promise<SaveSummary[]> {
    return listSaves(this.database);
  }

  async exportRaw(storageKey: IDBValidKey): Promise<RawSaveExport> {
    return exportRawSave(this.database, storageKey);
  }

  /** 备份导出：只读可读取的存档，迁移到当前版本；草稿不合法或过期就跳过，不影响导出。 */
  async exportBackup(saveIds: readonly string[], includeImages=true): Promise<BackupEntry[]> {
    requireData(saveIds.length > 0, 'INVALID_KEY', '未选择存档');
    for (const saveId of saveIds) IdSchema.parse(saveId);
    return inspectionTransaction(this.database, ['saves', 'drafts', 'saveControls', workflowInspectionStore, ...theaterStores, theaterVersionStore,...imageStores], 'readonly', async (tx) => {
      const entries: BackupEntry[] = [];
      let remainingBytes = maxBackupBytes;
      for (const saveId of saveIds) {
        const state = readState(await request(tx.objectStore('saves').get(saveId)), saveId);
        const { draft } = compatibleDraft(state, await request(tx.objectStore('drafts').get(saveId)), true);
        const officialEdition = storedEdition(await request(tx.objectStore('saveControls').get(saveId)));
        const theaterVersion = await request<string | undefined>(tx.objectStore(theaterVersionStore).get(saveId));
        const images = includeImages ? await exportImages(tx, state, remainingBytes) : undefined;
        if (images) remainingBytes -= images.files.reduce((sum, file) => sum + file.data.length, 0);
        const imageSources = images ? await exportImageSources(tx, saveId) : undefined;
        const imageVersion=images?await request<string>(tx.objectStore('imageVersions').get(saveId)):undefined;
        const inspection = matchInspection(state, draft, await readWorkflowInspection(tx, saveId));
        entries.push({ ...(inspection.draft || inspection.turns.length ? { inspection } : {}),
          ...(officialEdition ? { officialEdition } : {}),
          ...(images?{images,imageVersion}:{}),
          ...(imageSources ? { imageSources } : {}),
          summary: backupSummary(state), state, ...(draft ? { draft } : {}),
          theaters: await exportTheaters(tx, saveId), ...(theaterVersion ? { theaterVersion } : {}) });
      }
      return entries;
    });
  }

  /** 在同一只读事务中取得本机快照，返回比较结果和一次性导入凭据。 */
  async compareBackup(entry: BackupSource): Promise<BackupComparison> {
    return backupComparison.compareBackup(this, this.database, entry);
  }

  /**
   * 备份导入。必须带上 compareBackup 给出的凭据；凭据一次有效。
   * 本机已有记录（包括无法读取的记录）时还必须显式 overwrite: true。
   * 同页有阶段会话或其他标签持有工作流锁时拒绝；写事务内先重新读取本机全部相关原始记录，
   * 与确认时逐项比较，完全一致才清理并写入，任一变化即以 IMPORT_CONFLICT 拒绝、什么都不改。
   * 导入的草稿递增 draftRevision（与 NPC 管理相同），使此前发出的阶段响应不能再写入。
   * 写入新的实例身份，旧页面凭旧身份发起的删除与人物管理随之失效。
   */
  async importBackup(entry: BackupSource, confirmation: BackupImportConfirmation,
    options: { overwrite?: boolean } = {}): Promise<GameState> {
    return (await this.importBackupWithVersion(entry, confirmation, options)).state;
  }

  async importBackupWithVersion(entry: BackupSource, confirmation: BackupImportConfirmation,
    options: { overwrite?: boolean } = {}): Promise<{ state: GameState; theaterVersion?: string; imageVersion?: string }> {
    const prepared = backupComparison.prepareImport(this, entry, confirmation, options);
    return importPreparedBackup(this.database, prepared, deleteRecords, saveId => this.retireWorldviews(saveId));
  }

  // Explicit recovery action, separate from the revision-checked normal delete path.
  // Recheck within the write transaction: never delete a record that has become readable.
  async deleteUnreadable(storageKey: IDBValidKey, signal?: AbortSignal): Promise<void> {
    return deleteUnreadableSave(this.database, storageKey, signal);
  }

  // M1 独立领域命令兼容入口；完整回合必须走 commitTurn，不拼接 save/saveDraft。
  async save(saveId: string, expectedRevision: number, turnId: string,
    commands: readonly DomainCommand[]): Promise<GameState> {
    return saveCommands(this.database, saveId, expectedRevision, turnId, commands);
  }

  // 完整回合唯一入口；摘要计算在事务外，事务中只等待同一 IDB 的请求。
  async commitTurn(input: TurnSubmission, expectedInstance?: string | null, diaryReferenceTurns?: number): Promise<TurnCommitResult> {
    const submitted = TurnSubmissionSchema.parse(input);
    const parsed = { ...submitted, draft: draftForStorage(submitted.draft) };
    const session = reserveStageSession(parsed.draft.saveId);
    try {
      return await withBrowserLock(parsed.draft.saveId, async () => {
        const digest = await crypto.subtle.digest(
          'SHA-256',
          new TextEncoder().encode(fingerprint(Object.hasOwn(input.draft, 'useEntityStage') ? parsed :
            { ...parsed, draft: input.draft })), // Compare pre-upgrade replays against their original receipt.
        );
        const requestHash = Array.from(new Uint8Array(digest), (byte) =>
          byte.toString(16).padStart(2, '0'),
        ).join('');
        const sourceHash = await storySourceHash(parsed.draft);
        // Receipt replays never need a retired world's snapshot. Recheck the witness inside the write transaction.
        const origin = await transaction(this.database,['turnReceipts','saveControls'],'readonly',async tx => {
          if (await request(tx.objectStore('turnReceipts').get([parsed.draft.saveId,parsed.draft.turnId]))) return;
          return (await readControl(tx,parsed.draft.saveId))?.storyOrigin;
        });
        if (origin && origin.sourceHash === sourceHash)
          await restoreWorldview(parsed.draft.saveId,origin.owner,origin.generation,origin.worldviewHash);
        const nextTurnId = `turn-${crypto.randomUUID()}`;
        const commit = (quotaFallback: boolean, omitDiary = false) => inspectionTransaction(
          this.database,
          workflowTimelineStores,
          'readwrite',
          async (tx) => {
            session.check();
            const saves = tx.objectStore('saves'),
              drafts = tx.objectStore('drafts'),
              receipts = tx.objectStore('turnReceipts');
            const state = await readStoredState(tx, parsed.draft.saveId);
            const rawDraft: unknown = await request(drafts.get(parsed.draft.saveId));
            const current = TurnDraftSchema.parse(rawDraft);
            if (expectedInstance !== undefined)
              requireData(await storedInstance(tx,state.saveId) === expectedInstance,'DRAFT_CONFLICT',replacedMessage);
            const prior: unknown = await request(receipts.get([state.saveId, parsed.draft.turnId]));
            if (prior !== undefined) {
              const receipt = ReceiptSchema.parse(prior);
              requireData(
                receipt.requestHash === requestHash,
                'TURN_CONFLICT',
                '相同回合的提交内容不同',
              );
              requireData(
                state.journal.some(
                  (entry) => entry.turnId === receipt.turnId && entry.revision === receipt.revision,
                ) &&
                  (current.turnId === receipt.nextTurnId || state.journal.some((entry) => entry.turnId === receipt.nextTurnId)) &&
                  current.saveId === state.saveId &&
                  current.baseSaveRevision === state.revision &&
                  !state.journal.some((entry) => entry.turnId === current.turnId),
                'CORRUPT_RECEIPT',
                '提交回执与存档不一致',
              );
              return { state, draft: current, replayed: true };
            }
            requireData(
              current.saveId === state.saveId && fingerprint(current) === fingerprint(parsed.draft),
              'DRAFT_CONFLICT',
              '草稿已变化，请重新读取',
            );
            requireData(
              state.revision === current.baseSaveRevision,
              'REVISION_CONFLICT',
              '正式版本已改变',
            );
            const inspection = await readWorkflowInspection(tx, state.saveId);
            let next: GameState;
            try {
              validateTurnCandidates(state, current);
            } catch (error) {
              attachFailureDiagnostic(error, { phase: 'commit_validation' });
              throw error;
            }
            const control = await readControl(tx, state.saveId);
            if (!origin || origin.owner !== this.database.name || !control?.storyOrigin || controlInstance(control) !== origin.instance ||
                fingerprint(control.storyOrigin) !== fingerprint(origin) || origin.sourceHash !== sourceHash)
              throw missingWorldview();
            try {
              next = settleTurn(state, inspectDraft(current, inspection.draft), new Date().toISOString());
            } catch (error) {
              attachFailureDiagnostic(error, { phase: 'commit_validation' });
              throw error;
            }
            requireData(!next.journal.some((entry) => entry.turnId === nextTurnId), 'DUPLICATE_TURN', '下一回合 ID 重复');
            const draft = createTurnDraft(
              state.saveId,
              next.revision,
              nextTurnId,
              'regular',
              parsed.nextAction,
              parsed.useVariableStage,
              parsed.useWorldStage, parsed.useEntityStage ?? current.useEntityStage,
            );
            if (current.momentPending?.length) {
              const carry = historicalPerspective(state, current) ? current.momentPending
                : partitionMomentActions(state, current.momentPending).unavailable;
              if (carry.length) draft.momentPending = carry;
            }
            const receipt = ReceiptSchema.parse({
              saveId: state.saveId,
              turnId: current.turnId,
              requestHash,
              revision: next.revision,
              nextTurnId,
            });
            // The task and receipt commit together. No model calls or credentials inside this transaction.
            const suggestion = current.useWorldStage && current.world?.result.diaryRequest;
            if (!omitDiary && suggestion && !historicalPerspective(state, current)) {
              const job = makeDiaryTask(next, controlInstance(control), control.diaryJobs ?? [], suggestion, true, diaryReferenceTurns);
              if (job) (control.diaryJobs ??= []).push(job);
            }
            await recordUndo(tx, state, current, quotaFallback, control);
            await recordTurnInspection(tx, next, inspection);
            next = stateForStorage(next);
            await request(saves.put(next));
            await request(drafts.put(draft));
            await request(receipts.add(receipt));
            return { state: next, draft, replayed: false, ...(omitDiary ? { diarySkipped: true as const } : {}) };
          },
        );
        let result: TurnCommitResult;
        try { result = await commit(false); } catch (error) {
          if (!(error instanceof DOMException) || error.name !== 'QuotaExceededError') throw error;
          // The entire first transaction aborted. Revalidate everything, keep the formal
          // save first, and explicitly record that this turn has no undo point. No AI retry.
          try { result = await commit(true); } catch (retryError) {
            // Keep the task if dropping the undo snapshot was enough. Gameplay still wins if both cannot fit.
            if (!(retryError instanceof DOMException) || retryError.name !== 'QuotaExceededError' ||
                !parsed.draft.world?.result.diaryRequest) throw retryError;
            result = await commit(true, true);
          }
        }
        if (!result.replayed) await this.retireWorldviews(parsed.draft.saveId);
        return result;
      });
    } finally {
      session.release();
    }
  }

  /** expectedInstance：列表摘要里的 instance（原存档为 null）。存档被导入替换后，旧列表即使版本号相同也不能删除。 */
  async delete(saveId: string, expectedRevision: number, expectedInstance: string | null = null, expectedManagementRevision = 0, signal?: AbortSignal): Promise<void> {
    return deleteSave(this.database, saveId, expectedRevision, expectedInstance, expectedManagementRevision, signal);
  }

  /** Called under the same execution lock as Story. The IDB CAS also rejects a replaced save or stale reply. */
  async appendPhoneExchange(state: GameState, basedOn: TurnDraft | undefined, instance: string | null, value: PhoneOperation, signal: AbortSignal) {
    const exchange = PhoneOperation.parse(value);
    return inspectionTransaction(this.database, ['saves','drafts','saveControls', workflowInspectionStore], 'readwrite', async tx => {
      const current = await readStoredState(tx, state.saveId);
      const store = tx.objectStore('drafts');
      const raw = await request(store.get(state.saveId));
      const draft = raw === undefined ? undefined : TurnDraftSchema.parse(raw);
      requireData(await storedInstance(tx,state.saveId) === instance && current.revision === state.revision &&
        current.npcManagementRevision === state.npcManagementRevision && fingerprint(draft) === fingerprint(basedOn),
        'DRAFT_CONFLICT','存档或待结算聊天已变化，请重新读取');
      const contacts = isPrivate(exchange) ? [exchange.reply.npcId]
        : 'invitees' in exchange.action ? exchange.action.invitees : [];
      requireData(current.turnNumber > 0 && (!draft || awaitingPlayerAction(current,draft)) &&
        contacts.every(id => !isProtagonistOnly(current.npc[id]) && current.npc[id]?.phoneContact?.status === 'known') &&
        exchange.baseTurnId === current.journal.at(-1)?.turnId && Date.parse(exchange.at) === Date.parse(current.worldClock),
        'PHONE_TARGET','当前回合或号码不能发送消息');
      const next = TurnDraftSchema.parse({ ...(draft ?? createTurnDraft(state.saveId,state.revision,'turn-'+crypto.randomUUID(),'regular','')),
        draftRevision:(draft?.draftRevision ?? 0)+1, phonePending:[...(draft?.phonePending ?? []),exchange] });
      validatePendingChat(current,next);
      return persistDraft(tx, next);
    }, signal);
  }

  async changeMoment(state: GameState, basedOn: TurnDraft | undefined, instance: string | null, value: MomentEditInput) {
    const edit = MomentEdit.parse(value);
    const session = reserveStageSession(state.saveId);
    try {
      return await withBrowserLock(state.saveId, () => inspectionTransaction(this.database, ['saves', 'drafts', 'saveControls', workflowInspectionStore], 'readwrite', async tx => {
        session.check();
        const current = await readStoredState(tx, state.saveId);
        const store = tx.objectStore('drafts'), raw = await request(store.get(state.saveId));
        const draft = raw === undefined ? undefined : TurnDraftSchema.parse(raw);
        requireData(await storedInstance(tx, state.saveId) === instance && current.revision === state.revision
          && current.phone.momentEditVersion === state.phone.momentEditVersion
          && fingerprint(draft) === fingerprint(basedOn), 'DRAFT_CONFLICT', '存档已变化，请重新读取后再试');
        requireData(current.turnNumber > 0 && (!draft || awaitingPlayerAction(current, draft)), 'STORY_BUSY', '请在回合之间管理朋友圈');
        const next = { ...(draft ?? createTurnDraft(state.saveId, state.revision, 'turn-' + crypto.randomUUID(), 'regular', '')),
          draftRevision: (draft?.draftRevision ?? 0) + 1 };
        if (edit.kind === 'delete') {
          const target = current.phone.moments?.find(post => post.id === edit.id);
          requireData(target?.author.kind === 'protagonist', 'MOMENT_PERMISSION', '只能删除自己的朋友圈');
          current.phone.moments = current.phone.moments?.filter(post => post.id !== edit.id);
          current.phone.momentEditVersion = crypto.randomUUID();
          current.updatedAt = new Date().toISOString();
          await request(tx.objectStore('saves').put(GameStateSchema.parse(current)));
        } else {
          const pending = editMomentActions(current, draft?.momentPending ?? [], edit);
          if (pending.length) next.momentPending = pending;
          else delete next.momentPending;
        }
        const saved = TurnDraftSchema.parse(next);
        return { state: current, draft: await persistDraft(tx, saved), replayed: true };
      }), { required: true });
    } finally { session.release(); }
  }

  // 唯一允许绑定行动的入口：空待输入草稿，或正文失败/取消且尚无任何候选的已绑定草稿（重新绑定为全新草稿）。
  // 输入绑定后仍不可由saveDraft改写；不提升正式revision。
  async bindTurnAction(expected: TurnDraft, action: string, useVariableStage: boolean, useWorldStage: boolean, useEntityStage = expected.useEntityStage, expectedInstance?: string | null): Promise<TurnDraft> {
    return draftOperations.bindTurnAction(this.database, expected, action, useVariableStage, useWorldStage, useEntityStage, expectedInstance);
  }

  private async oracleSnapshot(tx: IDBTransaction, saveId: string) {
    readState(await request(tx.objectStore('saves').get(saveId)), saveId);
    let control = await readControl(tx, saveId);
    if (!control) {
      control = newSaveControl(saveId);
      await writeControl(tx, control);
    }
    return { ...await readSheet(tx, saveId), instance: controlInstance(control), epoch: control.epoch };
  }

  async readOracleNote(saveId: string) {
    return transaction(this.database, ['saves', 'saveControls', oracleStore], 'readwrite', tx => this.oracleSnapshot(tx, saveId));
  }

  private async editOracleNote(saveId: string, expected: OracleEditBasis, edit: (current: Awaited<ReturnType<typeof readSheet>>) => void) {
    return transaction(this.database, ['saves', 'saveControls', oracleStore], 'readwrite', async tx => {
      const { instance, epoch, ...sheet } = await this.oracleSnapshot(tx, saveId);
      requireData(sheet.saveId === expected.saveId && instance === expected.instance && epoch === expected.epoch && sheet.version === expected.version,
        'REVISION_CONFLICT', '存档、纸条或历史已变化，请重新打开控制台后编辑。');
      edit(sheet);
      return { ...await writeSheet(tx, sheet), instance, epoch };
    });
  }

  async writeOracleNote(saveId: string, expected: OracleEditBasis, text: string, once: boolean) {
    return this.editOracleNote(saveId, expected, sheet => {
      sheet.note = text.trim() ? { id: crypto.randomUUID(), text, once } : null;
      sheet.history = rememberPaper(sheet.history, text);
    });
  }

  async clearOracleNote(saveId: string, expected: OracleEditBasis, editorText: string) {
    return this.editOracleNote(saveId, expected, sheet => {
      sheet.note = null;
      sheet.history = rememberPaper(sheet.history, editorText);
    });
  }

  async clearOracleHistory(saveId: string, expected: OracleEditBasis) {
    return this.editOracleNote(saveId, expected, sheet => { sheet.history = []; });
  }

  // StoryStage holds the browser execution lock. This transaction only replaces the
  // selected draft after the full CAS and eligibility check, and never writes GameState.
  async saveRecoveredStory(basedOn: TurnDraft, story: NonNullable<TurnDraft['story']>,
    selection: LegacyNotificationSelection, signal?: AbortSignal, lease?: StoryWorldview, writing?: TurnDraft['storyWriting'], deliveredNoteId?: string): Promise<TurnDraft> {
    return draftOperations.saveRecoveredStory(this.database, basedOn, story, selection, signal, lease, writing, deliveredNoteId);
  }

  /**
   * basedOn：调用方据以构造 next 的草稿。提供时要求库中草稿与它逐项相同，
   * 不只看 draftRevision 数字，防止时间线被替换（如导入备份）后迟到的旧响应恰好对上版本号。
   */
  async saveDraft(draft: TurnDraft, expectedDraftRevision: number | null, signal?: AbortSignal, basedOn?: TurnDraft, lease?: StoryWorldview, deliveredNoteId?: string): Promise<TurnDraft> {
    return draftOperations.saveDraft(this.database, draft, expectedDraftRevision, signal, basedOn, lease, deliveredNoteId);
  }

  async loadDraft(saveId: string): Promise<TurnDraft | undefined> {
    return draftOperations.loadDraft(this.database, saveId);
  }

  async deleteDraft(saveId: string, expectedDraftRevision: number, expected?: TurnDraft, instance?: string | null): Promise<void> {
    return draftOperations.deleteDraft(this.database, saveId, expectedDraftRevision, expected, instance);
  }
}
