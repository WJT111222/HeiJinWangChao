import { z } from 'zod';
import { CountSchema, IdSchema } from './common';
import { updateTarget } from './updateDetails';
import type { TurnDraft } from './drafts';
import type { GameState } from './state';
import { SkippedUpdateSchema, UpdateDetailSchema, updateStages } from './updateSettlement';
import type { SkippedUpdate } from './updateSettlement';

type Stage = typeof updateStages[number];
type Candidate = NonNullable<TurnDraft[Stage]>;
type CandidateSet = Pick<TurnDraft, Stage>;
type Settlement = NonNullable<GameState['journal'][number]['settlement']>;
const details = z.array(z.strictObject({ update: SkippedUpdateSchema.omit({ detail: true }), detail: UpdateDetailSchema }));
const draftRows = z.array(z.strictObject({
  stage: z.enum(updateStages), storyRevision: CountSchema, requestRevision: CountSchema,
  candidateRevision: CountSchema, rows: details,
}));
const turnRows = z.array(z.strictObject({ stage: z.enum(updateStages), rows: details }));
export const WorkflowInspectionSchema = z.strictObject({
  draft: z.strictObject({ turnId: IdSchema, baseSaveRevision: CountSchema, rows: draftRows }).optional(),
  turns: z.array(z.strictObject({ turnId: IdSchema, revision: CountSchema, rows: turnRows })),
});
export type WorkflowInspection = z.infer<typeof WorkflowInspectionSchema>;
type Rows = z.infer<typeof details>;

export function plainUpdate({ group, groupIndex, commandIndex, category, field, reason }: SkippedUpdate) {
  return { group, groupIndex, commandIndex, category, ...(field ? { field } : {}), reason };
}

function pack(rows: readonly SkippedUpdate[] | undefined): Rows {
  return (rows ?? []).flatMap(update => update.detail ? [{ update: plainUpdate(update), detail: update.detail }] : []);
}

function patchRows(rows: SkippedUpdate[], inspection: Rows | undefined): SkippedUpdate[] {
  if (!inspection?.length) return rows;
  const key = (row: SkippedUpdate) => JSON.stringify(plainUpdate(row));
  const matching = new Map(inspection.map(entry => [key(entry.update), entry.detail]));
  return rows.map(update => {
    const detail = update.detail ?? matching.get(key(update));
    return detail ? { ...update, detail } : update;
  });
}

function candidateKey(candidate: Candidate) {
  const { storyRevision, candidateRevision, requestRevision } = candidate;
  return { storyRevision, candidateRevision, requestRevision };
}

function matchingCandidate(a: ReturnType<typeof candidateKey>, b: ReturnType<typeof candidateKey>) {
  return a.storyRevision === b.storyRevision && a.candidateRevision === b.candidateRevision && a.requestRevision === b.requestRevision;
}

export function collectDraftInspection(draft: TurnDraft | undefined): WorkflowInspection['draft'] {
  if (!draft) return;
  const rows = updateStages.flatMap(stage => {
    const candidate = draft[stage] ?? draft.inactiveCandidates?.[stage];
    if (!candidate) return [];
    const rows = pack(candidate.result.settlement?.skipped);
    return rows.length ? [{ stage, ...candidateKey(candidate), rows }] : [];
  });
  if (rows.length) return { turnId: draft.turnId, baseSaveRevision: draft.baseSaveRevision, rows };
}

function mapCandidates<T extends CandidateSet>(value: T, map: (stage: Stage, rows: SkippedUpdate[], candidate: Candidate) => SkippedUpdate[]): T {
  let next = value;
  for (const stage of updateStages) {
    const candidate = value[stage];
    const report = candidate?.result.settlement;
    if (!candidate || !report) continue;
    const skipped = map(stage, report.skipped, candidate);
    if (skipped !== report.skipped) next = { ...next, [stage]: { ...candidate, result: { ...candidate.result, settlement: { ...report, skipped } } } };
  }
  return next;
}

const stripRows = (rows: SkippedUpdate[]) => rows.some(row => row.detail !== undefined) ? rows.map(plainUpdate) : rows;

export function draftForStorage(draft: TurnDraft): TurnDraft {
  const next = mapCandidates(draft, (_stage, rows) => stripRows(rows));
  if (!draft.inactiveCandidates) return next;
  const inactive = mapCandidates(draft.inactiveCandidates, (_stage, rows) => stripRows(rows));
  return inactive === draft.inactiveCandidates ? next : { ...next, inactiveCandidates: inactive };
}

export function inspectDraft(draft: TurnDraft, inspection: WorkflowInspection['draft']): TurnDraft {
  if (draft.turnId !== inspection?.turnId || draft.baseSaveRevision !== inspection.baseSaveRevision) return draft;
  const patch = (stage: Stage, rows: SkippedUpdate[], candidate: Candidate) =>
    patchRows(rows, inspection.rows.find(entry => entry.stage === stage && matchingCandidate(entry, candidate))?.rows);
  const next = mapCandidates(draft, patch);
  return draft.inactiveCandidates ? { ...next, inactiveCandidates: mapCandidates(draft.inactiveCandidates, patch) } : next;
}

export function collectTurnInspection(turn: GameState['journal'][number]): WorkflowInspection['turns'][number] | undefined {
  const rows = updateStages.flatMap(stage => {
    const rows = pack(turn.settlement?.[stage]?.skipped);
    return rows.length ? [{ stage, rows }] : [];
  });
  if (rows.length) return { turnId: turn.turnId, revision: turn.revision, rows };
}

function mapSettlement(settlement: Settlement | undefined, map: (stage: Stage, rows: SkippedUpdate[]) => SkippedUpdate[]) {
  let next = settlement;
  for (const stage of updateStages) {
    const report = settlement?.[stage];
    if (!report) continue;
    const skipped = map(stage, report.skipped);
    if (skipped !== report.skipped) next = { ...next, [stage]: { ...report, skipped } };
  }
  return next;
}

export function inspectSettlement(turn: GameState['journal'][number], inspection?: WorkflowInspection): Settlement | undefined {
  const matched = inspection?.turns.find(entry => entry.turnId === turn.turnId && entry.revision === turn.revision);
  return matched ? mapSettlement(turn.settlement, (stage, rows) => patchRows(rows, matched.rows.find(row => row.stage === stage)?.rows)) : turn.settlement;
}

export function stateForStorage(state: GameState): GameState {
  let changed = false;
  const journal = state.journal.map(turn => {
    const settlement = mapSettlement(turn.settlement, (_stage, rows) => stripRows(rows));
    if (settlement === turn.settlement) return turn;
    changed = true;
    return { ...turn, settlement };
  });
  return changed ? { ...state, journal } : state;
}

/** Bind portable or local diagnostics to the exact report positions that still exist. */
export function matchInspection(state: GameState, draft: TurnDraft | undefined, inspection: WorkflowInspection): WorkflowInspection {
  const turns = state.journal.flatMap(turn => {
    const settlement = inspectSettlement(turn, inspection);
    if (!settlement || settlement === turn.settlement) return [];
    const details = collectTurnInspection({ ...turn, settlement });
    return details ? [details] : [];
  });
  const pending = draft && collectDraftInspection(inspectDraft(draft, inspection.draft));
  const protect = <T extends { rows: Rows }>(entry: T): T => ({
    ...entry, rows: entry.rows.map(row => {
      const target = row.detail.target;
      const privateKind = target?.kind === 'npc' || target?.kind === 'event';
      if (!target || !privateKind || target.id && !updateTarget(state, target.kind, target.id).internal) return row;
      return { ...row, detail: { ...row.detail, target: { ...target, internal: true } } };
    }),
  });
  return { turns: turns.map(turn => ({ ...turn, rows: turn.rows.map(protect) })),
    ...(pending ? { draft: { ...pending, rows: pending.rows.map(protect) } } : {}) };
}
