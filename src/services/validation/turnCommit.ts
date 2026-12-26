import { existingLegacyRecovery } from '../../domain/events/legacyNotification';
import { validateStoryEventInteractions } from '../../domain/events/interactions';
import { validateVariableWork } from './variableWork';
import { DataError, requireData } from '../../domain/common';
import { fingerprint } from '../../domain/commands';
import { completeTurnDraft, turnCommands, settlementDraft } from '../../domain/turnCommit';
import type { TurnDraft } from '../../domain/drafts';
import type { GameState } from '../../domain/state';
import { projectTurn } from '../../domain/turnProjection';
import { parseVariables, revalidateWorld } from './aiOutputs';
import { validateCommittedTime, timeOutcome, validateTimeCommands } from '../../domain/timePreflight';
import { OpeningClockError, openingTimeFailureReasons, storyOpeningStartId, variablesChooseOpening } from '../../domain/openingTime';
import { StoryValidationError } from '../../domain/storyDiagnostics';
import { openingDiagnostic } from './openingDiagnostic';
import { attachFailureDiagnostic } from '../ai/failureDiagnostic';
import { discardedOpeningTimeReason, parseStoryGuide } from './storyGuide';

/** Only inspect the effective draft, after the same stage projection used at commit. */
export function openingSettlementIssue(state: GameState, effective: TurnDraft) {
  const { story } = effective;
  if (!state.openingTimePending || !story) return undefined;
  const commands = effective.variables?.result.commands ?? [];
  try { validateTimeCommands(state, effective, commands); }
  catch (error) {
    if (!(error instanceof DataError) || !['OPENING_TIME', 'TIME_PREFLIGHT'].includes(error.code)) throw error;
    const useVariables = variablesChooseOpening(effective);
    const raw = story.variableGuideRaw ?? '';
    // The optional notes parser deliberately drops invalid hint batches. On the Story
    // clock path alone, recover its safe failure category without accepting those hints.
    const rule = error instanceof StoryValidationError ? error.diagnostic.storyRule : undefined;
    const omitted = rule === 'opening_missing' && !useVariables && story.variableGuide.length === 0 && raw
      ? parseStoryGuide(raw, state.timeZone) : undefined;
    const discarded = omitted && discardedOpeningTimeReason(raw, omitted.failureRule);
    const timeRule = discarded ?? openingTimeFailureReasons.find(value => value === rule)
      ?? (error.code === 'TIME_PREFLIGHT' ? 'opening_preflight' : 'opening_unknown');
    const issue = error instanceof OpeningClockError ? error.issue : omitted?.timeIssue ?? { timeRule };
    const clocks = commands.filter(command => command.type === 'SetWorldClock');
    const borrowed = clocks[0]?.commandId === storyOpeningStartId(effective.storyRevision);
    const storyClock = discarded || story.variableGuide.some(entry => entry.group === 'time' && entry.subjectHint?.startsWith('time:'));
    const diagnostic = openingDiagnostic(state, effective, issue, borrowed ? 0 : clocks.length,
      borrowed || (!useVariables && storyClock) ? 'story' : clocks.length ? 'variables' : 'none');
    return { error, diagnostic };
  }
}

export function requireOpeningSettlement(state: GameState, effective: TurnDraft) {
  const issue = openingSettlementIssue(state, effective);
  if (issue) {
    attachFailureDiagnostic(issue.error, { phase: 'commit_validation', openingTime: issue.diagnostic });
    throw issue.error;
  }
}

// 变量关闭时，人物与场外都无法补时。沿用结算诊断，在更改草稿或发出请求前进入原开局恢复流程。
export function requireStoryOpeningBeforeDownstream(state: GameState, draft: TurnDraft) {
  if (!draft.useVariableStage && state.openingTimePending)
    requireOpeningSettlement(state, settlementDraft(draft));
}

// 提交边界重新验证，不信任持久化 validated；同一事务内仅运行同步纯计算。
export function validateTurnCandidates(state: GameState, input: TurnDraft) {
  requireData(completeTurnDraft(input), 'TURN_INCOMPLETE', '正文或已启用阶段尚未完整完成');
  const draft = settlementDraft(input, state);
  requireOpeningSettlement(state, draft);
  validateStoryEventInteractions(state, draft.story!,existingLegacyRecovery(state,draft));
  timeOutcome(state, draft, true);
  if (draft.variables) parseVariables(JSON.stringify(draft.variables.result), state, draft);
  if (draft.world) {
    const world = revalidateWorld(state, draft);
    // Optional diary suggestions can expire without invalidating the validated world changes.
    const saved = { ...draft.world.result };
    if (!world.diaryRequest) delete saved.diaryRequest;
    requireData(fingerprint(world) === fingerprint(saved), 'WORLD_NORMALIZATION', '世界候选需先保存程序校验后的完整成果元数据');
  }
  validateCommittedTime(state, draft);
  const projected = projectTurn(state, draft);
  for (const command of draft.variables?.result.commands ?? []) validateVariableWork(state, draft, projected, command);
  const commands = turnCommands(draft, state);
  requireData(
    new Set(commands.map((c) => c.commandId)).size === commands.length,
    'DUPLICATE_COMMAND',
    '跨阶段命令 ID 重复',
  );
}
