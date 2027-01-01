import { selectVariableDomains } from './variableDomains';
import { selectWorldDomains } from './worldDomains';
import { workflowStages } from '../domain/workflowStages';
import { projectTurn } from '../domain/turnProjection';
import { usesSpreset } from '../presets/spreset/definition';
import { captureAssistantSelection } from '../presets/library';
import { promptReady, tavernGeneration, type GenerationType } from '../presets/tavern/events';
import { prepareWorldbookRequest, type InjectionReport } from '../services/worldbook/injection';
import { storyTriggerInput } from '../services/worldbook/storyWorldbook';
import { insertPlayerWorldbook } from './playerWorldbook';
import { loadMainWorldview } from '../services/worldbook/mainWorldview';
import { composePrompt } from './composer';
import { isStableContextMessage } from './contextMessage';
import type { ComposeInput } from './context';
import { contextStatistics } from './statistics';
import { windowRisk } from './budgetInspection';
import { isGeminiCompatible, type AiConfig, type AiStage } from '../services/ai/configuration';
import { cotSupported, resolveModelRoute } from '../services/ai/snapshot';
import { safeAiError } from '../services/ai/errors';

export const inspectionStages: AiStage[] = [...workflowStages];
export function previewRoute(config: AiConfig, stage: AiStage) {
  try {
    const { channel, model } = resolveModelRoute(config, stage);
    return {
      configured: true,
      output: channel.parameters.maxOutputTokens,
      channelName: channel.name,
      channelId: channel.id,
      protocol: channel.protocol,
      model,
      cotAllowed: cotSupported(channel, model, stage),
      window: windowRisk(0),
    };
  } catch {
    return {
      configured: false,
      channelName: '未配置可用路由',
      channelId: '',
      protocol: '',
      model: '未知',
      cotAllowed: false,
      window: windowRisk(0),
    };
  }
}
export type StagePreview =
  | {
      ok: true;
      prompt: Awaited<ReturnType<typeof composePrompt>>;
      route: ReturnType<typeof previewRoute>;
      statistics: ReturnType<typeof contextStatistics>;
      contentRedacted?: boolean;
      injection?: InjectionReport;
    }
  | { ok: false; reason: string };
export function previewRequirement(
  input: Pick<ComposeInput, 'stage' | 'mode' | 'state' | 'draft'>,
) {
  if (!input.state) return '没有已选存档，无法组装游戏上下文。';
  if (input.stage === 'story') return undefined;
  if (!input.draft?.story || input.draft.stageStatus.story !== 'ready')
    return '缺少已选定的正文草稿。正文就绪后可查看此阶段的组装。';
  if (input.draft.turnKind !== input.mode)
    return '现有草稿的回合模式不匹配，不能伪造另一种模式的阶段数据。';
  if (
    (input.stage === 'entities' && !input.draft.useEntityStage) ||
    (input.stage === 'variables' && !input.draft.useVariableStage) ||
    (input.stage === 'world' && !input.draft.useWorldStage)
  )
    return '该阶段在草稿执行尝试中已关闭，需要显式补算后才能组装。';
  return undefined;
}
async function previewInjection(input: ComposeInput, prompt: Awaited<ReturnType<typeof composePrompt>>, type: GenerationType, scripted: boolean, output?: number) {
  const { foundation, talent, presetHistory, messages } = prompt;
  const base = messages.filter(message => message !== foundation && message !== talent);
  const ready = scripted ? await tavernGeneration(type, undefined, true, 0, () => promptReady(base, true)) : base;
  const {playerWorldbook,report} = await prepareWorldbookRequest({
    channel:input.stage, view:input.worldview!, scan:storyTriggerInput(input,type), messages:ready,
    foundation, talent, history:presetHistory, output, preview:true,
  });
  return {messages:[...insertPlayerWorldbook(ready,playerWorldbook)], injection:report};
}
export async function previewStoryMessages(input: ComposeInput, prompt: Awaited<ReturnType<typeof composePrompt>>, type: GenerationType, scripted: boolean) {
  return (await previewInjection(input,prompt,type,scripted)).messages;
}

export async function buildStagePreviews(input: Omit<ComposeInput, 'stage'>, config: AiConfig,
  readOriginal?: () => Promise<NonNullable<ComposeInput['worldview']>>,
  readCurrent: () => ReturnType<typeof loadMainWorldview> = loadMainWorldview) {
  let original: ReturnType<typeof loadMainWorldview> | undefined;
  const entries = await Promise.all(
    inspectionStages.map(async (stage): Promise<[AiStage, StagePreview]> => {
      const selected = { ...input, stage };
      const missing = previewRequirement(selected);
      if (missing) return [stage, { ok: false, reason: missing }];
      const route = previewRoute(config, stage);
      try {
        const draft = stage === 'story' && input.draft?.turnKind !== input.mode ? undefined : input.draft;
        const domains = selected.domains ?? (draft && (stage === 'entities' || stage === 'variables')
          ? selectVariableDomains(input.state, draft, stage).domains
          : draft && stage === 'world' ? selectWorldDomains(projectTurn(input.state, draft), draft).domains : undefined);
        const captured = { ...selected, domains, draft, worldview: selected.worldview ??
          (stage !== 'story' && readOriginal ? await (original ??= readOriginal()) : await readCurrent()), cotAllowed: route.cotAllowed };
        const preset = stage === 'story' ? captureAssistantSelection() : null;
        const prompt = await composePrompt(captured, preset);
        const type = draft?.story || draft?.storyPartial || draft?.failures.some(f => f.stage === 'story') ? 'regenerate' : 'normal';
        const {messages,injection} = await previewInjection(captured,prompt,type,!!preset && !usesSpreset(preset),route.output);
        {
          // Hooks may clone or change messages. Label exact matches only; preserve the final order.
          const sources = new Map<string, string[]>();
          const references = new Map(prompt.messages.map((message, index) => [message, prompt.messageSources[index]]));
          for (const [message, ids] of references) {
            const key = JSON.stringify(message);
            sources.set(key, sources.has(key) ? [] : ids);
          }
          prompt.messages = messages;
          prompt.messageSources = messages.map(message => references.get(message) ?? sources.get(JSON.stringify(message)) ?? []);
        }
        if ((isGeminiCompatible(route.protocol) || route.protocol === 'anthropic') &&
            prompt.messages.some(message => message.role === 'user' && isStableContextMessage(message.content))) {
          // These protocols send system rules in a standalone field before the conversation.
          const entries = prompt.messages.map((message, index) => ({ message, sources: prompt.messageSources[index] }));
          const ordered = [...entries.filter(({ message }) => message.role === 'system'),
            ...entries.filter(({ message }) => message.role !== 'system')];
          prompt.messages = ordered.map(({ message }) => message);
          prompt.messageSources = ordered.map(({ sources }) => sources);
        }
        return [stage, { ok: true, prompt, route, injection, statistics: contextStatistics(prompt.messages) }];
      } catch (error) {
        return [stage, { ok: false, reason: safeAiError(error).message }];
      }
    }),
  );
  return Object.fromEntries(entries) as Record<AiStage, StagePreview>;
}
