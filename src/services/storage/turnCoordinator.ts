import { fingerprint } from '../../domain/commands';
import { IdSchema, requireData } from '../../domain/common';
import { TurnDraftSchema, type TurnDraft } from '../../domain/drafts';
import { TurnSubmissionSchema, type TurnSubmission } from '../../domain/turnCommit';
import { draftForStorage, type WorkflowInspection } from '../../domain/updateInspection';
import { reserveStageSession, withBrowserLock } from '../../workflows/stageGuard';
import { withWorldbookLibrary, restoreWorldview, worldviewDigest, missingWorldview, storySourceHash, type StoryWorldview } from '../worldbook/mainWorldview';
import { request, transaction } from './idb';
import { replacedMessage, storedInstance } from './saveLifecycle';
import { readState, workflowTimelineStores } from './saveReadOperations';
import { controlInstance, newSaveControl, readControl, writeControl, type SaveControl } from './turnUndo';
import { inspectionTransaction, readWorkflowInspection, retainedTurnInspections, workflowInspectionStore } from './updateInspection';

// The workflow owns generation. Storage coordinates the draft witness, commit attempts and inspection.
// Keep unpublished replacements scoped to the repository that issued them.
export async function prepareWorldview(
  database: IDBDatabase,
  pendingWorldviews: WeakMap<StoryWorldview, string>,
  newGeneration: () => string,
  draft: TurnDraft,
  resume: boolean,
  expectedInstance?: string | null,
  pending?: StoryWorldview,
): Promise<StoryWorldview> {
  const hash = resume ? await storySourceHash(draft) : undefined;
  const scope = await transaction(database, ['saves','drafts','saveControls'], resume ? 'readonly' : 'readwrite', async tx => {
    const state = readState(await request(tx.objectStore('saves').get(draft.saveId)),draft.saveId);
    const current = TurnDraftSchema.parse(await request(tx.objectStore('drafts').get(draft.saveId)));
    requireData(state.revision === draft.baseSaveRevision && fingerprint(current) === fingerprint(draft),
      'DRAFT_CONFLICT', '草稿或存档已变化，请重新读取。');
    let control = await readControl(tx,draft.saveId);
    const instance = controlInstance(control);
    requireData(expectedInstance === undefined || expectedInstance === instance, 'DRAFT_CONFLICT',replacedMessage);
    if (resume && (!control?.storyOrigin || control.storyOrigin.owner !== database.name || control.storyOrigin.instance !== instance || control.storyOrigin.sourceHash !== hash))
      throw missingWorldview();
    if (!control) { control = newSaveControl(draft.saveId); await writeControl(tx, control); }
    return { saveId:draft.saveId, instance, epoch:control.epoch, origin:control.storyOrigin, edition:control.officialEdition };
  });
  // A preference change affects fresh captures only. It never invalidates a bound Story or retry.
  const { origin, edition, ...identity } = scope;
  const owner = database.name;
  const basis = { ...identity, owner, turnId: draft.turnId, baseRevision: draft.baseSaveRevision,
    draftRevision: draft.draftRevision, storyRevision: draft.storyRevision };
  // A failed replacement leaves the published candidate and its origin intact. Its retry can
  // reuse only the uncommitted snapshot belonging to this same live draft and save instance.
  if (pending) {
    requireData(!resume && pendingWorldviews.get(pending) === fingerprint(draft) && Object.entries(basis).every(([key, value]) => pending[key as keyof typeof basis] === value),
      'DRAFT_CONFLICT', '重试来源已变化，请重新读取存档。');
    const worldview = await restoreWorldview(draft.saveId, owner, pending.generation, pending.worldviewHash);
    const retry = Object.freeze({ ...basis, generation: pending.generation, worldviewHash: pending.worldviewHash, worldview });
    pendingWorldviews.set(retry, fingerprint(draft));
    return retry;
  }
  if (resume) {
    if (!origin) throw missingWorldview();
    const worldview = await restoreWorldview(draft.saveId, owner, origin.generation, origin.worldviewHash);
    return { ...basis, worldview, generation: origin.generation, worldviewHash: origin.worldviewHash };
  }
  const generation = newGeneration();
  const worldview = await withWorldbookLibrary(lib =>
    lib.captureWorldview(draft.saveId, owner, generation, origin?.generation, edition ?? 'v2'));
  const issued = Object.freeze({ ...basis, generation, worldview, worldviewHash: await worldviewDigest(worldview) });
  if (draft.stageStatus.story === 'ready' && draft.story) pendingWorldviews.set(issued, fingerprint(draft));
  return issued;
}

export async function loadWorkflowInspection(
  database: IDBDatabase,
  saveId: string,
  expected?: { instance: string | null; revision: number; draftRevision?: number },
): Promise<WorkflowInspection> {
  IdSchema.parse(saveId);
  return inspectionTransaction(database, ['saves', 'drafts', 'saveControls', workflowInspectionStore], 'readonly', async tx => {
    const inspection = await readWorkflowInspection(tx, saveId, expected ? expected.draftRevision ?? null : undefined);
    if (!inspection.draft && !inspection.turns.length) return inspection;
    const raw: unknown = await request(tx.objectStore('saves').get(saveId));
    if (raw === undefined) return { turns: [] };
    const state = readState(raw, saveId);
    if (expected && (expected.revision !== state.revision || expected.instance !== await storedInstance(tx, saveId))) return { turns: [] };
    return { ...inspection, turns: retainedTurnInspections(state, inspection) };
  });
}

interface CommitAttempt {
  parsed: TurnSubmission;
  requestHash: string;
  origin: SaveControl['storyOrigin'];
  sourceHash: string;
  nextTurnId: string;
  quotaFallback: boolean;
  omitDiary: boolean;
}

// One lock, request identity and successor ID across all attempts. Each attempt re-reads
// the receipt and draft in its own transaction, only after the previous one has rolled back.
export async function coordinateTurnCommit<T extends { replayed: boolean }>(
  database: IDBDatabase,
  input: TurnSubmission,
  retireWorldviews: (saveId: string) => Promise<void>,
  newTurnId: () => string,
  write: (tx: IDBTransaction, attempt: CommitAttempt) => Promise<T>,
): Promise<T> {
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
      const nextTurnId = newTurnId();
      const commit = (quotaFallback: boolean, omitDiary = false) => inspectionTransaction(
        database,
        workflowTimelineStores,
        'readwrite',
        tx => {
          session.check();
          return write(tx, { parsed, requestHash, origin, sourceHash, nextTurnId, quotaFallback, omitDiary });
        },
      );
      let result: T;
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
