import { z } from 'zod';
import { CountSchema, DataError, IdSchema, requireData } from '../../domain/common';
import { fingerprint } from '../../domain/commands';
import { createTurnDraft, TurnDraftSchema, type TurnDraft } from '../../domain/drafts';
import { mergeMomentActions } from '../../domain/momentActions';
import { validatePendingChat } from '../../domain/phone';
import { restoreChat } from '../../domain/phoneChat';
import { assertSaveBindings } from '../../domain/playMode';
import { withoutDiaryData } from '../../domain/pureLove/diaryTask';
import type { GameState } from '../../domain/state';
import { awaitingPlayerAction } from '../../domain/turnCommit';
import { reserveStageSession, withBrowserLock } from '../../workflows/stageGuard';
import { imageTimelineChange, notifyImages } from '../images/library';
import { request, transaction } from './idb';
import { readStoredState, replacedMessage } from './saveLifecycle';
import { readState, workflowTimelineStores } from './saveReadOperations';
import { clearTurnReceipts } from './turnReceipts';
import { controlInstance, inspectUndo, readControl, readTurnComparison, restoreSnapshot, SnapshotSchema,
  writeControl, type TurnComparison, type UndoStatus } from './turnUndo';
import { inspectionTransaction, restoreTurnInspection } from './updateInspection';

export interface TurnUndoRequest {
  saveId: string;
  expectedRevision: number;
  expectedDraft?: TurnDraft;
  operationId: string;
  chatChoice?: 'keep' | 'discard';
  expectedInstance?: string | null;
  expectedManagementRevision?: number;
  signal?: AbortSignal;
}

export function undoStatus(database: IDBDatabase, saveId: string): Promise<UndoStatus> {
  IdSchema.parse(saveId);
  return transaction(database, ['saves', 'saveControls', 'turnUndo'], 'readonly', async tx =>
    inspectUndo(tx, readState(await request(tx.objectStore('saves').get(saveId)), saveId)));
}

/** The journal stores the narrative. Only verified records on its active undo suffix retain the exact action. */
export function recentStoryActions(database: IDBDatabase, expected: GameState, windowSize: number): Promise<Record<string, string>> {
  return transaction(database, ['saves', 'saveControls', 'turnUndo'], 'readonly', async tx => {
    const state = readState(await request(tx.objectStore('saves').get(expected.saveId)), expected.saveId);
    requireData(fingerprint(withoutDiaryData(state)) === fingerprint(withoutDiaryData(expected)), 'DRAFT_CONFLICT', '读取行动历史时存档已变化。');
    const control = await readControl(tx, state.saveId);
    const records = control?.records ?? [];
    const start = state.journal.length - records.length;
    const actions: Record<string, string> = Object.create(null);
    if (start < 1 || records.some((r, i) => r.turnId !== state.journal[start + i]?.turnId ||
      r.beforeTurnId !== state.journal[start + i - 1]?.turnId)) return actions;
    for (const descriptor of records.slice(-windowSize)) {
      const row = SnapshotSchema.safeParse(await request(tx.objectStore('turnUndo').get([state.saveId, descriptor.turnId])));
      if (row.success && row.data.saveId === state.saveId && row.data.turnId === descriptor.turnId &&
        row.data.beforeTurnId === descriptor.beforeTurnId) actions[descriptor.turnId] = row.data.input;
    }
    return actions;
  });
}

/** Consistent read only: use the existing migration projection, never normalize by writing.
 * IDB serializes this transaction with commits/undo; no stage session is reserved. */
export function turnComparison(database: IDBDatabase, expected: GameState): Promise<TurnComparison> {
  IdSchema.parse(expected.saveId);
  return transaction(database, ['saves', 'drafts', 'saveControls', 'turnUndo'], 'readonly', async tx => {
    const current = readState(await request(tx.objectStore('saves').get(expected.saveId)), expected.saveId);
    if (fingerprint(withoutDiaryData(current)) !== fingerprint(withoutDiaryData(expected))) return { available: false, reason: 'stale' };
    try { return await readTurnComparison(tx, current); } catch (error) {
      if (error instanceof z.ZodError || error instanceof SyntaxError || error instanceof DataError) return { available: false, reason: 'corrupt' };
      throw error;
    }
  });
}

/** Persist the editable recalled action separately from the immutable bound draft. */
export function saveUndoInput(database: IDBDatabase, expected: TurnDraft, input: string): Promise<void> {
  const value = z.string().max(100000).parse(input);
  return transaction(database, ['saves', 'drafts', 'saveControls'], 'readwrite', async tx => {
    const state = await readStoredState(tx, expected.saveId);
    const draft = TurnDraftSchema.parse(await request(tx.objectStore('drafts').get(expected.saveId)));
    requireData(fingerprint(draft) === fingerprint(expected) && awaitingPlayerAction(state, draft), 'DRAFT_CONFLICT', '输入草稿已经变化');
    const control = await readControl(tx, state.saveId);
    requireData(control?.memoryPaused, 'DRAFT_CONFLICT', '不是撤回后的待输入状态');
    control!.input = value; await writeControl(tx, control!);
  });
}

export async function undoTurn(database: IDBDatabase, input: TurnUndoRequest) {
  input.signal?.throwIfAborted();
  const { saveId, expectedRevision, operationId } = input;
  IdSchema.parse(saveId); CountSchema.parse(expectedRevision); IdSchema.parse(operationId);
  const session = reserveStageSession(saveId);
  try {
    const result = await withBrowserLock(saveId, () => inspectionTransaction(database, workflowTimelineStores, 'readwrite', async tx => {
      session.check();
      const state = await readStoredState(tx, saveId);
      const raw: unknown = await request(tx.objectStore('drafts').get(saveId));
      const draft = raw === undefined ? undefined : TurnDraftSchema.parse(raw);
      const control = await readControl(tx, saveId);
      input.signal?.throwIfAborted();
      requireData(input.expectedInstance === undefined || input.expectedInstance === controlInstance(control), 'REVISION_CONFLICT', replacedMessage);
      if (control?.lastUndo?.operationId === operationId) {
        requireData(state.revision === control.lastUndo.revision && draft?.turnId === control.lastUndo.draftTurnId,
          'REVISION_CONFLICT', '撤回结果之后已有新操作');
        return { state, draft: draft!, input: control.input, replayed: true };
      }
      requireData(state.revision === expectedRevision, 'REVISION_CONFLICT', '存档已在另一页面改变，请重新读取');
      requireData(input.expectedManagementRevision === undefined || input.expectedManagementRevision === (state.npcManagementRevision ?? 0),
        'REVISION_CONFLICT', '存档已在另一页面改变，请重新读取');
      requireData(fingerprint(draft) === fingerprint(input.expectedDraft), 'DRAFT_CONFLICT', '草稿已改变，请重新确认撤回');
      requireData(Boolean(control), 'UNDO_UNAVAILABLE', '此存档没有可靠恢复点');
      const restored = await restoreSnapshot(tx, state, control!);
      assertSaveBindings(state, restored.state);
      const next = createTurnDraft(saveId, restored.state.revision, `turn-${crypto.randomUUID()}`, 'regular', '',
        draft?.useVariableStage ?? true, draft?.useWorldStage ?? true, draft?.useEntityStage ?? true);
      const pending = restoreChat(restored.state, draft?.phonePending ?? [], input.chatChoice, restored.phonePending);
      if (pending.length) next.phonePending = pending;
      const moments = mergeMomentActions(restored.momentPending ?? [], draft?.momentPending ?? []);
      if (moments.length) next.momentPending = moments;
      validatePendingChat(restored.state, next);
      // Retire receipts from the previous branch, including a predecessor receipt
      // whose next-draft ID is now obsolete. Keep the restored appliedCommands.
      await clearTurnReceipts(tx, saveId);
      control!.lastUndo = { operationId, revision: restored.state.revision, draftTurnId: next.turnId };
      await writeControl(tx, control!);
      await request(tx.objectStore('saves').put(restored.state));
      await request(tx.objectStore('drafts').put(next));
      await restoreTurnInspection(tx, restored.state);
      return { ...restored, draft: next, replayed: false };
    }, input.signal));
    if (!result.replayed) notifyImages(imageTimelineChange);
    return result;
  } finally { session.release(); }
}
