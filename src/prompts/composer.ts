import { storyPacing } from './storyPacing';
import { adventureText } from './adventureText';
import { commentEntry } from '../presets/meowssiah/config';
import { isOracleId } from '../presets/meowssiah/versions';
import { literaryPreset, captureAssistantSelection, resolveStoryPreset, type AssistantSelection, type PresetSelection } from '../presets/library';
import { sha256Hex } from '../domain/worldbook/canonical';
import { storyModuleText } from './literaryStory';
import { nativeDeliveryId } from '../presets/settings';
import { deliveryContext, checkDeliveryBoundaries } from '../presets/nativeDelivery';
import { assemblePreset } from '../presets/messages';
import { storyMaterials } from '../presets/storyMaterials';
import { narrativeRange } from '../ui/settings/model';
import { openingTimeSelection } from '../domain/openingTime';
import { selectPromptModules } from './selection';
import { projectPromptOrder } from './order';
import type { PromptModule } from './manifest';
import { readPromptResource } from './loader';
import { promptOverride, promptOverrides } from './overrides';
import { checkedInput, contextFor, contextMessage, worldWeekday } from './context';
import type { ComposeInput } from './context';
import { STABLE_CONTEXT_TAG } from './contextMessage';
import type { AiMessage } from '../services/ai/protocols';
import { estimateTokens } from './statistics';
import { foundationMessage, insertPlayerWorldbook } from './playerWorldbook';
import { formatTailMessage } from './formatTail';
import { systemFlowBlock } from './systemFlow';
import { AiError } from '../services/ai/errors';
import { markVariableContextFailure, withVariableContext } from '../services/ai/variableContextDiagnostic';

export interface ModuleRecord {
  id: string;
  version: string;
  contentSha256: string;
  role: AiMessage['role'];
  order: number;
  characters: number;
  estimatedTokens: number;
  customized?: boolean;
}
/**
 * 模型服务的提示缓存按「与上一回合一字不差的开头」计费：从第一个变化的字符起后面全部重新计算。
 * 原生请求将这些字段放在独立容器中，后接按回合启用的模块及动态上下文。
 */
export const STABLE_CONTEXT_KEYS = ['COMMAND_CATALOG', 'TEXT_COMMAND_CATALOG', 'OPENING_CITY', 'PROTAGONIST_TALENT', 'PROTAGONIST_FACTION', 'HAREM_WORLD_POLICY', 'NPC_KNOWLEDGE_POLICY', 'TURN_TIME_POLICY', 'PROMPT_SETTINGS'] as const;
export const FIRST_DYNAMIC_CONTEXT_KEY = 'CURRENT_TIME';
function cacheFriendlyContext(context: Record<string, unknown>, extra: { PROMPT_SETTINGS: unknown; CURRENT_TIME: unknown }) {
  const all: Record<string, unknown> = { ...context, PROMPT_SETTINGS: extra.PROMPT_SETTINGS };
  const stable: Record<string, unknown> = {};
  const dynamic: Record<string, unknown> = { [FIRST_DYNAMIC_CONTEXT_KEY]: extra.CURRENT_TIME };
  for (const key of STABLE_CONTEXT_KEYS) if (key in all) stable[key] = all[key];
  for (const [key, value] of Object.entries(all)) if (!(key in stable) && !(key in dynamic)) dynamic[key] = value;
  return { stable, dynamic };
}

function turnScoped(module: PromptModule) {
  return module.activation === 'phone-moment-actions' || module.activation === 'phone-moments'
    || module.activation === 'history-recording' || module.activation === 'relevant-domain';
}
function outgoingPromptSettings(prompts: ComposeInput['settings']['prompts']) {
  const { difficulty, playerInstructions, ...rest } = prompts;
  void difficulty;
  void playerInstructions;
  return rest;
}
export async function composePrompt(
  unchecked: ComposeInput,
  selection: AssistantSelection = unchecked.stage === 'story' ? captureAssistantSelection() : null,
) {
  return compose(unchecked, literaryPreset(selection), selection === nativeDeliveryId);
}
/** 正式Variables及离线预览共用同一组装器；组装本身不请求模型或写库。 */
export async function composeTextVariablesPrompt(input: ComposeInput & { stage: 'variables' }) {
  if (input.stage !== 'variables') throw new AiError('configuration');
  try { return await compose(input); }
  catch (error) { throw markVariableContextFailure(error, 'composer.assemble'); }
}
async function compose(unchecked: ComposeInput, selection: PresetSelection = null, nativeDelivery = false) {
  const input = checkedInput(unchecked);
  const customText = promptOverrides();
  const selected = withVariableContext(input.stage, 'composer.modules', () => selectPromptModules(input));
  if (input.orderOverrides && input.orderPreferences) throw new AiError('configuration');
  const overrides =
    input.orderOverrides ?? projectPromptOrder(input.orderPreferences ?? {}, selected);
  for (const [id, order] of Object.entries(overrides)) {
    const module = selected.find((m) => m.id === id);
    if (!module?.reorderable || !Number.isInteger(order)) throw new AiError('configuration');
  }
  for (const group of new Set(selected.filter((m) => m.reorderable).map((m) => m.orderGroup))) {
    const members = selected.filter((m) => m.reorderable && m.orderGroup === group);
    const current = members.map((m) => overrides[m.id] ?? m.defaultOrder).sort((a, b) => a - b);
    const slots = members.map((m) => m.defaultOrder).sort((a, b) => a - b);
    if (current.join() !== slots.join()) throw new AiError('configuration');
  }
  const order = (m: PromptModule) => overrides[m.id] ?? m.defaultOrder;
  selected.sort((a, b) => order(a) - order(b) || a.id.localeCompare(b.id));
  if (
    new Set(selected.map((m) => m.id)).size !== selected.length ||
    new Set(selected.map((m) => m.path)).size !== selected.length
  )
    throw new AiError('configuration');
  const context = withVariableContext(input.stage, 'context.turn', () => contextFor(input));
  if (input.stage === 'story' && !selection) Object.assign(context, storyPacing(input.state));
  const clock =
    typeof context.worldClock === 'string' ? context.worldClock : input.state.openingTimePending
      ? input.stage === 'variables' || input.stage === 'world' ? openingTimeSelection(input.state, input.draft!, input.stage === 'variables' ? [] : undefined)?.endAt : undefined
      : input.state.worldClock;
  const replacements: Record<string, string | number | undefined> = {
    playerName: input.state.protagonist.name,
    worldClock: clock ?? '开局时间待确认（由本次正文按玩家设定或剧情确定）',
    worldWeekday: clock ? worldWeekday(clock) : '待开局日期确定后由程序计算',
    minNarrativeChars: input.settings.prompts.minNarrativeChars,
    maxNarrativeChars: narrativeRange(input.settings.prompts).max,
    immediateMemoryTurns: input.settings.memory.immediateWindowSize,
    npcId: input.npcId,
    npcSummaryThreshold: input.npcSummaryThreshold,
  };
  const preset = input.stage === 'story' && selection ? await resolveStoryPreset(selection) : undefined;
  const useCacheOrder = !preset && !nativeDelivery && input.stage !== 'memory';
  const worldview: string[] = [];
  const records: ModuleRecord[] = [];
  const messages: AiMessage[] = [];
  const turnMessages: AiMessage[] = [];
  const sourceIds = new Map<AiMessage, string[]>();
  const customMessages = new Set<AiMessage>();
  const worldbookIds: string[] = [];
  let confirmation: AiMessage | undefined;
  for (const module of selected) {
    const saved = module.activation === 'main-worldbook' && input.worldview
      ? promptOverride(module.id, input.worldview.officialOverrides ?? {}) : promptOverride(module.id, customText);
    const original = saved ?? await (input.stage === 'variables'
      ? readPromptResource(module.id).catch(error => { throw markVariableContextFailure(error, 'composer.resource'); })
      : readPromptResource(module.id));
    let content = storyModuleText(module, original, Boolean(preset), saved !== undefined);
    if (content === undefined) continue;
    if (input.state.relationshipMode === 'pureLove' &&
        (module.id === 'variableGroups.npc_ordinary.init' || module.id === 'variableGroups.npc_ordinary.update')) {
      // Replace only the two stock lines. Preserve any player edits around or between them.
      const source = saved === undefined ? original : await readPromptResource(module.id);
      const lines = source.split(/\r?\n/);
      const membership = lines.find(line => line.startsWith('后宫专属事实'));
      const children = lines.find(line => line.startsWith('女性成员可写 pregnancy') || line.startsWith('确认已有独立子女 NPC '));
      if (membership) content = content.replaceAll(membership,
        '存档私密设置 haremGenderPreference（仅女性 / 仅男性 / 都接受，缺省仅女性）决定重要成年角色能否新写 privateProfile，不符合则省略，不删除已有档案。');
      if (children) content = content.replaceAll(children, '未成年人无成人私密档案。');
    }
    if (saved === undefined && input.state.playMode?.kind === 'adventure') content = adventureText(module.id, content);
    const templateHash = saved === undefined && content === original ? module.contentSha256 : await sha256Hex(content);
    content = content.replace(/\{\{([A-Za-z][A-Za-z0-9]*)\}\}/g, (match, key: string) => {
      const value = Object.hasOwn(replacements, key) ? replacements[key] : undefined;
      if (value === undefined || String(value).trim() === '') {
        if (saved !== undefined) return match;
        throw new AiError('placeholder');
      }
      return JSON.stringify(String(value))
        .slice(1, -1)
        .replace(/[<>]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);
    });
    if (module.activation === 'system-bound') content = systemFlowBlock(input, content);
    else if (saved !== undefined && !content.trim()) continue;
    const role = module.messageRole!;
    records.push({
      id: module.id,
      version: module.version,
      contentSha256: templateHash,
      role,
      order: order(module),
      characters: Array.from(content).length,
      estimatedTokens: estimateTokens(content).estimatedTokens,
      ...(saved !== undefined ? { customized: true } : {}),
    });
    if (preset && module.category === 'worldbook') {
      worldview.push(content);
      worldbookIds.push(module.id);
      continue;
    }
    const message = { role, content };
    sourceIds.set(message, [module.id]);
    if (saved !== undefined) customMessages.add(message);
    if (role === 'assistant') confirmation = message;
    else if (useCacheOrder && turnScoped(module)) turnMessages.push(message);
    else messages.push(message);
  }
  // 剧情风格只作用于正文：非 Story 阶段出站的 PROMPT_SETTINGS 一律投影为原有的 style:'general'，
  // 字段与顺序不变；不修改玩家保存的设置，也不影响其他写作偏好。
  // 剧情难度只经 difficulty_* 模块进入请求，出站 PROMPT_SETTINGS 不携带该字段：宽松与引入难度前逐字相同。
  const promptSettings = outgoingPromptSettings(input.stage === 'story' ? input.settings.prompts : { ...input.settings.prompts, style: 'general' as const });
  // 文学预设可关闭世界资料槽或给它分配 system 角色。冻结天赋只作为 user 资料，
  // 和常驻世界书一样在预设脚本处理完消息后送入，避免被宏展开、遗漏或重复。
  const talent = (preset || nativeDelivery) && input.stage === 'story' && input.state.protagonist.customTalent
    ? { role: 'user' as const, content: contextMessage({ PROTAGONIST_TALENT: context.PROTAGONIST_TALENT }, STABLE_CONTEXT_TAG) }
    : undefined;
  const material = talent ? { ...context, PROTAGONIST_TALENT: undefined } : context;
  const assembled = preset ? assemblePreset(preset, storyMaterials(input, material, worldview.join('\n\n')), undefined, selection?.overrides) : undefined;
  if (assembled) {
    if (worldbookIds.length) for (const message of assembled.messages)
      if (message.content === worldview.join('\n\n')) sourceIds.set(message, worldbookIds);
    messages.push(...assembled.messages);
  }
  else if (input.stage === 'memory') {
    messages.push({ role: 'user', content: contextMessage({ ...context, PROMPT_SETTINGS: promptSettings }) });
  } else {
    const { stable, dynamic } = cacheFriendlyContext(material, {
      PROMPT_SETTINGS: promptSettings,
      CURRENT_TIME: { worldClock: replacements.worldClock, worldWeekday: replacements.worldWeekday },
    });
    if (nativeDelivery && input.stage === 'story') {
      messages.push(...deliveryContext({ ...stable, ...dynamic }, input.draft));
    } else {
      const firstUser = messages.findIndex(message => message.role !== 'system');
      messages.splice(firstUser < 0 ? messages.length : firstUser, 0,
        { role: 'user', content: withVariableContext(input.stage, 'composer.stable_json', () => contextMessage(stable, STABLE_CONTEXT_TAG)) }, ...turnMessages);
      messages.push({ role: 'user', content: withVariableContext(input.stage, 'composer.dynamic_json', () => contextMessage(dynamic)) });
    }
  }
  if (isOracleId(preset?.definition.id) && input.oracleNote)
    messages.push({ role: 'user', content: '场外小纸条（本次文学创作要求）\n' + input.oracleNote });
  // 最终格式提醒紧贴生成点：有确认历史时并入收尾 user 消息；否则作为末尾独立 user 消息。
  const tail = formatTailMessage(input.stage, {
    actionOptions: input.settings.prompts.actionOptions,
    minNarrativeChars: preset ? undefined : input.settings.prompts.minNarrativeChars,
    maxNarrativeChars: narrativeRange(input.settings.prompts).max,
    openingTime: input.mode === 'opening' && input.state.openingTimePending
      ? (input.settings.runtime.useVariableStage ? 'reference' : 'required')
      : undefined,
  });
  if (confirmation) {
    const closing = tail ? `${tail}
请按已确认的本阶段协议生成当前回合。` : '请按已确认的本阶段协议生成当前回合。';
    messages.push(confirmation, { role: 'user', content: closing });
  } else if (tail) {
    messages.push({ role: 'user', content: tail });
  }
  if (nativeDelivery && input.stage === 'story') checkDeliveryBoundaries(messages.filter(message => !customMessages.has(message)));
  if (!preset && messages.some((m) => !customMessages.has(m) && /\{\{[^{}]*\}\}/.test(m.content))) throw new AiError('placeholder');
  // Player prose is already final text. Append it after the built-in template check.
  const instructions = input.settings.prompts.playerInstructions;
  if (input.stage === 'story' && !selection && !nativeDelivery && instructions) {
    const message: AiMessage = {
      role: 'user',
      content: '【玩家长期指令】\n\n以下是玩家自行设定的长期正文创作要求，请优先遵循。' +
        '本回合明确提出的临时写作要求优先。\n\n' + instructions + '\n\n【玩家长期指令结束】',
    };
    messages.push(message);
    sourceIds.set(message, ['player-instructions']);
  }
  const foundation = input.stage === 'memory' ? undefined : foundationMessage(input.worldview);
  const orderedMessages = foundation || talent ? [...insertPlayerWorldbook(messages, { foundation, talent })] : messages;
  const messageSources = orderedMessages.map(message => sourceIds.get(message) ?? []);
  const recordsById = new Map(records.map(record => [record.id, record]));
  return {
    messages: orderedMessages,
    messageSources,
    foundation,
    ...(talent && { talent }),
    official: input.worldview?.official,
    edition: input.worldview?.edition,
    modules: useCacheOrder ? messageSources.flatMap(ids => ids.flatMap(id => recordsById.get(id) ?? [])) : records,
    ...(preset && assembled ? { preset: {
      id: preset.definition.id, version: preset.definition.version,
      sampling: preset.sampling, unknownMacros: assembled.unknownMacros,
      ...(isOracleId(preset.definition.id) && { oracleComment: preset.entries.some(e => e.identifier === commentEntry && e.enabled) }),
    } } : {}),
    ...(assembled ? { presetHistory: assembled.history } : {}),
    context,
    baseSaveRevision: input.state.revision,
    storyRevision: input.draft?.storyRevision,
    audience: 'internal' as const,
  };
}
