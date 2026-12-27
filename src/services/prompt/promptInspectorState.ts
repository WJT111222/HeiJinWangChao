import type { GameState } from '../../domain/state';
import type { ComposeInput } from '../../prompts/context';
import { contextStatistics } from '../../prompts/statistics';
import { composeSystemShop } from '../../workflows/systemShop';
import { captureAssistantSelection } from '../../presets/library';
import { isOracleId } from '../../presets/meowssiah/versions';
import { nativeDeliveryId } from '../../presets/settings';
import { browserPromptOrder, type OrderPreferences } from '../../prompts/order';
import { buildStagePreviews, inspectionStages, type StagePreview } from '../../prompts/preview';
import { defaultAiConfig, readAiConfig, type AiStage } from '../ai/configuration';
import { browserCredentials } from '../ai/credentials';
import { redactInspection, type RequestInspection } from '../ai/inspection';
import { loadCompanionProfile } from '../local/companionProfile';
import type { SaveRepository } from '../storage/saveRepository';
import { loadMainWorldview } from '../worldbook/mainWorldview';

export function inspectorConfiguration() {
  try {
    return readAiConfig(localStorage);
  } catch {
    return defaultAiConfig();
  }
}

type Preview = Extract<StagePreview, { ok: true }>;
export type ReadablePreview = {
  injection?:Preview['injection'];
  prompt: Pick<Preview['prompt'], 'messages' | 'messageSources'> & {
    modules: Pick<Preview['prompt']['modules'][number], 'id' | 'customized'>[];
  };
  statistics: Preview['statistics'];
};

export async function shopPromptPreview(state: GameState): Promise<ReadablePreview> {
  const { messages, modules } = await composeSystemShop(state);
  return {
    prompt: {
      messages: redactInspection(messages, browserCredentials()),
      messageSources: messages.map(message => modules.filter(module => module.role === message.role).map(module => module.id)),
      modules,
    },
    statistics: contextStatistics(messages),
  };
}

type PreviewOptions = {
  settings: ComposeInput['settings'];
  mode: ComposeInput['mode'];
  domains: string[];
  orders: OrderPreferences;
  config: ReturnType<typeof inspectorConfiguration>;
};

// 当前档使用已保存的顺序与真实回合。高级页保留本次手选的模式、变量域和临时排序。
export async function prepareInspectorPreviews(
  repository: SaveRepository,
  target: string,
  { state, draft, instance }: Awaited<ReturnType<SaveRepository['loadGame']>>,
  captured: PreviewOptions,
  live: boolean,
) {
  const actualMode = draft?.turnKind ?? (state.turnNumber ? 'regular' : 'opening');
  const companionProfile = loadCompanionProfile(localStorage, state);
  const preset = live && captureAssistantSelection();
  const [historyActions, oracle] = await Promise.all([
    preset && preset !== nativeDeliveryId && state.journal.length
      ? repository.recentStoryActions(state, captured.settings.memory.immediateWindowSize) : undefined,
    typeof preset === 'object' && isOracleId(preset?.definition.id) ? repository.readOracleNote(target) : undefined,
  ]);
  const result = await buildStagePreviews(
    {
      state,
      draft,
      settings: captured.settings,
      mode: live ? actualMode : captured.mode,
      domains: live ? undefined : captured.domains,
      orderPreferences: live ? browserPromptOrder() : captured.orders,
      userInput: draft?.userInput ?? '',
      companionProfile,
      historyActions,
      oracleNote: oracle?.note?.text,
    },
    captured.config,
    draft && (() => repository.prepareWorldview(draft, true, instance ?? null).then(source => source.worldview)),
    async () => loadMainWorldview(await repository.readOfficialEdition(target, instance ?? null)),
  );
  return { actualMode, result };
}

export function redactStagePreviews(result: Record<AiStage, StagePreview>) {
  const safeResult = redactInspection(result, browserCredentials());
  for (const value of inspectionStages) {
    const original = result[value], safePreview = safeResult[value];
    if (original.ok && safePreview.ok) {
      safePreview.contentRedacted = safePreview.prompt.messages.some(
        (message, index) => message.content !== original.prompt.messages[index].content,
      );
    }
  }
  return safeResult;
}

// 记忆按高级页选档筛选。阶段与商城跟随当前页面，不将首条连接测试冒充阶段快照。
export function inspectorRequests(
  records: readonly RequestInspection[],
  { stage, mode, selectedSave, saveId, requestId }: {
    stage: AiStage;
    mode: PreviewOptions['mode'];
    selectedSave?: string;
    saveId: string;
    requestId: string;
  },
) {
  const stageRecords = records.filter(
    (record) =>
      record.scope?.kind === 'stage' &&
      record.stage === stage &&
      record.scope.mode === mode &&
      (!selectedSave || record.scope.saveId === selectedSave),
  );
  const connectionRecords = records.filter((record) => !record.scope);
  const shopRecords = records.filter(record => record.scope?.kind === 'system-shop' && record.scope.saveId === selectedSave);
  const memoryRecords = records.filter((record) => record.scope?.kind === 'memory' && (!saveId || record.scope.saveId === saveId));
  const creationRecords = records.filter(record => record.scope?.kind === 'creation');
  const availableRecords = [...stageRecords, ...shopRecords, ...memoryRecords, ...creationRecords, ...connectionRecords];
  const actual = availableRecords.find((record) => record.id === requestId) ?? stageRecords[0] ?? creationRecords[0];
  return { stageRecords, shopRecords, availableRecords, actual };
}
