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
import { request } from './idb';

export const workflowInspectionStore = 'workflowInspection';

// Diagnostics are optional. A quota or read error in this store must not
// abort the transaction containing the actual turn or make a save unreadable.
function optionalRequest<T>(operation: IDBRequest<T>): Promise<T | undefined> {
  return new Promise(resolve => {
    operation.onsuccess = () => resolve(operation.result);
    operation.onerror = event => {
      event.preventDefault();
      event.stopPropagation();
      resolve(undefined);
    };
  });
}

export async function readWorkflowInspection(tx: IDBTransaction, saveId: string): Promise<WorkflowInspection> {
  const raw: unknown = await optionalRequest(tx.objectStore(workflowInspectionStore).get(saveId));
  const inspection = WorkflowInspectionSchema.safeParse(raw);
  return inspection.success ? inspection.data : { turns: [] };
}

export async function writeWorkflowInspection(tx: IDBTransaction, saveId: string, inspection: WorkflowInspection) {
  const store = tx.objectStore(workflowInspectionStore);
  if (inspection.draft || inspection.turns.length) {
    try { await optionalRequest(store.put(safeWorkflowInspection(inspection), saveId)); }
    catch { /* A diagnostic must never stop a legal write. */ }
  }
  else await request(store.delete(saveId));
}

export async function clearDraftInspection(tx: IDBTransaction, saveId: string) {
  const previous = await readWorkflowInspection(tx, saveId);
  if (previous.draft) await writeWorkflowInspection(tx, saveId, { turns: previous.turns });
}

export async function persistDraft(tx: IDBTransaction, draft: TurnDraft): Promise<TurnDraft> {
  const previous = await readWorkflowInspection(tx, draft.saveId);
  const inspection = collectDraftInspection(inspectDraft(draft, previous.draft));
  if (inspection || previous.draft) await writeWorkflowInspection(tx, draft.saveId,
    { turns: previous.turns, ...(inspection ? { draft: inspection } : {}) });
  const canonical = draftForStorage(draft);
  await request(tx.objectStore('drafts').put(canonical));
  return canonical;
}

export async function recordTurnInspection(tx: IDBTransaction, state: GameState, previous: WorkflowInspection) {
  const turn = state.journal.at(-1);
  const inspection = turn && collectTurnInspection(turn);
  if (inspection || previous.draft) await writeWorkflowInspection(tx, state.saveId,
    { turns: inspection ? [...previous.turns, inspection] : previous.turns });
}

export async function restoreTurnInspection(tx: IDBTransaction, state: GameState) {
  const previous = await readWorkflowInspection(tx, state.saveId);
  const retained = new Set(state.journal.map(turn => turn.turnId));
  const turns = previous.turns.filter(turn => retained.has(turn.turnId));
  if (previous.draft || turns.length !== previous.turns.length) await writeWorkflowInspection(tx, state.saveId, { turns });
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
