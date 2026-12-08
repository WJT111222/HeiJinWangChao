import { fingerprint } from '../../domain/commands';
import type { DomainCommand } from '../../domain/commands';
import type { StoredWorldTask, WorldEvent, WorldTask } from '../../domain/events/schema';
import { safeWorldPath } from './worldDiagnostics';
import { conflictingSceneField } from './worldSceneWrites';

/** Full-record diagnostics name the first changed field in lexicographic order. */
export function changedRecordField(prefix: 'task' | 'event', previous: Record<string, unknown>, candidate: Record<string, unknown>) {
  const field = [...new Set([...Object.keys(previous), ...Object.keys(candidate)])]
    .sort().find(key => fingerprint(previous[key]) !== fingerprint(candidate[key]));
  return field ? safeWorldPath([prefix,field]) : prefix;
}

/** Task scene conflicts keep the formal and scene field order in conflictingSceneField. */
export function taskSceneConflictPath(formal: StoredWorldTask | undefined,
  variableCommands: readonly DomainCommand[] | undefined, task: WorldTask) {
  const sceneWrite = variableCommands?.find(command => command.type === 'SaveTask' && command.task.id === task.id);
  const conflict = sceneWrite?.type === 'SaveTask' && conflictingSceneField(formal, sceneWrite.task, task);
  return conflict ? `task.${conflict}` : undefined;
}

/** Event scene conflicts keep the order in which Variables recorded their writes. */
export function eventSceneConflictPath(previous: WorldEvent | undefined, event: WorldEvent,
  writes: ReadonlyMap<string, ReadonlySet<string>>) {
  const conflict = previous && [...(writes.get(event.id) ?? [])].find(key =>
    fingerprint(Reflect.get(previous, key)) !== fingerprint(Reflect.get(event, key)));
  return conflict ? `event.${conflict}` : undefined;
}
