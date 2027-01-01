import { afterEach, expect, it } from 'vitest';
import { candidateStages, createTurnDraft, TurnDraftSchema, workflowStages } from '../domain/drafts';
import { promptManifest, PromptManifestSchema } from '../prompts/manifest';
import { inspectionStages } from '../prompts/preview';
import { AiError, safeAiError } from '../services/ai/errors';
import { stageResponses } from '../services/ai/stageResponses';
import { FeedbackCorrelation, linkedResponseId, linkMemoryFeedback } from '../services/feedback/report';
import { runtimeLogEvent } from '../ui/game/runtimeLog';
import { story } from './fixtures/game';

const stages = ['story', 'entities', 'variables', 'world'] as const;
const failure = (stage: string) => ({ stage, attempt: 1, storyRevision: 0, errorCode: 'timeout', retryable: true });

it('候选不含正文，预览按四阶段顺序使用独立副本', () => {
  expect(workflowStages).toEqual(stages);
  expect(candidateStages).toEqual(['entities', 'variables', 'world']);
  expect(inspectionStages).toEqual(stages);
  expect(inspectionStages).not.toBe(workflowStages);
});

it('清单按主阶段顺序分别检查开局和普通回合，记忆与剧场不参与', () => {
  const modules = promptManifest.modules.filter(module => !module.id.startsWith('stages.'));
  const result = PromptManifestSchema.safeParse({ ...promptManifest, modules });
  expect(result.error?.issues.map(issue => issue.message)).toEqual(
    stages.flatMap(stage => [expect.stringContaining(`${stage}/opening`), expect.stringContaining(`${stage}/regular`)]),
  );
});

it('草稿失败记录只接受四个主阶段', () => {
  const draft = createTurnDraft('save-a', 0, 'turn-a', 'regular', '前进');
  const failures = stages.map(failure);
  expect(TurnDraftSchema.parse({ ...draft, failures }).failures).toEqual(failures);
  for (const stage of ['memory', 'theater', 'commit', 'workflow', 'blackbook-refresh', 'system-shop-refresh', 'unknown'])
    expect(TurnDraftSchema.safeParse({ ...draft, failures: [failure(stage)] }).success, stage).toBe(false);
});

it('没有实体开关的旧草稿保留正文失败，按原开关重置下游', () => {
  const restored = TurnDraftSchema.parse({
    saveId: 'save-a', turnId: 'turn-a', baseSaveRevision: 0, draftRevision: 3, storyRevision: 1,
    turnKind: 'regular', userInput: '前进', story, useVariableStage: true, useWorldStage: false,
    stageStatus: { story: 'ready', variables: 'failed', world: 'skipped' },
    failures: [failure('story'), { ...failure('variables'), storyRevision: 1 }],
  });
  expect(restored.story).toEqual(story);
  expect(restored.failures).toEqual([failure('story')]);
  expect(restored.useEntityStage).toBe(true);
  expect(restored.stageStatus).toEqual({ story: 'ready', entities: 'pending', variables: 'pending', world: 'skipped' });
});

afterEach(() => stageResponses.clear());

it('记忆总结即使有回合和匹配的错误码，也只能按显式响应 ID 关联反馈', () => {
  const ids = { saveId: 'save-a', turnId: 'turn-a', stage: 'memory' as const };
  const scope = { saveRef: 'a', turnRef: 'b' };
  const correlation = new FeedbackCorrelation();
  correlation.record(runtimeLogEvent(1, 'memory', 'started', undefined, scope), ids.saveId, ids.turnId);
  const error = new AiError('empty');
  const id = stageResponses.begin(ids);
  stageResponses.update(id, { status: 'failed', error: safeAiError(error) }, []);
  const entry = runtimeLogEvent(2, 'memory', 'failed', error, scope);
  correlation.record(entry, ids.saveId, ids.turnId);
  expect(linkedResponseId(entry)).toBeUndefined();
  linkMemoryFeedback(entry, id, ids.saveId);
  expect(linkedResponseId(entry)).toBe(id);
});
