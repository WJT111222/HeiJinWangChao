import { configureTurnStages, type TurnDraft } from '../domain/drafts';
import type { GameState } from '../domain/state';
import { canContinueStory, storyPartialVisible } from '../domain/storyContinuation';
import type { AiStage } from '../services/ai/configuration';
import { AiError } from '../services/ai/errors';
import { requestSnapshot } from '../services/ai/snapshot';
import { revalidateVariables, revalidateWorld } from '../services/validation/aiOutputs';
import type { Settings } from '../ui/settings/model';
import type { TurnInput } from './turnCoordinator';

function storyReady(draft: TurnDraft) {
  return Boolean(draft.story && draft.stageStatus.story === 'ready');
}
function variableReady(draft: TurnDraft) {
  return draft.stageStatus.variables === 'ready' && draft.variables?.validation === 'validated';
}
function worldReady(draft: TurnDraft) {
  return ['ready', 'preview'].includes(draft.stageStatus.world) && Boolean(draft.world);
}

// 旧稿续写保留原配置，正文成功后才切换。世界观来源始终以配置前的库中草稿核对。
export function resumePlan(current: TurnDraft, runtime: Settings['runtime'], consent: TurnInput['consent']) {
  const configured = configureTurnStages(current, runtime);
  const draft = consent ? current : configured;
  return { configured, draft, restoreWorldview: storyReady(draft) || Boolean(draft.storyPartial) };
}

function stageOrder(draft: TurnDraft, runtime: Settings['runtime']): AiStage[] {
  const needed: AiStage[] = [];
  if (!storyReady(draft)) needed.push('story');
  if (runtime.useEntityStage && (!draft.entities || needed.includes('story'))) needed.push('entities');
  if (runtime.useVariableStage && (!variableReady(draft) || needed.length > 0)) needed.push('variables');
  if (runtime.useWorldStage && (!worldReady(draft) || needed.length > 0)) needed.push('world');
  return needed;
}

export function stagePlan(
  state: GameState, draft: TurnDraft,
  { settings, config, vault }: Pick<TurnInput, 'settings' | 'config' | 'vault'>,
  consent?: TurnInput['consent'],
): AiStage[] {
  // 复用之前的结果前重新执行安全验证，不只信任持久化的 validated 字样。
  if (variableReady(draft)) revalidateVariables(state, draft);
  if (worldReady(draft)) revalidateWorld(state, draft);
  const needed = stageOrder(draft, settings.runtime);
  // 全部所需路由及凭证在首次付费前检查，关闭/已经合法完成的阶段不要求配置。
  if (needed.includes('story') && storyPartialVisible(draft) && !draft.storyPartial?.writing
    && (!consent || !canContinueStory(draft, settings.prompts.minNarrativeChars)))
    throw new AiError('configuration', undefined, { fieldPath: 'tavern.writing_unknown' });
  for (const stage of needed) requestSnapshot(config, stage, vault);
  return needed;
}
