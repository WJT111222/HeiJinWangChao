import { storySceneAuthority, validateNarrationClock } from '../../domain/events/narration';
import { z } from 'zod';
import { commitCommands, fingerprint } from '../../domain/commands';
import type { DomainCommand } from '../../domain/commands';
import { CommandDataError, DataError } from '../../domain/common';
import { validateSceneEventUpdate } from '../../domain/events/scenePermission';
import { prepareVariableProjection } from '../../domain/turnProjection';
import { openingTimeBase, storyOpeningStartId } from '../../domain/openingTime';
import { GameStateSchema } from '../../domain/state';
import type { GameState } from '../../domain/state';
import { compileVariableCommands } from './compile';
import { ExecutionContextSchema, failed } from './model';
import { aggregateDomainDiagnostic, stateIssueDiagnostic } from './aggregateDiagnostics';
import type { ExecutionResult, VariableExecutionContext, VariableExecutionPlan } from './model';
export { compileVariableCommands } from './compile';
export type { VariableExecutionContext, VariableExecutionPlan, ExecutionError, ExecutionErrorCode, ExecutionResult, CommandOrigin } from './model';

/** 绑定当前存档/草稿快照，确保模拟使用相同指令及版本；不审查剧情事实。 */
export async function simulateVariablePlan(plan: VariableExecutionPlan, state: GameState,
  context: VariableExecutionContext): Promise<ExecutionResult<GameState>> {
  try { return await simulateChecked(plan, state, context); }
  catch { return failed('transaction_failed'); }
}

async function simulateChecked(plan: VariableExecutionPlan, state: GameState,
  context: VariableExecutionContext): Promise<ExecutionResult<GameState>> {
  // 在首个await前冻结输入，调用方的后续对象修改不会偷换本次模拟。
  const stateCheck = GameStateSchema.safeParse(state), contextCheck = ExecutionContextSchema.safeParse(context);
  if (!stateCheck.success) return failed('domain_validation_failed');
  if (!contextCheck.success) return failed('type_mismatch');
  state = stateCheck.data; context = contextCheck.data;
  try { plan = structuredClone(plan); } catch { return failed('type_mismatch'); }
  const checked = await compileVariableCommands(plan.ast, state, context);
  if (!checked.ok) return checked;
  if (plan.version !== 1 || plan.contextDigest !== checked.value.contextDigest || plan.stateDigest !== checked.value.stateDigest)
    return failed('revision_conflict');
  if (fingerprint(plan.commands) !== fingerprint(checked.value.commands) || fingerprint(plan.origins) !== fingerprint(checked.value.origins))
    return failed('duplicate_or_conflicting_command');
  let commands: ReturnType<typeof prepareVariableProjection>['commands'] = [];
  try {
    const prepared = prepareVariableProjection(state, context.draft, checked.value.commands);
    commands = prepared.commands;
    // 整份批次只调用一次；不以逐条commit产生中间revision，不使用设备当前时间。
    const projected = commitCommands(openingTimeBase(state, context.draft, checked.value.commands), context.draft.turnId,
      context.expectedRevision, commands, state.updatedAt, storySceneAuthority(state,context.draft,checked.value.commands), prepared.acknowledgedReceipts, [], { entityCommands: prepared.entities?.commands, complete: prepared.completeScene });
    validateNarrationClock(state,context.draft,projected.worldClock);
    for (const [index, command] of checked.value.commands.entries()) {
      if (command.type !== 'SaveEvent') continue;
      try { validateSceneEventUpdate(state, projected, command.event, context.draft.turnId,context.draft.story); }
      catch (error) {
        if (!(error instanceof DataError) || error.code !== 'SCENE_PERMISSION') throw error;
        return failed('permission_denied', checked.value.origins[index], [], {
          ...aggregateDomainDiagnostic(error), commandType: 'SaveEvent', valuePath: 'events[id].sceneState',
        });
      }
    }
    return { ok: true, value: projected };
  } catch (error) {
    const related = checked.value.origins.filter((origin) => origin !== null);
    if (error instanceof z.ZodError) {
      const latestFirst = [...commands].reverse();
      for (const issue of error.issues.map(stateIssueDiagnostic)) {
        if (!issue.valuePath) continue;
        // The final field belongs to its last actual writer. A synthesized command has no text origin.
        const writer = latestFirst.find(command => writesLocationPath(command, issue.path));
        if (!writer) continue;
        const index = checked.value.commands.findIndex(command => command.commandId === writer.commandId && command.type === writer.type);
        const origin = checked.value.origins[index];
        if (origin) return failed('domain_validation_failed', origin, [], { validationRule:'domain_schema',
          domainRule:issue.rule, valuePath:issue.valuePath, commandType:writer.type });
      }
      return failed('domain_validation_failed', null, related, aggregateDomainDiagnostic(error));
    }
    if (error instanceof DataError) {
      const diagnostic = aggregateDomainDiagnostic(error);
      // A borrowed window is only usable if the normal time preflight also accepts it.
      if (error.code === 'TIME_PREFLIGHT' && state.openingTimePending && checked.value.commands.some(command =>
        command.type === 'SetWorldClock' && command.commandId === storyOpeningStartId(context.draft.storyRevision)))
        diagnostic.domainRule = 'opening_time_unavailable';
      const code = ['REVISION_CONFLICT', 'ENTITY_CONFLICT'].includes(error.code) ? 'revision_conflict'
        : ['DUPLICATE_COMMAND', 'COMMAND_CONFLICT', 'DUPLICATE_MEMORY'].includes(error.code) ? 'duplicate_or_conflicting_command'
        : ['UNKNOWN_BALANCE', 'INSUFFICIENT_FUNDS'].includes(error.code) ? 'invalid_amount'
        : ['OWNERSHIP', 'KNOWLEDGE_KIND', 'MEMORY_SOURCE', 'SCENE_PERMISSION', 'STAGE_PERMISSION'].includes(error.code) ? 'permission_denied'
        : 'domain_validation_failed';
      // apply 已知的单条失败按实际执行命令映射回文本来源；程序注入命令没有来源。
      // 不信任异常中的自由类型/消息，也不把最终整体校验强行归到某一条。
      if (error instanceof CommandDataError && Number.isInteger(error.commandIndex)
        && error.commandIndex >= 0 && error.commandIndex < commands.length) {
        const command = commands[error.commandIndex];
        const matches = checked.value.commands.flatMap((candidate, index) =>
          candidate.commandId === command.commandId && candidate.type === command.type ? [index] : []);
        const origin = matches.length === 1 ? checked.value.origins[matches[0]] : undefined;
        if (origin && error.commandType === command.type)
          return failed(code, origin, [], { ...diagnostic, commandType: command.type });
      }
      return failed(code, null, related, diagnostic);
    }
    return failed('transaction_failed', null, related);
  }
}

function writesLocationPath(command: DomainCommand, path: readonly PropertyKey[]) {
  const [table, id, field] = path;
  switch (command.type) {
    case 'UpdateProtagonist':
      return table === 'protagonist' && id === 'locationId' && command.changes.locationId !== undefined;
    case 'CreateLocation':
      return table === 'locations' && id === command.location.id && field === 'parentId';
    case 'CreateNpc':
      return table === 'npc' && id === command.npc.id && field === 'locationId';
    case 'UpdateNpc':
      return table === 'npc' && id === command.npcId
        && (field === 'locationId' || field === 'usualLocations') && command.changes[field] !== undefined;
    case 'AcquireItem':
    case 'PurchaseItem':
      return table === 'items' && id === command.item.id && field === 'locationId';
    case 'UpdateItem':
    case 'LoseItem':
      return table === 'items' && id === command.itemId && field === 'locationId'
        && (command.type === 'LoseItem' ? command.locationId !== undefined : command.changes.locationId !== undefined);
    case 'SaveTask':
      return table === 'tasks' && id === command.task.id && field === 'locationId';
    case 'SaveEvent':
      return table === 'events' && id === command.event.id && ['continuation', 'protagonistEntry', 'locationId'].some(key => field === key);
    default:
      return false;
  }
}
