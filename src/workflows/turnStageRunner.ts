import { fingerprint } from '../domain/commands';
import { DataError } from '../domain/common';
import { configureTurnStages, type TurnDraft } from '../domain/drafts';
import { canContinueStory } from '../domain/storyContinuation';
import type { AiClient } from '../services/ai/client';
import type { AiStage } from '../services/ai/configuration';
import { AiError, isContinuationDeliveryUnknown } from '../services/ai/errors';
import { carryFailureDiagnostic, markRetryIssued, noteRetryDecision, readFailureDiagnostic } from '../services/ai/failureDiagnostic';
import type { StageGuard } from './stageGuard';
import { planRetry, retryStopError, waitForRetry, extendedStageRetryable, transientStageError } from './stageRetry';
import { StoryStage } from './storyStage';
import type { TurnCoordinator, TurnInput, TurnOutcome } from './turnCoordinator';
import { assembleTurnOutcome } from './turnOutcome';
import { resumePlan, stagePlan } from './turnStagePlan';
import { VariableStage } from './variableStage';
import { WorldStage } from './worldStage';

export interface ActiveTurn {
  cancelled: boolean;
  controller: AbortController;
  stage?: StoryStage | VariableStage | WorldStage;
  release: () => void;
}

interface StageRun extends Pick<TurnInput, 'draft' | 'settings' | 'config' | 'vault' | 'orderPreferences' | 'companionProfile'> {
  input: TurnInput;
  repository: ConstructorParameters<typeof TurnCoordinator>[0];
  client: AiClient;
  attempt: ActiveTurn;
  check: () => void;
  guard: () => StageGuard;
}

function stageRetry(
  error: unknown, stage: AiStage, number: number, draft: TurnDraft,
  continueStory: boolean, settings: TurnInput['settings'], input: TurnInput,
) {
  if (error instanceof DataError && readFailureDiagnostic(error)?.openingTime) throw error;
  if (stage === 'story' && input.consent && !input.consent.sent) throw error;
  // StoryStage 已在同一请求依据下保存失败草稿（含世界观来源），这里读取的是保存后的草稿。
  const continuationStops = stage === 'story' && (Boolean(input.consent) || continueStory && error instanceof AiError && error.code !== 'cancelled'
    && !canContinueStory(draft, settings.prompts.minNarrativeChars));
  if (!(error instanceof AiError && error.code === 'cancelled')) {
    const plan = continuationStops ? { action: 'stop' as const, reason: 'not_retryable' as const } : planRetry(error, settings, number);
    noteRetryDecision(error, settings, number, plan, settings.runtime.failureAutoRetry ? extendedStageRetryable(error) : transientStageError(error));
    input.onAttemptFailure?.(stage, error);
  }
  if (stage === 'story' && input.consent && isContinuationDeliveryUnknown(error)) throw error;
  // 续写次数已用完：停下并保留已写部分，由玩家决定是否重新生成。
  if (stage === 'story' && (input.consent || continueStory && !canContinueStory(draft, settings.prompts.minNarrativeChars))) throw error;
  const plan = planRetry(error, settings, number);
  if (plan.action === 'stop') {
    const stopped = plan.reason === 'retry_after' && error instanceof AiError ? retryStopError(error) : error;
    if (stopped !== error) carryFailureDiagnostic(error, stopped);
    throw stopped;
  }
  return plan;
}

// 直接作为整轮浏览器锁的工作函数，所有阶段及重试共享同一个可更新的草稿。
export async function runTurnStages(run: StageRun): Promise<TurnOutcome> {
  const { input, settings, config, vault, orderPreferences, companionProfile, repository, client, attempt, check, guard } = run;
  let { draft } = run;
  const reread = async () => {
    const [state, stored] = await Promise.all([
      repository.load(draft.saveId),
      repository.loadDraft(draft.saveId),
    ]);
    check();
    if (
      !stored ||
      fingerprint(stored) !== fingerprint(draft) ||
      state.revision !== draft.baseSaveRevision ||
      state.journal.some((entry) => entry.turnId === draft.turnId) ||
      (draft.turnKind === 'opening' && state.turnNumber !== 0)
    )
      throw new DataError('DRAFT_CONFLICT', '存档或草稿已改变，请重新读取');
    draft = stored;
    return state;
  };
  if (input.expectedInstance !== undefined) {
    const { instance } = await repository.loadGame(draft.saveId);
    if ((instance ?? null) !== input.expectedInstance) throw new DataError('DRAFT_CONFLICT', '存档已被替换，请重新读取。');
  }
  const state = await reread();
  const saved = (next: TurnDraft) => {
    check();
    draft = next;
    input.onDraft?.(next);
  };
  const beforeConfiguration = draft;
  const resume = resumePlan(draft, settings.runtime, input.consent);
  draft = resume.draft;
  const { configured } = resume;
  if (resume.restoreWorldview) await repository.prepareWorldview(beforeConfiguration, true);
  const needed = stagePlan(state, draft, run, input.consent);
  if (!input.consent && configured.draftRevision !== beforeConfiguration.draftRevision) {
    saved(await repository.saveDraft(configured, beforeConfiguration.draftRevision, attempt.controller.signal, beforeConfiguration));
    check();
  }
  // 本次运行是否续写在开始时固定（玩家点「续写正文」）：自动重试也只能续写，绝不悄悄改成从头生成。
  const continueStory = canContinueStory(draft, settings.prompts.minNarrativeChars);
  const story = new StoryStage(repository, client, guard());
  const entities = new VariableStage(repository, client, guard(), 'entities');
  const variables = new VariableStage(repository, client, guard());
  const world = new WorldStage(repository, client, guard());
  for (const stage of needed) {
    let previousFailure: unknown;
    for (let number = 1; ; number += 1) {
      await reread();
      check();
      if (previousFailure) markRetryIssued(previousFailure);
      const onProgress = (phase: 'generating' | 'saving', narrative?: string) => {
        check();
        input.onProgress?.({ stage, phase, attempt: number, narrative });
      };
      try {
        const common = { draft, expectedInstance: input.expectedInstance, settings, config, vault, orderPreferences };
        if (stage === 'story') {
          attempt.stage = story;
          saved(
            await story.generate({
              ...common,
              companionProfile,
              continuation: continueStory, consent: input.consent,
              automaticRetry: number > 1,
              onFailureSaved: saved,
              onProgress: (progress) => {
                check();
                input.onProgress?.({ stage, attempt: number, ...progress });
              },
            }),
          );
          if (input.consent) {
            const next = configureTurnStages(draft, settings.runtime);
            if (next.draftRevision !== draft.draftRevision)
              saved(await repository.saveDraft(next, draft.draftRevision, attempt.controller.signal, draft));
          }
        } else {
          const runner = stage === 'entities' ? entities : stage === 'variables' ? variables : world;
          attempt.stage = runner;
          saved(await runner.generate({
            ...common,
            candidateFailure: previousFailure,
            allowClockRepair: number <= settings.runtime.maxAutoRetries,
            onDraft: saved,
            onProgress,
          }));
        }
        check();
        attempt.stage = undefined;
        break;
      } catch (error) {
        check();
        attempt.stage = undefined;
        const plan = stageRetry(error, stage, number, draft, continueStory, settings, input);
        previousFailure = error;
        // 失败记录由原执行器 CAS 保存；如果其他标签已写入，不能接受它的新版本重试。
        await reread();
        await waitForRetry(plan.ms, attempt.controller.signal, (remainingMs) => {
          check();
          input.onProgress?.({
            stage,
            phase: 'retrying',
            attempt: number + 1,
            retry: { count: plan.retryIndex, max: plan.max, reason: plan.reason, remainingMs },
          });
        });
      }
    }
  }
  const finalState = await reread();
  return assembleTurnOutcome(finalState, draft);
}
