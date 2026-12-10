import { z } from 'zod';
import { CountSchema, DataError } from '../../domain/common';
import { browserCredentials } from '../ai/credentials';
import { cleanInspectionSummary, cleanUpdateText, knownInspectionCommand, safeInspectionPath } from '../validation/updateDetails';
import { plainUpdate } from '../../domain/updateInspection';
import { updateFields } from '../../domain/updateDetails';
import { domainRuleNames } from '../../executors/variableText/aggregateDiagnostics';
import { worldRuleNames, eventEntryReasonNames } from '../validation/worldDiagnostics';
import { entityDependencyReasons } from '../../domain/entityDependencyError';
import { aiErrorCodes } from '../ai/errors';
import type { TurnDraft } from '../../domain/drafts';
import type { GameState } from '../../domain/state';
import {
  collectDraftInspection, collectTurnInspection, draftForStorage, inspectDraft, WorkflowInspectionSchema,
  type WorkflowInspection,
} from '../../domain/updateInspection';
import { request, transaction } from './idb';
import { inspectionEpochOwner } from './turnUndo';

export const workflowInspectionStore = 'workflowInspection';

const StoredInspection = z.strictObject({
  owner: z.string(), draftGeneration: z.string().optional(), draftRevision: CountSchema.optional(),
  inspection: WorkflowInspectionSchema,
});
const attempts = new WeakMap<IDBTransaction, { disabled: boolean; interrupted: boolean; unreadable?: boolean }>();
const interrupted = (error: unknown) => error instanceof DOMException &&
  (error.name === 'AbortError' || error.name === 'TransactionInactiveError');

/** Repeat a rolled back local operation only when its diagnostic request was interrupted. */
export async function inspectionTransaction<T>(database: IDBDatabase, stores: string[], mode: IDBTransactionMode,
  work: (tx: IDBTransaction) => Promise<T>, signal?: AbortSignal): Promise<T> {
  const attempt = { disabled: false, interrupted: false };
  let aborted = false;
  try {
    return await transaction(database, stores, mode, tx => {
      attempts.set(tx, attempt);
      tx.addEventListener('abort', () => { aborted = true; }, { once: true });
      return work(tx);
    }, signal);
  } catch (error) {
    if (!aborted || !attempt.interrupted || signal?.aborted ||
        !(interrupted(error) || error instanceof DOMException && error.name === 'InvalidStateError' ||
          error instanceof DataError && error.code === 'TRANSACTION_ABORTED')) throw error;
    return transaction(database, stores.filter(store => store !== workflowInspectionStore), mode, tx => {
      attempts.set(tx, { disabled: true, interrupted: false });
      return work(tx);
    }, signal);
  }
}

// Handle both creation errors and errors delivered by IndexedDB. A request
// error is local to the diagnostic, but an actual abort still rolls back the attempt.
function optionalRequest<T>(tx: IDBTransaction, start: () => IDBRequest<T>, read = false): Promise<T | undefined> {
  const attempt = attempts.get(tx);
  if (attempt?.disabled) return Promise.resolve(undefined);
  const failed = (error: unknown) => {
    if (!attempt) return;
    if (interrupted(error)) attempt.interrupted = true;
    if (read) attempt.unreadable = true;
  };
  let operation: IDBRequest<T>;
  try { operation = start(); } catch (error) { failed(error); return Promise.resolve(undefined); }
  return new Promise(resolve => {
    operation.onsuccess = () => resolve(operation.result);
    operation.onerror = event => {
      event.preventDefault();
      event.stopPropagation();
      failed(operation.error);
      resolve(undefined);
    };
  });
}

async function inspectionScope(tx: IDBTransaction, saveId: string) {
  const control = await optionalRequest(tx, () => tx.objectStore('saveControls').get(saveId), true);
  if (!control || typeof control.epoch !== 'string') return;
  const owner = inspectionEpochOwner(control.epoch);
  return { owner: owner ?? control.instanceId ?? '', legacy: owner === undefined,
    generation: control.storyOrigin?.generation ?? control.epoch };
}

export async function rawWorkflowInspection(tx: IDBTransaction, key: IDBValidKey) {
  const value: unknown = await optionalRequest(tx, () => tx.objectStore(workflowInspectionStore).get(key), true);
  return value === undefined ? [] : [{ key, value }];
}

export async function readWorkflowInspection(tx: IDBTransaction, saveId: string, expectedDraftRevision?: number | null): Promise<WorkflowInspection> {
  const [raw] = await rawWorkflowInspection(tx, saveId);
  if (!raw) return { turns: [] };
  const scope = await inspectionScope(tx, saveId);
  if (!scope) return { turns: [] };
  const record = StoredInspection.safeParse(raw.value);
  if (!record.success) {
    // Pre-binding details can only belong to pre-existing control records.
    // Old drafts have no generation witness and use the canonical report.
    const legacy = scope.legacy && WorkflowInspectionSchema.safeParse(raw.value);
    return { turns: legacy && legacy.success ? legacy.data.turns : [] };
  }
  const { owner, draftGeneration, draftRevision, inspection } = record.data;
  if (owner !== scope.owner) return { turns: [] };
  if (inspection.draft && draftRevision !== undefined && draftGeneration === scope.generation &&
      (expectedDraftRevision === undefined || expectedDraftRevision === draftRevision)) {
    const draft = await optionalRequest(tx, () => tx.objectStore('drafts').get(saveId), true);
    if (draft && draft.draftRevision === draftRevision) return inspection;
  }
  return { turns: inspection.turns };
}

export async function deleteWorkflowInspection(tx: IDBTransaction, key: IDBValidKey) {
  await optionalRequest(tx, () => tx.objectStore(workflowInspectionStore).delete(key));
}

export async function writeWorkflowInspection(tx: IDBTransaction, saveId: string, inspection: WorkflowInspection) {
  if (attempts.get(tx)?.unreadable) return;
  if (!inspection.draft && !inspection.turns.length) return deleteWorkflowInspection(tx, saveId);
  const scope = await inspectionScope(tx, saveId);
  if (!scope) return;
  const draft = inspection.draft && await optionalRequest(tx, () => tx.objectStore('drafts').get(saveId), true);
  if (attempts.get(tx)?.unreadable) return;
  const clean = draft ? inspection : { turns: inspection.turns };
  if (!clean.draft && !clean.turns.length) return deleteWorkflowInspection(tx, saveId);
  await optionalRequest(tx, () => tx.objectStore(workflowInspectionStore).put({ owner: scope.owner,
    ...(draft ? { draftGeneration: scope.generation, draftRevision: draft.draftRevision } : {}),
    inspection: safeWorkflowInspection(clean),
  }, saveId));
}

export async function clearDraftInspection(tx: IDBTransaction, saveId: string) {
  const previous = await readWorkflowInspection(tx, saveId);
  await writeWorkflowInspection(tx, saveId, { turns: previous.turns });
}

export async function persistDraft(tx: IDBTransaction, draft: TurnDraft): Promise<TurnDraft> {
  const previous = await readWorkflowInspection(tx, draft.saveId);
  const inspection = collectDraftInspection(inspectDraft(draft, previous.draft));
  const canonical = draftForStorage(draft);
  await request(tx.objectStore('drafts').put(canonical));
  if (inspection || previous.draft) await writeWorkflowInspection(tx, draft.saveId,
    { turns: previous.turns, ...(inspection ? { draft: inspection } : {}) });
  return canonical;
}

export async function recordTurnInspection(tx: IDBTransaction, state: GameState, previous: WorkflowInspection) {
  const turn = state.journal.at(-1);
  const inspection = turn && collectTurnInspection(turn);
  if (inspection || previous.draft) await writeWorkflowInspection(tx, state.saveId,
    { turns: inspection ? [...previous.turns, inspection] : previous.turns });
}

export function retainedTurnInspections(state: GameState, inspection: WorkflowInspection) {
  const retained = new Map(state.journal.map(turn => [turn.turnId, turn.revision]));
  return inspection.turns.filter(turn => retained.get(turn.turnId) === turn.revision);
}

export async function restoreTurnInspection(tx: IDBTransaction, state: GameState, before?: WorkflowInspection) {
  const previous = before ?? await readWorkflowInspection(tx, state.saveId);
  await writeWorkflowInspection(tx, state.saveId, { turns: retainedTurnInspections(state, previous) });
}

const diagnostics = new Set([...Object.keys(domainRuleNames), ...Object.keys(worldRuleNames), ...Object.keys(eventEntryReasonNames),
  ...Object.keys(entityDependencyReasons), ...aiErrorCodes, ...('domain_schema reserved_field path_identity required_field invalid_type value_constraint schema_constraint unknown_operation forbidden_operation command_syntax path_syntax unsafe_path json_value add_number limit_exceeded unknown_command private_system_entity after_scene_clock isolated_reference ENTITY_DEPENDENCY type_mismatch missing_entity unsupported_path unsupported_operation domain_validation_failed invalid_amount invalid_quantity duplicate_or_conflicting_command entity_not_found manual_restock text_task stock_changed string number integer boolean object array undefined null').split(' ')]);
const code = (value: string | undefined) => value && diagnostics.has(value) ? value : undefined;

export function safeWorkflowInspection(inspection: WorkflowInspection): WorkflowInspection {
  const secrets = browserCredentials();
  const clean = <T extends WorkflowInspection['turns'][number]['rows'][number]>(record: T): T => ({
    ...record, rows: record.rows.map(({ update, detail }) => ({
      update: plainUpdate(update),
      detail: {
        ...detail,
        target: detail.target && {
          ...detail.target,
          id: detail.target.id && cleanUpdateText(detail.target.id, secrets) === detail.target.id ? detail.target.id : undefined,
          name: detail.target.name && cleanUpdateText(detail.target.name, secrets).slice(0, 80),
        },
        command: knownInspectionCommand(detail.command),
        fields: detail.fields && updateFields(detail.fields),
        path: safeInspectionPath(detail.path),
        source: cleanInspectionSummary(detail.source),
        code: code(detail.code),
        rule: code(detail.rule),
        expected: code(detail.expected),
        actual: code(detail.actual),
      },
    })),
  });
  return { turns: inspection.turns.map(turn => ({ ...turn, rows: turn.rows.map(clean) })),
    ...(inspection.draft ? { draft: { ...inspection.draft, rows: inspection.draft.rows.map(clean) } } : {}) };
}
