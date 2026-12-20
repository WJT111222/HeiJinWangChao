import type { GenerationReceipt } from './generationReceipt';
import { useEffect, useRef, useState } from 'react';
import type { TurnDraft } from '../../domain/drafts';
import type { LegacyNotificationSelection } from '../../domain/events/legacyNotification';
import type { CompanionProfile } from '../../services/local/companionProfile';
import type { SaveRepository } from '../../services/storage/saveRepository';
import { withWorldbookLibrary, type StoryWorldview } from '../../services/worldbook/mainWorldview';
import { AiClient } from '../../services/ai/client';
import { readAiConfig } from '../../services/ai/configuration';
import { CredentialVault } from '../../services/ai/credentials';
import { StoryStage, storyError } from '../../workflows/storyStage';
import type { StoryProgress } from '../../workflows/storyStage';
import { captureRunInputs, executeWithAutoRetry } from '../../workflows/stageRetry';
import type { RetryNotice } from '../../workflows/stageRetry';
import { withHeldStageLock } from '../../workflows/stageGuard';
import type { Settings } from '../settings/model';
import { mayStartStory } from './storyGenerationPolicy';
import type { RuntimeLogReporter } from './runtimeLog';
import { invalidatePresetRetry, isPresetRetryLeaseCurrent, type PresetRetryLease } from '../../presets/tavern/hostState';

export function useStoryGeneration(
  repository: SaveRepository,
  draft: TurnDraft | undefined,
  settings: Settings,
  companionProfile: CompanionProfile | undefined,
  onSaved: (draft: TurnDraft) => void,
  onRuntimeEvent?: RuntimeLogReporter,
  expectedInstance?: string | null,
) {
  const [progress, setProgress] = useState<StoryProgress>();
  const [retry, setRetry] = useState<RetryNotice>();
  const [error, setError] = useState('');
  const errorTurn = useRef<string | undefined>(undefined);
  const turnKey = (value: TurnDraft | undefined) => value && `${value.saveId}:${value.turnId}:${value.storyRevision}`;
  const token = useRef(0);
  const running = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latest = useRef<StoryProgress | undefined>(undefined);
  const waitAbort = useRef<AbortController | undefined>(undefined);
  const activeStage = useRef<StoryStage | undefined>(undefined);
  const currentDraft = useRef(draft);
  const failedRevision = useRef<{ turnId: string; revision: number } | undefined>(undefined);
  const latestGenerate = useRef<typeof generate | undefined>(undefined);
  currentDraft.current = draft;
  useEffect(
    () => () => {
      token.current++;
      waitAbort.current?.abort();
      activeStage.current?.dispose();
      clearTimeout(timer.current);
    },
    [],
  );
  // openingTime：开局时间异常时重新 Roll 开局正文；worldview：按当前世界观重新生成正文。
  async function generate(selection?: LegacyNotificationSelection, replace?: 'openingTime' | 'worldview' | 'presetRetry', receipt?: GenerationReceipt) {
    if (!draft || running.current || (!selection && replace !== 'worldview' && !mayStartStory(draft)
      && !(replace === 'openingTime' && draft.turnKind === 'opening'))) return;
    running.current = true;
    errorTurn.current = turnKey(draft);
    const id = ++token.current;
    setError('');
    setRetry(undefined);
    onRuntimeEvent?.('story', 'started');
    setProgress({ phase: 'generating', narrative: '' });
    const controller = new AbortController();
    waitAbort.current = controller;
    let current = draft;
    let reported: unknown;
    try {
      const frozen = captureRunInputs({
        settings,
        config: readAiConfig(localStorage),
        vault: new CredentialVault(sessionStorage, localStorage),
        companionProfile,
      });
      const saved = await withHeldStageLock(draft.saveId, async (guard) => {
        const stage = new StoryStage(repository, new AiClient(), guard);
        activeStage.current = stage;
        const replacementRetry: { pending?: StoryWorldview } = {};
        try {
          return await executeWithAutoRetry({
            settings: frozen.settings,
            signal: controller.signal,
            onFailure: (failure) => {
              reported = failure;
              if (token.current === id) onRuntimeEvent?.('story', 'failed', failure, current.turnId, { retain: true });
            },
            onRetry: (notice) => {
              if (token.current !== id) return;
              clearTimeout(timer.current);
              timer.current = undefined;
              setRetry(notice);
              setProgress((currentProgress) => ({
                phase: 'retrying',
                narrative: currentProgress?.narrative ?? '',
                readingPhase: currentProgress?.readingPhase,
                planning: currentProgress?.planning,
                nativeReasoning: currentProgress?.nativeReasoning,
                compatibilityReasoning: currentProgress?.compatibilityReasoning,
              }));
            },
            run: attempt => stage.generate({
              automaticRetry: attempt > 1,
              draft: current, expectedInstance, replacementRetry,
              freshWorldview: (replace === 'worldview' || !!selection) && current === draft,
              presetRetry: replace === 'presetRetry',
              legacyNotificationSelection: selection,
              settings: frozen.settings,
              companionProfile: frozen.companionProfile,
              config: frozen.config,
              vault: frozen.vault,
              orderPreferences: frozen.orderPreferences,
              onFailureSaved: (savedDraft) => {
                current = savedDraft;
                if (receipt) receipt.saved = savedDraft;
                if (receipt?.signal.aborted) controller.abort();
                failedRevision.current = { turnId: savedDraft.turnId, revision: savedDraft.draftRevision };
                if (token.current === id) onSaved(savedDraft);
              },
              onProgress: (next) => {
                if (token.current !== id) return;
                setRetry(undefined);
                const bodyStarted = next.readingPhase === 'body' && latest.current?.readingPhase !== 'body';
                latest.current = next;
                if (next.phase === 'saving' || bodyStarted) {
                  clearTimeout(timer.current);
                  timer.current = undefined;
                  setProgress(next);
                } else if (!timer.current) {
                  timer.current = setTimeout(() => {
                    timer.current = undefined;
                    if (token.current === id) setProgress(latest.current);
                  }, 50);
                }
              },
            }),
          });
        } finally {
          stage.dispose();
          const lease = replacementRetry.pending;
          if (lease) await withWorldbookLibrary(lib => lib.forgetGeneration(lease.saveId, lease.owner, lease.generation)).catch(() => {});
          if (activeStage.current === stage) activeStage.current = undefined;
        }
      });
      if (receipt) receipt.saved = saved;
      if (token.current === id) {
        onSaved(saved);
        onRuntimeEvent?.('story', 'completed');
      }
    } catch (failure) {
      if (receipt) receipt.failure = storyError(failure);
      if (token.current === id) {
        setError(storyError(failure));
        if (failure !== reported) onRuntimeEvent?.('story', 'failed', failure);
      }
    } finally {
      if (waitAbort.current === controller) waitAbort.current = undefined;
      clearTimeout(timer.current);
      timer.current = undefined;
      running.current = false;
      setProgress(undefined);
      setRetry(undefined);
    }
  }
  function cancel() {
    const stage = activeStage.current;
    if (stage && !stage.cancel()) return;
    if (!stage && !waitAbort.current) return;
    invalidatePresetRetry();
    waitAbort.current?.abort();
    token.current++;
    errorTurn.current = turnKey(draft);
    setError('请求已取消，已保存的正文草稿保持不变。');
    onRuntimeEvent?.('story', 'cancelled');
  }
  latestGenerate.current = generate;
  /** Called by the bundled preset's /trigger button after its secondary diagnosis finishes. */
  async function requestPresetRetry(force = false, lease?: PresetRetryLease) {
    const turnId = currentDraft.current?.turnId;
    if (!turnId) throw new Error('当前没有可重新生成的回合');
    for (let i = 0; i < 200; i++) {
      if (lease && !isPresetRetryLeaseCurrent(lease)) return;
      const now = currentDraft.current;
      if (!now || now.turnId !== turnId) return;
      const failure = failedRevision.current;
      if (!running.current && (!failure || failure.turnId !== turnId || now.draftRevision >= failure.revision)) {
        if (!force && now.story && now.stageStatus.story === 'ready') return;
        if (lease && !isPresetRetryLeaseCurrent(lease)) return;
        // Only the script's automatic self-heal carries a lease. Explicit rewrites use today's settings.
        await latestGenerate.current?.(undefined, lease && !force ? 'presetRetry' : 'worldview');
        return;
      }
      await new Promise<void>(resolve => setTimeout(resolve, 50));
    }
    throw new Error('等待正文回合结束超时');
  }
  return { generate, requestPresetRetry, cancel, progress, retry, error: errorTurn.current === turnKey(draft) ? error : '' };
}
