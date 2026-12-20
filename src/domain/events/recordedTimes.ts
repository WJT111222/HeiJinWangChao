import type { StoredWorldTask, WorldEvent } from './schema';

function equivalent(original: string | undefined, incoming: string | undefined) {
  return original !== undefined && incoming !== undefined && original !== incoming &&
    Date.parse(original) === Date.parse(incoming);
}

/** A quoted instant can use another offset. Keep its recorded local representation,
 * including inside a receipt, without changing the command used for replay. */
export function keepRecordedTimes<T extends WorldEvent | StoredWorldTask>(
  prior: WorldEvent | StoredWorldTask | undefined, value: T,
): T {
  if (!prior) return value;
  const result = { ...value };
  if (equivalent(prior.startAt, value.startAt)) result.startAt = prior.startAt;
  if ('title' in result && 'title' in prior) {
    for (const key of ['estimatedEndAt', 'fixedEndAt', 'resolvedAt'] as const)
      if (equivalent(prior[key], result[key])) result[key] = prior[key];
    const entry = result.protagonistEntry, old = prior.protagonistEntry;
    if (entry && old && entry.id === old.id && equivalent(old.queuedAt, entry.queuedAt))
      result.protagonistEntry = { ...entry, queuedAt: old.queuedAt };
    const knowledge = result.protagonistKnowledge, saved = prior.protagonistKnowledge;
    if (knowledge && saved && knowledge.worldUpdateTurnId === saved.worldUpdateTurnId &&
      equivalent(saved.startAt, knowledge.startAt))
      result.protagonistKnowledge = { ...knowledge, startAt: saved.startAt };
  }
  if ('goal' in result && 'goal' in prior) {
    if (equivalent(prior.dueAt, result.dueAt)) result.dueAt = prior.dueAt;
    const transfer = result.handoff, old = prior.handoff;
    if (transfer && old && transfer.fromTaskId === old.fromTaskId && equivalent(old.at, transfer.at))
      result.handoff = { ...transfer, at: old.at };
    const outcome = result.resolution, saved = prior.resolution;
    if (outcome && saved && outcome.sourceTurnId === saved.sourceTurnId && equivalent(saved.at, outcome.at))
      result.resolution = { ...outcome, at: saved.at };
  }
  return result;
}
