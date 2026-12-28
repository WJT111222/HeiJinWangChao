import { z } from 'zod';
import { fingerprint } from '../../domain/commands';
import { CountSchema, DataError, IdSchema, requireData } from '../../domain/common';
import { createTurnDraft, rerollStory, TurnDraftSchema, validateDraftUpdate, type TurnDraft } from '../../domain/drafts';
import type { LegacyNotificationSelection } from '../../domain/events/legacyNotification';
import { authorizeLegacyNotificationRecovery, validateRecoveredStory } from '../../domain/legacyNotificationRecovery';
import { freezeChat } from '../../domain/phoneChat';
import { assertRelationshipCommands } from '../../domain/pureLove/validation';
import { awaitingPlayerAction, rebindableAfterStoryStop } from '../../domain/turnCommit';
import { draftForStorage } from '../../domain/updateInspection';
import { reserveStageSession, withBrowserLock } from '../../workflows/stageGuard';
import { missingWorldview, restoreWorldview, storySourceHash, type StoryWorldview } from '../worldbook/mainWorldview';
import { request, transaction } from './idb';
import { consumeOracleNote, oracleStore } from './oracleNotes';
import { readStoredState, replacedMessage, storedInstance } from './saveLifecycle';
import { advanceSaveEpoch, controlInstance, newSaveControl, readControl, writeControl } from './turnUndo';
import { clearDraftInspection, inspectionTransaction, persistDraft, workflowInspectionStore } from './updateInspection';

async function checkStoryLease(tx: IDBTransaction, saveId: string, lease: StoryWorldview) {
  const control = await readControl(tx, saveId);
  requireData(control && lease.saveId === saveId && lease.instance === controlInstance(control) && lease.epoch === control.epoch,
    'DRAFT_CONFLICT', '正文请求所属存档实例已经变化，请重新读取。');
  return control;
}

// 附属库读取和异步摘要必须在主库写事务之前完成。
async function checkStoryPublication(base: TurnDraft, next: TurnDraft, lease: StoryWorldview) {
  requireData(base.saveId === lease.saveId && base.turnId === lease.turnId && base.baseSaveRevision === lease.baseRevision &&
    base.storyRevision === lease.storyRevision && base.draftRevision === lease.draftRevision,
    'DRAFT_CONFLICT', '正文生成依据与草稿不符，请重新读取。');
  await restoreWorldview(base.saveId,lease.owner,lease.generation,lease.worldviewHash);
  return storySourceHash(next);
}

async function publishStoryOrigin(tx: IDBTransaction, saveId: string, lease: StoryWorldview, sourceHash: string, deliveredNoteId?: string) {
  const control = await checkStoryLease(tx, saveId, lease);
  if (deliveredNoteId) await consumeOracleNote(tx, saveId, deliveredNoteId);
  control.storyOrigin = { owner:lease.owner, generation:lease.generation, instance:lease.instance, worldviewHash:lease.worldviewHash, sourceHash };
  await writeControl(tx,control);
}

export async function bindTurnAction(database: IDBDatabase, expected: TurnDraft, action: string,
  useVariableStage: boolean, useWorldStage: boolean, useEntityStage: boolean, expectedInstance?: string | null): Promise<TurnDraft> {
  const snapshot = TurnDraftSchema.parse(expected), userInput = z.string().trim().min(1).max(100000).parse(action);
  const session = reserveStageSession(snapshot.saveId);
  try {
    return await withBrowserLock(snapshot.saveId, () => inspectionTransaction(database, ['saves', 'drafts', 'saveControls', workflowInspectionStore], 'readwrite', async tx => {
      session.check();
      const state = await readStoredState(tx, snapshot.saveId);
      const store = tx.objectStore('drafts'), current = TurnDraftSchema.parse(await request(store.get(snapshot.saveId)));
      requireData(fingerprint(current) === fingerprint(snapshot), 'DRAFT_CONFLICT', '行动草稿已被其他操作更新');
      if (expectedInstance !== undefined) requireData(await storedInstance(tx,state.saveId) === expectedInstance,'DRAFT_CONFLICT',replacedMessage);
      requireData(awaitingPlayerAction(state, current) || rebindableAfterStoryStop(state, current), 'DRAFT_CONFLICT', '只能为未生成的待输入回合绑定行动');
      const next = TurnDraftSchema.parse({
        ...createTurnDraft(current.saveId, state.revision, current.turnId, 'regular', userInput, useVariableStage, useWorldStage, useEntityStage),
        ...(current.phonePending?.length ? { phonePending: current.phonePending, phoneFreeze: freezeChat(current.phonePending) } : {}),
        momentPending: current.momentPending, draftRevision: current.draftRevision + 1
      });
      const control = await readControl(tx, state.saveId) ?? newSaveControl(state.saveId);
      control.input = ''; control.memoryPaused = false; delete control.lastUndo; delete control.storyOrigin;
      await writeControl(tx, control);
      return persistDraft(tx, next);
    }), { required: true });
  } finally { session.release(); }
}

export async function saveRecoveredStory(database: IDBDatabase, basedOn: TurnDraft, story: NonNullable<TurnDraft['story']>,
  selection: LegacyNotificationSelection, signal?: AbortSignal, lease?: StoryWorldview, writing?: TurnDraft['storyWriting'], deliveredNoteId?: string): Promise<TurnDraft> {
  const base = TurnDraftSchema.parse(basedOn);
  const hash = lease && await checkStoryPublication(base,rerollStory(base,story,writing),lease);
  return inspectionTransaction(database, ['saves','drafts','saveControls', oracleStore, workflowInspectionStore], 'readwrite', async tx => {
    const state = await readStoredState(tx,base.saveId);
    const store = tx.objectStore('drafts');
    const current = TurnDraftSchema.parse(await request(store.get(base.saveId)));
    requireData(fingerprint(current) === fingerprint(base), 'DRAFT_CONFLICT', '草稿已被其他操作更新');
    const recovery = authorizeLegacyNotificationRecovery(state,current,selection);
    const replacement = rerollStory(current,story,writing);
    validateRecoveredStory(state,current.story!,replacement.story!,recovery);
    validateDraftUpdate(current,replacement);
    const next = TurnDraftSchema.parse({ ...replacement, legacyNotificationRecovery:recovery });
    if (lease && hash) await publishStoryOrigin(tx, base.saveId, lease, hash, deliveredNoteId);
    return persistDraft(tx, next);
  },signal);
}

export async function saveDraft(database: IDBDatabase, draft: TurnDraft, expectedDraftRevision: number | null,
  signal?: AbortSignal, basedOn?: TurnDraft, lease?: StoryWorldview, deliveredNoteId?: string): Promise<TurnDraft> {
  const next = TurnDraftSchema.parse(draft);
  const base = basedOn === undefined ? undefined : TurnDraftSchema.parse(basedOn);
  if (lease) requireData(lease.turnId === next.turnId && lease.baseRevision === next.baseSaveRevision,
    'DRAFT_CONFLICT', '请求来源与当前回合不符。');
  const publish = lease && base && (next.storyRevision !== base.storyRevision ||
    next.failures.length > base.failures.length && next.failures.at(-1)?.stage === 'story');
  const hash = publish ? await checkStoryPublication(base,next,lease) : undefined;
  return inspectionTransaction(database, ['saves', 'drafts', 'saveControls', oracleStore, workflowInspectionStore], 'readwrite', async (tx) => {
    const current = await readStoredState(tx, next.saveId);
    requireData(current.revision === next.baseSaveRevision, 'REVISION_CONFLICT', '草稿依赖的正式版本已失效');
    const store = tx.objectStore('drafts');
    const raw: unknown = await request(store.get(next.saveId));
    if (expectedDraftRevision === null) {
      requireData(raw === undefined && next.draftRevision === 0 && next.storyRevision === 0
        && next.executionRevision === 0 && next.requestedStages.length === 0
        && next.stageRequestRevisions.variables === 0 && next.stageRequestRevisions.world === 0
        && !next.story && !next.entities && !next.variables && !next.world && !next.momentPending?.length, 'DRAFT_CONFLICT', '初始草稿已存在或版本不为零');
    } else {
      const old = TurnDraftSchema.parse(raw);
      requireData(old.draftRevision === expectedDraftRevision, 'DRAFT_CONFLICT', '草稿已被其他操作更新');
      requireData(!base || fingerprint(old) === fingerprint(base), 'DRAFT_CONFLICT', '草稿已被其他操作更新');
      validateDraftUpdate(old, draftForStorage(next));
    }
    assertRelationshipCommands(current, next);
    if (lease) {
      if (hash) await publishStoryOrigin(tx, next.saveId, lease, hash,
        next.story && next.stageStatus.story === 'ready' && next.storyRevision !== base?.storyRevision ? deliveredNoteId : undefined);
      else {
        const control = await checkStoryLease(tx, next.saveId, lease);
        if (control.storyOrigin?.generation !== lease.generation || control.storyOrigin.worldviewHash !== lease.worldviewHash)
          throw missingWorldview();
      }
    }
    return persistDraft(tx, next);
  }, signal);
}

export async function loadDraft(database: IDBDatabase, saveId: string): Promise<TurnDraft | undefined> {
  IdSchema.parse(saveId);
  return transaction(database, ['drafts'], 'readonly', async (tx) => {
    const raw: unknown = await request(tx.objectStore('drafts').get(saveId));
    if (raw === undefined) return undefined;
    const parsed = TurnDraftSchema.safeParse(raw);
    if (!parsed.success || parsed.data.saveId !== saveId) throw new DataError('CORRUPT_DRAFT', '草稿数据损坏，原始数据已保留');
    // 即使正式状态已推进，仍可读取过期草稿供恢复检查，但无法再写入或提交。
    return parsed.data;
  });
}

export async function deleteDraft(database: IDBDatabase, saveId: string, expectedDraftRevision: number, expected?: TurnDraft, instance?: string | null): Promise<void> {
  IdSchema.parse(saveId); CountSchema.parse(expectedDraftRevision);
  return inspectionTransaction(database, ['drafts','saveControls', workflowInspectionStore], 'readwrite', async (tx) => {
    const store = tx.objectStore('drafts');
    const old = TurnDraftSchema.parse(await request(store.get(saveId)));
    requireData(old.draftRevision === expectedDraftRevision && (!expected || fingerprint(expected) === fingerprint(old)) &&
      (instance === undefined || await storedInstance(tx, saveId) === instance), 'DRAFT_CONFLICT', '草稿版本冲突');
    const control = await readControl(tx, saveId);
    if (control) {
      delete control.storyOrigin;
      advanceSaveEpoch(control);
      await writeControl(tx, control);
    }
    if (old.phonePending?.length || old.momentPending?.length || (expected && old.turnKind === 'regular')) {
      const reset = createTurnDraft(saveId,old.baseSaveRevision,'turn-'+crypto.randomUUID(),'regular','',old.useVariableStage,old.useWorldStage,old.useEntityStage);
      await persistDraft(tx, { ...reset, draftRevision:old.draftRevision+1, phonePending:old.phonePending, momentPending:old.momentPending });
    } else {
      await request(store.delete(saveId));
      await clearDraftInspection(tx, saveId);
    }
  });
}
