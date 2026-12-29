import { z } from 'zod';
import { CountSchema, IdSchema, requireData } from '../../domain/common';
import { fingerprint } from '../../domain/commands';
import { TurnDraftSchema, createTurnDraft, type TurnDraft } from '../../domain/drafts';
import { partitionMomentActions } from '../../domain/momentActions';
import { makeDiaryTask } from '../../domain/pureLove/diaryTask';
import type { GameState } from '../../domain/state';
import { historicalPerspective } from '../../domain/timePreflight';
import { TurnSubmissionSchema, settleTurn, type TurnSubmission } from '../../domain/turnCommit';
import { draftForStorage, inspectDraft, stateForStorage } from '../../domain/updateInspection';
import { reserveStageSession, withBrowserLock } from '../../workflows/stageGuard';
import { attachFailureDiagnostic } from '../ai/failureDiagnostic';
import { restoreWorldview, missingWorldview, storySourceHash } from '../worldbook/mainWorldview';
import { request, transaction } from './idb';
import { readStoredState, storedInstance, replacedMessage } from './saveLifecycle';
import { workflowTimelineStores } from './saveReadOperations';
import { readControl, controlInstance, recordUndo } from './turnUndo';
import { inspectionTransaction, readWorkflowInspection, recordTurnInspection } from './updateInspection';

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

export async function commitTurn(
  database: IDBDatabase,
  validateTurnCandidates: (state: GameState, draft: TurnDraft) => void,
  retireWorldviews: (saveId: string) => Promise<void>,
  input: TurnSubmission,
  expectedInstance?: string | null,
  diaryReferenceTurns?: number,
): Promise<TurnCommitResult> {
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
      const origin = await transaction(database,['turnReceipts','saveControls'],'readonly',async tx => {
        if (await request(tx.objectStore('turnReceipts').get([parsed.draft.saveId,parsed.draft.turnId]))) return;
        return (await readControl(tx,parsed.draft.saveId))?.storyOrigin;
      });
      if (origin && origin.sourceHash === sourceHash)
        await restoreWorldview(parsed.draft.saveId,origin.owner,origin.generation,origin.worldviewHash);
      const nextTurnId = `turn-${crypto.randomUUID()}`;
      const commit = (quotaFallback: boolean, omitDiary = false) => inspectionTransaction(
        database,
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
          if (!origin || origin.owner !== database.name || !control?.storyOrigin || controlInstance(control) !== origin.instance ||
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
      if (!result.replayed) await retireWorldviews(parsed.draft.saveId);
      return result;
    });
  } finally {
    session.release();
  }
}
