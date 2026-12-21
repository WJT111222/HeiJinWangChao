import { requireData } from '../common';
import { keepRecordedTimes } from '../events/recordedTimes';
import type { GameState } from '../state';
import type { StoredWorldTask, WorldTask } from '../events/schema';

export const terminalTask = (task: StoredWorldTask) => ['completed', 'cancelled'].includes(task.status);
/** 人物管理可以终止失去执行者的任务，结案成果只能来自实际任务结算。 */
export function cancelUnassignedTask(task: StoredWorldTask) {
  if (!task.actorRef && !terminalTask(task)) task.status = 'cancelled';
}

const sameActor = (a: StoredWorldTask, b: WorldTask) => a.actorRef?.kind === b.actorRef.kind && a.actorRef.id === b.actorRef.id;

// 校验真实时间区间，而不是强迫接班等待下一回合。旧终态缺实际结束记录不猜补时间。
export function validateTaskTransitions(before: GameState, after: GameState, changed: readonly WorldTask[]) {
  for (const candidate of changed) {
    const old = before.tasks[candidate.id];
    const task = keepRecordedTimes(old, candidate);
    requireData(!old || (sameActor(old, task) && old.goal === task.goal && old.startAt === task.startAt
      && old.completionCondition === task.completionCondition), 'TASK_ACTOR', '历史任务身份与职责不能改派');
    if (task.handoff) {
      requireData(!old || JSON.stringify(old.handoff) === JSON.stringify(task.handoff), 'HANDOFF_IMMUTABLE', '不能事后补造或改写交接');
      const repeated = Object.values(after.tasks).filter((other) => other.handoff?.fromTaskId === task.handoff?.fromTaskId
        && sameActor(other, task) && other.goal === task.goal);
      requireData(repeated.length === 1, 'DUPLICATE_HANDOFF', '不能重复交接同一成果与职责');
    }
  }
}
