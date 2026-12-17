import type { TurnDraft } from '../../domain/drafts';
import { effectiveTurnClock } from '../../domain/timePreflight';
import { PureLoveBackgroundCommandSchema, validActivityTime } from '../../domain/pureLove/background';
import { DataError } from '../../domain/common';
import { fingerprint, type DomainCommand } from '../../domain/commands';
import { withoutRelationshipWrites } from '../../domain/pureLove/relationshipWrites';
import { applyPureLove } from '../../domain/pureLove/apply';
import { PureLoveChangesSchema, type PureLove, type PureLoveChange } from '../../domain/pureLove/schema';
import type { GameState } from '../../domain/state';
import type { PartnerBatch } from '../../executors/variableText/compile';

// Compare only the latest exact command for this record. A -> B -> A is a
// real sequence of updates, even if unrelated records occur between them.
function recordKey(edit: PureLoveChange) {
  const field = 'relationshipCommandId' in edit ? 'relationship' : 'childNpcId' in edit ? 'child'
    : edit.op === 'correctTimeline' ? 'timeline' : edit.op;
  return JSON.stringify([edit.segmentId, field, 'id' in edit ? edit.id : 'childNpcId' in edit ? edit.childNpcId : null]);
}

// An invalid child may fail graph validation after mutation. Replacing the
// current partner can fail after closing it. Keep only those writes disposable.
function trialFor(love: PureLove, change: PureLoveChange) {
  if ('childNpcId' in change) return { ...love, children: love.children.map(child =>
    child.childNpcId === change.childNpcId ? structuredClone(child) : child) };
  if ('relationshipCommandId' in change && love.activeSegmentId) {
    const current = love.segments[love.activeSegmentId];
    return { ...love, segments: { ...love.segments,
      [current.id]: { ...current, history: [...current.history] } } };
  }
  return love;
}

// Work only on parsed model output. Loaded candidates and the final transaction
// still use the strict command schema and the same domain checks.
export function partnerSuggestions(state: GameState, projected: GameState, turnId: string,
  ordinary: DomainCommand[], { index, changes: input, ...source }: PartnerBatch) {
  const rejectedSuggestions: { reason: string }[] = [];
  const blocked = new Map<string, string>();
  let changes: PureLoveChange[];
  const reject = (i: number, why: string) => {
    rejectedSuggestions.push({ reason: `伴侣变更第${i + 1}项未采用，${why}` });
    const edit = input[i];
    if (edit && typeof edit === 'object' && !Array.isArray(edit) &&
      (edit.op === 'establish' || edit.op === 'end') &&
      typeof edit.relationshipCommandId === 'string' && typeof edit.npcId === 'string' &&
      ordinary.some(command => command.commandId === edit.relationshipCommandId &&
        (command.type === 'CreateNpc' ? command.npc.id === edit.npcId : command.type === 'UpdateNpc' && command.npcId === edit.npcId)))
      blocked.set(edit.relationshipCommandId, edit.npcId);
  };
  const parsed = input.map(raw => PureLoveChangesSchema.element.safeParse(raw));
  const conflicts = new Map<number, string>();
  for (const [i, item] of parsed.entries()) if (!item.success) conflicts.set(i, '字段或关系引用不完整');

  // A shared final description and the transitions it describes are one unit.
  // Replay from the unchanged NPC projection if a later transition invalidates it.
  const love = projected.pureLove!;
  let restart: boolean;
  do {
    restart = false;
    // A temporarily closed segment may reopen on replay. Recheck independent
    // records and discard diagnostics from that provisional history.
    rejectedSuggestions.length = 0;
    blocked.clear();
    for (const [i, reason] of conflicts) reject(i, reason);
    const last = new Map<string, string>();
    const segments = { ...love.segments };
    if (love.activeSegmentId) segments[love.activeSegmentId] = structuredClone(segments[love.activeSegmentId]);
    let archive = { ...love, segments };
    changes = [];
    for (const [i, item] of parsed.entries()) {
      if (!item.success) continue;
      const change = item.data;
      if ('relationshipCommandId' in change && blocked.get(change.relationshipCommandId) === change.npcId) continue;
      const key = recordKey(change), value = fingerprint(change);
      if (last.get(key) === value) {
        rejectedSuggestions.push({ reason: `伴侣变更第${i + 1}项重复，仅采用一次` });
        continue;
      }
      try {
        const candidate = trialFor(archive, change);
        applyPureLove({ ...projected, pureLove: candidate }, { ...source, type: 'ApplyPureLoveChanges', changes: [change] }, turnId, ordinary, true);
        archive = candidate;
        changes.push(change);
        last.set(key, value);
      } catch (error) {
        if (!(error instanceof DataError) || error.code === 'REVISION_CONFLICT') throw error;
        if ('relationshipCommandId' in change && changes.some(row => 'relationshipCommandId' in row &&
          row.relationshipCommandId === change.relationshipCommandId && row.npcId === change.npcId)) {
          conflicts.set(i, error.message);
          restart = true;
          break;
        }
        reject(i, error.message);
      }
    }
  } while (restart);
  const commands = [...ordinary];
  if (changes.length) commands.splice(index, 0, { ...source, type: 'ApplyPureLoveChanges', changes });
  return { commands: withoutRelationshipWrites(state, commands, blocked, rejectedSuggestions), rejectedSuggestions };
}

// An activity and its times form one observation. A separate thought or goal
// never needs the broken activity. Keep the full command header for strict review.
export function partialObservation(raw: unknown, state: GameState, draft: TurnDraft) {
  if (!state.pureLove || !raw || typeof raw !== 'object' || !('type' in raw) || raw.type !== 'ApplyPureLoveBackground' ||
    !('changes' in raw) || !raw.changes || typeof raw.changes !== 'object' || Array.isArray(raw.changes)) return;
  const changes = { ...raw.changes } as Record<string, unknown>;
  const schema = PureLoveBackgroundCommandSchema.shape.changes.shape;
  let reason: 'schema' | 'time' | undefined;
  for (const field of Object.keys(changes)) {
    if (!Object.hasOwn(schema, field) || !schema[field as keyof typeof schema].safeParse(changes[field]).success) {
      delete changes[field];
      reason = 'schema';
    }
  }
  const candidate = PureLoveBackgroundCommandSchema.safeParse({ ...raw, changes });
  if (!candidate.success) return;
  const input = candidate.data, activity = input.changes.activity;
  if (activity) {
    const scene = draft.variables?.validation === 'validated' ? draft.variables.result.commands : [];
    const clock = effectiveTurnClock(state, draft, scene).endAt;
    const previous = state.pureLove.segments[input.segmentId]?.activity;
    const start = activity.startedAt === undefined ? previous?.startedAt ?? null : activity.startedAt;
    if (!validActivityTime(start, activity.expectedEndAt, clock)) {
      delete input.changes.activity;
      reason = 'time';
    }
  }
  if (reason && Object.keys(input.changes).length) return { input, reason };
}
