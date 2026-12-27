import { z } from 'zod';
import { summaryKinds } from '../domain/memories/configuration';
import { builtInPresets, literaryPreset, resolveStoryPreset } from '../presets/library';
import { loadPreset } from '../presets/package';
import { nativeDeliveryId, readPresetSettings, storyMode } from '../presets/settings';
import { captureAssistantPreferences, hostNeedsRefresh } from '../presets/tavern/hostState';
import { pureLoveNpcModule, pureLoveNpcText } from '../prompts/pureLoveText';
import { adventureText } from '../prompts/adventureText';
import { nativeLiteraryModule, storyModuleText } from '../prompts/literaryStory';
import { readEffectivePrompt, readPromptResource } from '../prompts/loader';
import { editablePrompt, promptManifest, type PromptModule } from '../prompts/manifest';
import { readPromptOrder } from '../prompts/order';
import { promptOverride, promptOverrides } from '../prompts/overrides';
import { moduleActivation, type SelectionInput } from '../prompts/selection';
import { selectVariableDomains } from '../prompts/variableDomains';
import { defaultMaxOutputTokens, readAiConfig, routeDefaults, type Channel } from '../services/ai/configuration';
import { cotSupported, resolveModelRoute, selectedModelRoute } from '../services/ai/snapshot';
import { defaultSettings, narrativeRange, storyStreamLimits, type Settings } from '../ui/settings/model';
import { stages } from '../ui/settings/modelStages';
import { STORY_DIFFICULTIES, storyDifficulty } from '../ui/settings/storyDifficulty';
import { STORY_STYLES } from '../ui/settings/storyStyles';
import { readAssistantApi } from './api';
import { cleanText, protectData } from './privacy';
import { StaleRead, type ReadContext } from './readContext';
import { models, presets, prompts, settings } from './settings/assistantKnowledge';
import { defineTool, unavailable, type AssistantTool, type ToolOutput } from './tools';

function live(title: string, excerpt: string, references: string[], data: unknown): ToolOutput {
  return { evidence: { kind: 'live', layer: 'settings', title, excerpt, references }, data };
}

const page = {
  offset: z.int().nonnegative().optional(),
  source: z.enum(['current', 'default']).optional(),
  modifiedOnly: z.boolean().optional(),
};
function textPage(ctx: ReadContext, raw: string, offset: number) {
  // Redact before splitting: a key may straddle two pages or start before a requested offset.
  const text = Array.from(cleanText(raw, ctx.secrets));
  const end = offset + 1600;
  return { text: text.slice(offset, end).join(''), offset, total: text.length, nextOffset: end < text.length ? end : undefined };
}
function rows<T>(items: T[], offset: number) {
  const end = offset + 16;
  return { items: items.slice(offset, end), offset, total: items.length, nextOffset: end < items.length ? end : undefined };
}

const settingsInput = z.object({ section: z.enum(['prompts', 'runtime', 'memory', 'phone', 'theater', 'display']).optional() });
type Section = NonNullable<z.output<typeof settingsInput>['section']>;

function preferences(section: Section, value: Settings) {
  const { prompts, runtime, memory, phone, theater, display } = value;
  switch (section) {
    case 'prompts': {
      const { playerInstructions, ...writing } = prompts;
      return { ...writing, difficulty: storyDifficulty(prompts), range: narrativeRange(prompts),
        hasInstructions: Boolean(playerInstructions) };
    }
    case 'runtime':
      return { ...runtime, phoneChat: runtime.phoneChat !== false, streamLimits: storyStreamLimits(runtime) };
    case 'memory':
      return { immediateWindowSize: memory.immediateWindowSize, diaryReferenceTurns: value.diaryReferenceTurns,
        summaries: summaryKinds.map(kind => {
          const { automatic, threshold, batchSize } = memory.summaries[kind];
          return { kind, automatic, threshold, batchSize };
        }) };
    case 'phone':
      return { phoneChat: runtime.phoneChat !== false, groupReplyLimit: phone?.groupReplyLimit ?? null,
        loanReminderDays: phone?.loanReminderDays ?? 3, momentsEnabled: phone?.momentsEnabled !== false,
        blackbookAutoGenerate: phone?.blackbookAutoGenerate !== false, blackbookNewPostReminders: phone?.blackbookNewPostReminders !== false };
    case 'theater':
      return { length: theater?.length ?? 'eight', customChars: theater?.customChars,
        perspective: theater?.perspective ?? 'follow', storyPerspective: prompts.perspective };
    case 'display':
      return { readingSize: 'normal', readingSpacing: 'normal', readingMargin: 'normal', ...display,
        actionSendShortcut: value.actionSendShortcut, completionChime: value.notifications.completionChime };
  }
}

const effects: Record<Section, string> = {
  prompts: '原生正文按人称、风格和篇幅创作，最低字数参与检查，最高字数为建议。难度由独立模块控制。',
  runtime: '阶段开关影响后续生成。草稿已有独立的阶段记录。流式无有效输出时限与总时限分别计算，关闭失败自动重试仍保留部分服务端错误的基础重试。',
  memory: '即时窗口控制近回合材料。分层总结按各自自动开关、阈值和批量整理，日记引用轮数独立。',
  phone: '群聊上限为空时不额外限制回复人数。朋友圈开关影响世界阶段提示词，小黑书自动生成与提醒分别设置。',
  theater: '新建小剧场时确定目标和人称，已创建的作品沿用自己的配置。模板可用 prompt_read 读取 theater.novel。',
  display: '阅读外观、发送快捷键和完成提示音影响界面操作，不改变模型的创作要求。',
};

function readSettings(ctx: ReadContext, { section }: z.output<typeof settingsInput>) {
  const value = ctx.settings();
  const refs = ['src/ui/settings/model.ts#SettingsSchema'];
  const style = STORY_STYLES.find(style => style.id === value.prompts.style);
  const difficulty = STORY_DIFFICULTIES.find(item => item.id === storyDifficulty(value.prompts));
  const writing = '叙事偏好：' + style?.name + '，难度' + difficulty?.name + '。';
  if (!section) {
    return live('游戏设置 · 当前偏好', writing + '不含设置面板中尚未保存的编辑。按分区可比较默认值和接管状态。', refs, {
      sections: Object.keys(effects), storyStyle: value.prompts.style, difficulty: storyDifficulty(value.prompts),
      streamStory: value.runtime.streamStory, immediateWindowSize: value.memory.immediateWindowSize,
      appearance: value.display.appearance,
    });
  }
  const defaults = preferences(section, defaultSettings());
  const current = preferences(section, value);
  const changed = Object.keys(current).filter(key => JSON.stringify(Reflect.get(current, key)) !== JSON.stringify(Reflect.get(defaults, key)));
  const comparison = { section, defaults, current, changed };
  if (section !== 'prompts') {
    const diff = changed.length ? '与默认值不同：' + changed.join('、') + '。' : '与默认值一致。';
    return live('游戏设置 · ' + section, diff + effects[section], refs, comparison);
  }
  const saved = storyMode(readPresetSettings());
  if (hostNeedsRefresh(saved)) return live('游戏设置 · 叙事偏好', writing + '预设已切换，请刷新后核对实际生效状态。', refs, {
    ...comparison, pendingRefresh: true, saved, writingSource: null, style, difficulty,
  });
  const selection = captureAssistantPreferences();
  const preset = literaryPreset(selection);
  const impact = preset
    ? '文学预设接管正文篇幅、人称、文风和自然行文，原生偏好仍保留。'
    : effects.prompts;
  return live('游戏设置 · 叙事偏好', writing + impact, [...refs, 'src/prompts/composer.ts#compose'], {
    ...comparison, writingSource: preset?.definition.id ?? 'native',
    playerInstructionsActive: !selection && Boolean(value.prompts.playerInstructions),
    style, difficulty,
  });
}

const routesInput = z.object({ stage: z.enum(stages.map(([stage]) => stage)).optional(), channelId: z.string().optional() });
function channelInfo(channel: Channel, details: boolean) {
  const { id, name, protocol, parameters, compatibility: cap } = channel;
  return { id, name, protocol, ...(details && {
    defaultModel: channel.defaultModel, generationRoute: channel.generationRoute ?? 'auto',
    configured: { temperature: parameters.temperature, maxOutputTokens: parameters.maxOutputTokens },
    compatibility: { temperature: cap.temperature, maxOutputTokens: cap.maxOutputTokens, jsonMode: cap.jsonMode, cotMode: cap.cotMode },
    outputBudget: cap.maxOutputTokens ? parameters.maxOutputTokens ?? defaultMaxOutputTokens : null,
    defaultMaxOutputTokens,
  }) };
}

function readRoutes({ stage, channelId }: z.output<typeof routesInput>) {
  // A dedicated route remains usable even when the game configuration cannot be parsed.
  let game: ReturnType<typeof readAiConfig> | undefined;
  const gameConfig = () => game ??= readAiConfig(localStorage);
  const refs = ['src/services/ai/configuration.ts#readAiConfig', 'src/services/ai/snapshot.ts#resolveModelRoute'];
  const api = !stage || stage === 'assistant' || channelId ? readAssistantApi(localStorage) : undefined;
  const dedicated = api?.mode === 'dedicated' ? api.channel : undefined;
  if (dedicated) refs.push('src/assistant/api.ts#assistantRoute');
  const note = (dedicated ? '助手正在使用专属渠道，游戏中的助手分配保留，切回游戏渠道后生效。' : '') + '当前分配。预设采样、协议兼容和任务参数仍会影响出站值，实际发送以对应请求记录为准。';
  if (channelId) {
    const channel = dedicated?.id === channelId ? dedicated : gameConfig().channels.find(item => item.id === channelId);
    return channel ? live('模型渠道 · ' + channel.name, note, refs, channelInfo(channel, true)) : unavailable('未找到该渠道。');
  }
  const routes = stages.filter(([id]) => !stage || stage === id).map(([id, label, use]) => {
    if (id === 'assistant' && dedicated) {
      return {
        stage: id, label, mode: 'dedicated', defaultMode: routeDefaults.assistant, model: dedicated.defaultModel,
        configured: Boolean(dedicated.defaultModel), channel: channelInfo(dedicated, Boolean(stage)),
        ...(stage && { use, modelSource: 'channel-default' }),
      };
    }
    const config = gameConfig();
    const route = config.routes[id];
    const selected = selectedModelRoute(config, id);
    const channel = config.channels.find(item => item.id === selected.channelId);
    const model = selected.modelId || channel?.defaultModel;
    return {
      stage: id, label, mode: 'mode' in route ? route.mode : 'direct',
      defaultMode: id === 'story' ? 'direct' : routeDefaults[id],
      model, configured: Boolean(channel && model), channel: channel && channelInfo(channel, Boolean(stage)),
      ...(stage && { use, modelSource: selected.modelId ? 'assigned' : 'channel-default' }),
    };
  });
  const summary = routes.map(row => row.label + ' · ' + (row.configured ? row.channel?.protocol + ' / ' + row.model : '未配置')).join('\n');
  return live('模型分配 · ' + (stage ? routes[0].label : '当前路由'), summary + '\n' + note, refs, {
    routes, ...(!stage && { channels: gameConfig().channels.map(item => channelInfo(item, false)) }),
  });
}

const presetInput = z.object({ id: z.string().optional(), entry: z.string().optional(), ...page });
async function readPreset(ctx: ReadContext, { id, entry, offset = 0, source = 'current', modifiedOnly }: z.output<typeof presetInput>) {
  // Snapshot the same host preferences as a new Story. Never await/flush the script host or run macros.
  const saved = readPresetSettings();
  const pendingRefresh = hostNeedsRefresh(storyMode(saved));
  const selection = pendingRefresh ? null : captureAssistantPreferences();
  const active = literaryPreset(selection);
  const activeId = active?.definition.id ?? null;
  const refs = ['src/presets/settings.ts#readPresetSettings', 'src/presets/tavern/hostState.ts#captureAssistantPreferences'];
  const info = {
    saved: { enabled: saved.enabled, selected: saved.selected }, activeId, pendingRefresh,
    delivery: pendingRefresh ? null : selection === nativeDeliveryId ? nativeDeliveryId : activeId ?? 'native',
  };
  const wanted = id?.replace(/^preset:/, '') ?? (pendingRefresh && saved.enabled ? saved.selected : activeId);
  if (!wanted) {
    if (entry) return unavailable('当前未启用文学预设，查其它预设的条目请传入 id。');
    return live('正文 · 原生写作', pendingRefresh ? '已保存原生写作设置，请刷新后核对实际生效状态。' : selection === nativeDeliveryId
      ? '已启用防截断破甲模式，保留原生写作，不附加长期指令。'
      : '未使用文学预设，正文采用原生写作设置。', refs, {
      ...info, available: builtInPresets.map(({ id, title }) => ({ id, title })),
    });
  }
  const current = active && activeId === wanted ? active : undefined;
  const definition = current?.definition ?? builtInPresets.find(item => item.id === wanted);
  if (!definition) return unavailable('该文学预设未在当前构建中注册。');
  const overrides = current ? current.overrides : saved.packages[wanted];
  const pack = await resolveStoryPreset({ definition, overrides });
  const original = loadPreset(pack.raw, definition);
  const selected = source === 'default' ? original : pack;
  const title = builtInPresets.find(item => item.id === wanted)?.title ?? wanted;
  const summary = pendingRefresh ? '以下为保存的预设配置，请刷新后核对实际生效状态。' : current
    ? '正文由该预设接管人称、篇幅、文风和自然行文。小剧场单独选择。'
    : '该预设当前未接管正文。';
  refs.push('src/presets/registrations.ts#registrations.' + wanted);
  const identity = { ...info, id: wanted, version: definition.version, active: Boolean(current), source };
  if (!entry) {
    const entries = selected.entries.map((item, index) => ({
      id: item.identifier, name: typeof item.name === 'string' ? item.name : undefined, enabled: item.enabled, position: index + 1,
      modified: Object.hasOwn(overrides?.entries ?? {}, item.identifier),
    })).filter(item => !modifiedOnly || item.modified);
    return live('文学预设 · ' + title, summary, refs, {
      ...identity, defaults: original.sampling, sampling: pack.sampling,
      enabledCount: selected.entries.filter(item => item.enabled).length, customOrder: Boolean(overrides?.entryOrder),
      ...rows(entries, offset),
    });
  }
  const find = (list: typeof pack.entries) => list.find(item => item.identifier === entry);
  const item = find(selected.entries);
  if (!item) return unavailable('该版本的预设顺序表中没有此条目。玩家新增条目可能没有内置原文。');
  const applied = find(pack.entries);
  const stock = find(original.entries);
  const modified = Object.hasOwn(overrides?.entries ?? {}, entry);
  const status = (applied?.enabled ? '条目开启' : '条目关闭') + (modified ? '，有玩家覆盖。' : '。');
  return live('文学条目 · ' + title, summary + status + '仅查看宏展开和脚本处理前的条目。', [...refs, wanted + '#' + entry], {
    ...identity, entry, role: item.role, marker: item.marker, enabled: applied?.enabled ?? false,
    name: typeof item.name === 'string' ? item.name : undefined, position: selected.entries.indexOf(item) + 1,
    defaultEnabled: stock?.enabled, modified,
    prefix: item.prefix && textPage(ctx, item.prefix, offset), ...textPage(ctx, item.content, offset),
  });
}

const promptInput = z.object({
  id: z.string().optional(), stage: z.enum(['story', 'entities', 'variables', 'world', 'memory', 'theater', 'action']).optional(),
  mode: z.enum(['opening', 'regular']).optional(), ...page,
});

function activation(module: PromptModule, input: SelectionInput, literary: boolean, custom?: string) {
  const selected = moduleActivation(module, input);
  if (selected.status === 'not-applicable') return selected;
  const { settings: { runtime }, stage, state, draft } = input;
  if ((stage === 'entities' && !runtime.useEntityStage) || (stage === 'variables' && !runtime.useVariableStage)
    || (stage === 'world' && !runtime.useWorldStage)) return { status: 'disabled', reason: '当前偏好关闭该阶段，已有草稿尝试另计' };
  if (literary && nativeLiteraryModule(module.id)) return { status: 'disabled', reason: '文学预设接管该原生写作模块' };
  if (custom !== undefined && !custom.trim() && module.activation !== 'system-bound')
    return { status: 'disabled', reason: '玩家覆盖为空，组装时跳过' };
  if (module.activation === 'main-worldbook') return { status: 'conditional', reason: '请对照主世界书槽位和当前回合绑定' };
  if (module.activation === 'memory-task') return { status: 'conditional', reason: '仅在对应的记忆维护任务中启用' };
  if (module.activation === 'protocol-compatibility' && input.cotAllowed === undefined)
    return { status: 'conditional', reason: '缺少可解析的正文模型分配' };
  if (!state && ['adventure-mode', 'pure-love-mode', 'system-bound', 'system-template'].includes(module.activation))
    return { status: 'conditional', reason: '需要存档确定适用条件' };
  if ((!draft && ['history-recording', 'phone-moment-actions'].includes(module.activation))
      || (!input.domains && module.activation === 'relevant-domain'))
    return { status: 'conditional', reason: '取决于回合材料和所选变量域' };
  return selected;
}

function storyConfirmation() {
  try {
    const { channel, model } = resolveModelRoute(readAiConfig(localStorage), 'story');
    return cotSupported(channel, model, 'story');
  } catch { return undefined; }
}

async function readPrompt(ctx: ReadContext, request: z.output<typeof promptInput>) {
  const { offset = 0, source = 'current' } = request;
  const id = request.id?.replace(/^prompt:/, '');
  const settings = ctx.settings();
  const kind = summaryKinds.find(kind => id === 'summary:' + kind);
  if (kind) {
    const current = settings.memory.summaries[kind].prompt;
    const original = defaultSettings().memory.summaries[kind].prompt;
    return live('记忆总结 · ' + kind, '对应批次的内容要求，自动整理开关独立。', ['settings.memory.summaries.' + kind], {
      id, source, modified: current !== original, ...textPage(ctx, source === 'default' ? original : current, offset),
    });
  }
  if (id === 'player-instructions') {
    const instructions = settings.prompts.playerInstructions;
    const pending = hostNeedsRefresh(storyMode(readPresetSettings()));
    const enabled = pending ? null : Boolean(instructions && !captureAssistantPreferences());
    const note = pending ? '预设已切换，请刷新后核对启用状态。' : enabled ? '原生正文末尾附加。' : '未填写或当前模式不附加长期指令。';
    return live('玩家长期指令', note, ['settings.prompts.playerInstructions'], {
      id, source, enabled, ...textPage(ctx, source === 'default' ? '' : instructions, offset),
    });
  }
  const modules = promptManifest.modules.filter(editablePrompt);
  const module = modules.find(item => item.id === id);
  if (id !== undefined && !module) return unavailable('未找到该提示词模块。官方文档请使用知识库工具查询。');
  const stage = request.stage ?? module?.applicableStages[0] ?? (module ? 'action' : 'story');
  const overrides = promptOverrides();
  const saved = (item: PromptModule) => promptOverride(item.id, overrides) ?? (item.id === 'theater.novel' ? settings.theaterPrompt : undefined);
  const refs = ['src/prompts/selection.ts#moduleActivation', 'src/prompts/overrides.ts#promptOverrides'];
  if (stage === 'action' || stage === 'theater') {
    const standalone = modules.filter(item => stage === 'action'
      ? !item.applicableStages.length && !item.modes.length : item.applicableStages.includes('theater'));
    const title = stage === 'action' ? '独立操作模板' : '小剧场模板';
    const note = stage === 'action' ? '只在对应操作中使用，不参与正常回合。' : '新建作品时采用，旧作品保留创建时的模板。';
    const describe = (item: PromptModule) => ({
      id: item.id, title: item.title, activation: item.activation, templateId: item.templateId, modified: saved(item) !== undefined,
    });
    if (!module) {
      const list = standalone.map(describe).filter(item => !request.modifiedOnly || item.modified);
      return live(title, note, refs, { stage, ...rows(list, offset) });
    }
    if (!standalone.includes(module)) return unavailable('该模块不适用于所选操作。');
    const legacy = module.id === 'theater.novel' ? settings.theaterPrompt : undefined;
    const raw = source === 'default' ? await readPromptResource(module.id) : await readEffectivePrompt(module.id, overrides, legacy);
    refs.push(source === 'current' && saved(module) !== undefined ? 'override/' + module.id : 'prompts/' + module.path);
    return live(title + ' · ' + module.title, note, refs, {
      ...describe(module), stage, source, version: module.version, ...textPage(ctx, raw, offset),
    });
  }
  const game = ctx.scope ? await ctx.game() : undefined;
  const mode = request.mode ?? (stage === 'memory' ? 'regular' : game?.draft?.turnKind ?? (game?.state.turnNumber === 0 ? 'opening' : 'regular'));
  const draft = game?.draft?.turnKind === mode ? game.draft : undefined;
  const input: SelectionInput = { settings, stage, mode, state: game?.state, draft,
    domains: game && draft?.story && (stage === 'entities' || stage === 'variables')
      ? selectVariableDomains(game.state, draft, stage).domains : undefined,
    cotAllowed: stage === 'story' ? storyConfirmation() : undefined };
  if (stage === 'story' && hostNeedsRefresh(storyMode(readPresetSettings())))
    return unavailable('正文预设已切换，请刷新后再核对实际生效的正文模板。');
  const literary = stage === 'story' && Boolean(literaryPreset(captureAssistantPreferences()));
  const describe = (item: PromptModule) => ({
    id: item.id, title: item.title, modified: saved(item) !== undefined, ...activation(item, input, literary, saved(item)),
  });
  const context = { stage, mode, literary, saveRevision: game?.state.revision };
  if (!module) {
    const list = modules.filter(item => item.applicableStages.includes(stage) && item.modes.includes(mode)
      && (!request.modifiedOnly || saved(item) !== undefined)).map(describe);
    return live('提示词模块 · ' + stage, '按当前配置判断模板适用条件。实际请求另受回合、草稿和世界书影响。', refs, {
      ...context, ...rows(list, offset),
    });
  }
  const custom = saved(module);
  const raw = source === 'default' ? await readPromptResource(module.id) : await readEffectivePrompt(module.id, overrides);
  let content = source === 'default' ? raw : storyModuleText(module, raw, literary, custom !== undefined);
  if (source === 'current' && content !== undefined) {
    // Select the official edition before applying the two independent pure-love NPC lines.
    if (custom === undefined && game?.state.playMode?.kind === 'adventure') content = adventureText(module.id, content);
    if (game?.state.relationshipMode === 'pureLove' && pureLoveNpcModule(module.id)) {
      content = pureLoveNpcText(content, custom === undefined ? raw : await readPromptResource(module.id));
      refs.push('src/prompts/pureLoveText.ts#pureLoveNpcText');
    }
  }
  const description = describe(module);
  const order = module.reorderable ? readPromptOrder(localStorage).overrides[module.id] : undefined;
  const overridden = source === 'current' && custom !== undefined;
  const origin = overridden ? '玩家覆盖' : source === 'default' ? '内置原文' : '内置模板';
  refs.push(overridden ? 'override/' + module.id : 'prompts/' + module.path);
  return live('提示词 · ' + module.title, origin + ' · ' + description.status + ' · ' + description.reason + '。未组装动态字段及回合内容。', refs, {
    ...context, ...description, source, version: module.version, defaultOrder: module.defaultOrder, orderPreference: order,
    ...textPage(ctx, content ?? raw, offset),
  });
}

export function settingsTools(ctx: ReadContext): AssistantTool[] {
  async function inspect(read: () => ToolOutput | Promise<ToolOutput>) {
    try { return protectData(await read(), ctx.secrets); }
    catch (error) {
      if (error instanceof StaleRead) throw error;
      return unavailable('无法读取当前配置或对应资源，请核对本页设置和预设加载状态。');
    }
  }
  return [
    defineTool(settings, settingsInput, args => inspect(() => readSettings(ctx, args))),
    defineTool(models, routesInput, args => inspect(() => readRoutes(args))),
    defineTool(presets, presetInput, args => inspect(() => readPreset(ctx, args))),
    defineTool(prompts, promptInput, args => inspect(() => readPrompt(ctx, args))),
  ];
}
