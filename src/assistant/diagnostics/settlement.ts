import { candidateStages, stageSwitch, type DraftStage, type TurnDraft } from '../../domain/drafts';
import { canContinueStory, continuationBlock, STORY_CONTINUATION_LIMIT } from '../../domain/storyContinuation';
import { awaitingPlayerAction } from '../../domain/turnCommit';
import { describeDomainUpdate } from '../../domain/updateDetails';
import { inspectDraft, inspectSettlement } from '../../domain/updateInspection';
import type { SkippedUpdate } from '../../domain/updateSettlement';
import { rejectedUpdateReason } from '../../ui/game/RejectedUpdates';
import { protectData } from '../privacy';
import type { ReadContext, ReadGame } from '../readContext';
import { textPage } from './records';

export function failureRows(draft?: TurnDraft) {
  return (draft?.failures ?? []).map(({ stage, storyRevision, errorCode, retryable, attempt }) => ({
    stage, storyRevision, errorCode, retryable,
    current: draft?.storyRevision === storyRevision && draft.stageStatus[stage] === 'failed',
    ...(stage === 'story' ? { attempt } : { executionRevision: attempt }),
  })).reverse();
}

function commands(candidate: NonNullable<TurnDraft[DraftStage]>) {
  const result = candidate.result;
  return 'commands' in result ? result.commands : [...result.worldCommands, ...result.taskCommands, ...result.eventCommands];
}

export interface DraftSelection {
  storyOffset?: number;
  inputOffset?: number;
  stage?: DraftStage;
  commandNumber?: number;
  commandOffset?: number;
}

export function workflowSummary(ctx: ReadContext, { state, draft }: ReadGame, selection: DraftSelection) {
  const { storyOffset, inputOffset, stage, commandNumber, commandOffset } = selection;
  const candidate = stage && draft?.[stage];
  const command = candidate && commandNumber && commands(candidate)[commandNumber - 1];
  const { workflow } = ctx;
  const settings = ctx.settings();
  const partial = draft?.storyPartial;
  const min = settings.prompts.minNarrativeChars;
  return {
    settledTurns: state.turnNumber, revision: state.revision, awaitingPlayerAction: awaitingPlayerAction(state, draft),
    workflowLabel: workflow?.workflowLabel, activeStage: workflow?.activeStage, busy: workflow?.busy,
    recovery: workflow?.diagnosticRecovery ?? '当前页面操作状态不可用，需查看工作流面板。',
    draft: draft && {
      turn: state.turnNumber + 1, settled: false, stageStatus: draft.stageStatus, storyRevision: draft.storyRevision,
      executionRevision: draft.executionRevision, draftRevision: draft.draftRevision, requestedStages: draft.requestedStages,
      storyAvailable: !!draft.story, narrativeChars: draft.story?.narrative.length, writing: draft.storyWriting?.source,
      input: inputOffset !== undefined ? textPage(ctx, draft.userInput, inputOffset) : undefined,
      command: command ? { stage, commandNumber, page: textPage(ctx,
        JSON.stringify(protectData(command, ctx.secrets), (key, value) => key === 'fingerprint' ? undefined : value), commandOffset ?? 0) } : undefined,
      story: storyOffset !== undefined && draft.story ? textPage(ctx, draft.story.narrative, storyOffset) : undefined,
      storyPartial: partial && {
        chars: partial.text.length, continuations: partial.continuations, limit: STORY_CONTINUATION_LIMIT,
        canContinueFromText: canContinueStory(draft, min), blockedBy: continuationBlock(draft, min),
      },
      stages: candidateStages.map(stage => {
        const candidate = draft[stage];
        const settlement = candidate?.result.settlement;
        return {
          stage, enabled: draft[stageSwitch[stage]], configured: settings.runtime[stageSwitch[stage]],
          cachedInactive: !!draft.inactiveCandidates?.[stage], validation: candidate?.validation,
          requestRevision: candidate?.requestRevision, candidateRevision: candidate?.candidateRevision,
          commands: candidate && commands(candidate).length, accepted: settlement?.accepted,
          skipped: settlement?.skipped.length, unresolved: candidate?.result.unresolved.length,
        };
      }),
      failures: failureRows(draft).slice(0, 6),
    },
  };
}

function skippedSummary(row: SkippedUpdate) {
  const detail = row.detail;
  return {
    commandNumber: row.commandIndex + 1, group: row.group, groupNumber: row.groupIndex + 1, category: row.category,
    field: row.field, reason: row.reason, explanation: rejectedUpdateReason(row),
    action: detail?.action, target: detail?.target, command: detail?.command, fields: detail?.fields, path: detail?.path,
    code: detail?.code, rule: detail?.rule, expected: detail?.expected, actual: detail?.actual,
    dependsOnCommand: detail?.dependsOn === undefined ? undefined : detail.dependsOn + 1,
    partial: detail?.partial, impact: detail?.partial === undefined ? '影响范围未保留' : detail.partial ? '部分字段' : '整条命令',
  };
}

export async function settlementPage(ctx: ReadContext, { state, instance, draft }: ReadGame,
  candidate: boolean, turn: number, stage: DraftStage | undefined, offset: number) {
  const journal = candidate ? undefined : state.journal[turn - 1];
  if (candidate ? !draft || turn !== state.turnNumber + 1 : !journal) return;
  const details = await ctx.repository?.loadWorkflowInspection(state.saveId, {
    instance: instance ?? null, revision: state.revision, draftRevision: draft?.draftRevision,
  }).catch(() => undefined);
  const pending = candidate && draft ? inspectDraft(draft, details?.draft) : undefined;
  const settled = journal && inspectSettlement(journal, details);
  const stages = candidateStages.filter(name => !stage || name === stage).map(name => {
    const item = pending?.[name];
    const report = item?.result.settlement ?? settled?.[name];
    const list = item && commands(item);
    return {
      stage: name, status: pending?.stageStatus[name], validation: item?.validation,
      commands: list?.slice(offset, offset + 10).map(row => {
        const { command, target, action, fields } = describeDomainUpdate(state, row, row.type);
        return { command, target, action, fields };
      }),
      commandCount: list?.length, unresolved: item?.result.unresolved.length,
      accepted: report?.accepted, skippedCount: report?.skipped.length, formatWarning: report?.formatWarning,
      skipped: report?.skipped.slice(offset, offset + 10).map(skippedSummary),
      gap: !report ? '本阶段没有留存结算报告，不能据此断言全部通过。'
        : report.skipped.some(row => !row.detail) ? '部分技术详情未留存，只能确认摘要。' : undefined,
    };
  });
  const total = Math.max(settled?.systemTaskIssues?.length ?? 0, ...stages.map(s => Math.max(s.commandCount ?? 0, s.skippedCount ?? 0)));
  return {
    turn, candidate, settled: !!journal, revision: journal?.revision, storyPresetId: journal?.storyPresetId,
    draftRevision: pending?.draftRevision, storyRevision: pending?.storyRevision, stages, deferred: settled?.deferred,
    systemTaskIssues: settled?.systemTaskIssues?.slice(offset, offset + 10), offset,
    nextOffset: offset + 10 < total ? offset + 10 : undefined,
  };
}
