import type { GameState } from '../state';
import type { TurnDraft } from '../drafts';
import { effectiveTurnClock } from '../timePreflight';
import type { SkippedUpdate } from '../updateSettlement';
import { describeDomainUpdate } from '../updateDetails';
import { systemFlags, systemTaskDeadlinePassed } from './rules';

/** Revalidate stored system operations against the same clock and shelf as new candidates.
 * Keep the original model output and the stored candidate intact for retries and inspection.
 */
export function effectiveSystemSceneDraft(state: GameState, draft: TurnDraft): TurnDraft {
  const { system } = state;
  const { variables } = draft;
  if (!system || variables?.validation !== 'validated' || !draft.useVariableStage) return draft;
  const { result } = variables;
  const hasProposal = result.commands.some(command => command.type === 'ProposeSystemTask');
  const manualStock = result.commands.some(command => command.type === 'RestockSystemShop')
    && !systemFlags(system, state.worldClock).needsStock && system.records.some(record =>
      record.kind === 'restocked' && record.operationId && record.afterTurnNumber === state.turnNumber && record.at === system.shop.lastStockAt);
  if (!hasProposal && !manualStock) return draft;
  const previous = result.settlement?.skipped ?? [];
  // Revalidation must still catch corrupted candidate counts.
  if (result.settlement && result.settlement.accepted !== result.commands.filter(command => command.commandId.startsWith('text-v1:')).length) return draft;
  const publicationClock = hasProposal ? effectiveTurnClock(state, draft, result.commands).endAt : state.worldClock;
  const availableIds = new Set(system.tasks.map(task => task.id));
  const rejectedIds = new Set<string>();
  const skipped = [...previous];
  const commands = result.commands.filter((command, index) => {
    let reason: SkippedUpdate['reason'];
    if (command.type === 'ProposeSystemTask') {
      if (!systemTaskDeadlinePassed(command.task.deadline, publicationClock)) {
        availableIds.add(command.task.id);
        return true;
      }
      if (!availableIds.has(command.task.id)) rejectedIds.add(command.task.id);
      reason = 'system_task_deadline';
    } else if ((command.type === 'ResolveSystemTask' || command.type === 'UpdateSystemTask') && rejectedIds.has(command.taskId) && !availableIds.has(command.taskId)) {
      reason = 'dependency';
    } else if (command.type === 'RestockSystemShop' && manualStock) {
      reason = 'manual_restock';
    } else return true;
    const source = /^text-v1:s\d+:c(\d+)$/.exec(command.commandId);
    let original = source ? Number(source[1]) - 1 : index;
    for (const prior of previous) if (prior.commandIndex <= original) original++;
    skipped.push({ commandIndex: original, groupIndex: original, group: 'variables', category: 'state', reason,
      detail: { ...describeDomainUpdate(state, command, command.type),
        ...(reason === 'system_task_deadline' ? { fields: ['deadline'], path: 'task.deadline' } : {}) } });
    return false;
  });
  if (skipped.length === previous.length) return draft;
  const settlement = { ...result.settlement, accepted: commands.filter(command => command.commandId.startsWith('text-v1:')).length,
    skipped: skipped.sort((a, b) => a.commandIndex - b.commandIndex) };
  return { ...draft, variables: { ...variables, result: { ...result, commands, settlement } } };
}
