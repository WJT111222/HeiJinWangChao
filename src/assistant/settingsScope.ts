import { readAiConfig, type AiConfig, type ModelRoute } from '../services/ai/configuration';
import { selectedModelRoute } from '../services/ai/snapshot';
import { defaultSettings, type Settings } from '../ui/settings/model';
import { stages } from '../ui/settings/modelStages';
import { STORY_DIFFICULTIES } from '../ui/settings/storyDifficulty';
import { STORY_STYLES } from '../ui/settings/storyStyles';
import { assignment, destination, matchesValue, type Directive } from './valueScope';

// Aliases describe scope only. The settings schema and the editor remain authoritative
// for values, defaults and migrations. New keys can also be addressed by path.
const sections: Record<string, RegExp> = {
  prompts: /写作|叙事|正文偏好/, runtime: /运行设置|生成参数|阶段开关/, display: /显示|外观|阅读/,
  phone: /手机/, theater: /小剧场/, memory: /记忆|总结|压缩|摘要/, notifications: /通知/,
};
const fields: Record<string, RegExp> = {
  perspective: /人称/, playerInstructions: /长期(?:指令|要求)/, style: /文风|风格/, difficulty: /难度/,
  minNarrativeChars: /最低|最少|最短|下限|至少/, maxNarrativeChars: /最高|最多|最长|上限|至多|建议字数/,
  noControl: /代写|代替|操控/, naturalProse: /自然行文|自然文风/, actionOptions: /行动选项/, realWorld: /现实世界/,
  immediateWindowSize: /即时|记忆窗口/, automaticMaintenance: /自动维护/, automatic: /自动总结|自动压缩|自动整理/,
  threshold: /阈值|触发数量/, batchSize: /批量|每批|一批/, prompt: /总结提示词|记忆模板|压缩提示词/,
  timeoutSeconds: /超时|时限|等待时间/, streamIdleSeconds: /无(?:有效)?输出|空闲|闲置/,
  streamTotalSeconds: /总(?:时限|时间|超时)|流式总/, failureAutoRetry: /自动重试/, maxAutoRetries: /重试次数|重试.{0,4}次/,
  useEntityStage: /实体阶段|人物阶段/, useVariableStage: /变量阶段|主角阶段/, useWorldStage: /世界阶段|场外阶段/,
  phoneChat: /手机聊天|私聊/, groupReplyLimit: /群聊/, momentsEnabled: /朋友圈/,
  blackbookAutoGenerate: /小黑书.*生成/, blackbookNewPostReminders: /小黑书.*提醒/, loanReminderDays: /贷款|还款/,
  length: /篇幅|字数|长度/, customChars: /篇幅|字数|长度/, theaterPrompt: /小剧场.*(?:提示词|模板)/,
  appearance: /日间|夜间|主题|亮度|跟随系统/, weatherEffects: /天气/, timeEffects: /时间特效|昼夜/,
  showPlayerAction: /显示.*(?:行动|输入)/, readingSize: /字号|字体/, readingSpacing: /行距|间距/, readingMargin: /边距|留白/,
  completionChime: /提示音|生成.*提醒|完成.*提醒/, actionSendShortcut: /快捷键|回车/, diaryReferenceTurns: /日记/,
};
const summary: Record<string, RegExp> = { short: /短期/, medium: /中期/, npc: /NPC|人物|角色/iu };
const streams: Record<string, RegExp> = { streamStory: /正文/, streamEntities: /人物|实体/, streamVariables: /变量|主角/, streamWorld: /世界|场外/ };
const all = /全部|所有|各个|全局|统一/u;
const any = (names: Record<string, RegExp>, text: string) => Object.values(names).some(pattern => pattern.test(text));
const named = (text: string, key: string) => /^[\w.-]+$/.test(key)
  ? text.toLowerCase().match(/[\w.-]+/g)?.includes(key.toLowerCase())
  : text.toLowerCase().includes(key.toLowerCase());
const reset = /恢复默认|重置|还原默认|清除覆盖/;

function permitsField(path: string[], text: string) {
  const [section, group, layer] = path;
  const key = path.at(-1)!;
  if (fields.playerInstructions.test(text)) text = text.split(assignment)[0];
  const paths = text.match(/[a-z]\w*(?:\.[a-z]\w*)+/gi);
  if (paths) return paths.some(token => token.replace(/^settings\./i, '').toLowerCase() === path.join('.').toLowerCase());
  if (!any(fields, text) && !any(sections, text) && !/流式/.test(text)
    && /(?:全部|所有|本机|游戏|全局)设置|优化设置/.test(text)) return true;
  if (group === 'summaries') {
    if (!Object.hasOwn(summary, layer)) return false;
    if (summary.npc.test(text) ? layer !== 'npc' : any(summary, text) && !summary[layer].test(text)) return false;
  }
  if (section === 'theater' || section === 'prompts' && (key === 'perspective' || key.endsWith('NarrativeChars'))) {
    if (sections.theater.test(text) !== (section === 'theater')) return false;
  }
  if (named(text, key)) return true;
  if (Object.hasOwn(streams, key)) return /流式/.test(text) && !fields.timeoutSeconds.test(text) &&
    (all.test(text) || (any(streams, text) ? streams[key].test(text) : key === 'streamStory'));
  if (key === 'timeoutSeconds' && (fields.streamIdleSeconds.test(text) || fields.streamTotalSeconds.test(text))) return false;
  if (key.endsWith('NarrativeChars')) {
    const range = /篇幅|字数|正文|\d+\s*字/.test(text) || sections.prompts.test(text);
    return range && (fields.minNarrativeChars.test(text) || fields.maxNarrativeChars.test(text)
      ? fields[key].test(text) : /篇幅|字数|\d+\s*字/.test(text) || !any(fields, text));
  }
  if (Object.hasOwn(fields, key) && fields[key].test(text)) return true;
  if (any(fields, text) || /流式|篇幅|字数/.test(text)) return false;
  return Object.hasOwn(sections, section) && sections[section].test(text) || named(text, section) ||
    !any(sections, text) && /(?:全部|所有|本机|游戏|全局)设置|优化设置/.test(text);
}

type Fields = Record<string, unknown>;
const choices: Record<string, Record<string, string>> = {
  perspective: { 第一人称: 'first', 第二人称: 'second', 第三人称: 'third', 跟随正文: 'follow' },
  difficulty: Object.fromEntries(STORY_DIFFICULTIES.map(({ name, id }) => [name, id])),
  style: Object.fromEntries(STORY_STYLES.map(({ name, id }) => [name, id])),
  readingSize: { 小号: 'small', 标准: 'normal', 大号: 'large', 特大号: 'larger' },
  readingSpacing: { 紧凑: 'compact', 标准: 'normal', 宽松: 'loose' },
  readingMargin: { 窄: 'narrow', 标准: 'normal', 宽: 'wide' },
  appearance: { 日间: 'day', 夜间: 'night', 跟随系统: 'system' },
};

function preference(clause: Directive, path: string[], value: unknown, current: unknown) {
  const key = path.at(-1)!;
  if (reset.test(clause.text))
    return path.reduce<unknown>((base, k) => (base as Fields | undefined)?.[k], defaultSettings()) === value;
  const requested = destination(clause);
  if (requested && Object.hasOwn(choices, key)) return value === (choices[key][requested] ?? requested);
  if (requested && key.endsWith('NarrativeChars')) {
    const range = requested.match(/^(\d+)\s*字?\s*(?:到|至|~|-)\s*(\d+)/u);
    if (range) return value === Number(range[key === 'minNarrativeChars' ? 1 : 2]);
  }
  return matchesValue(clause, value, current);
}

function preferences(patch: Fields, base: Fields, clauses: Directive[], path: string[] = []): boolean {
  return Object.entries(patch).every(([key, value]) => {
    const current = base[key], next = [...path, key];
    if (value && typeof value === 'object') return preferences(value as Fields, (current ?? {}) as Fields, clauses, next);
    const applicable = clauses.filter(({ text }) => permitsField(next, text));
    // A general request to optimise must not erase a precise instruction for the same field.
    return applicable.length ? applicable.every(clause => preference(clause, next, value, current) !== false) : value === current;
  });
}

const stageNames: Partial<Record<ModelRoute, RegExp>> = {
  story: /正文|剧情/, assistant: /助手/, entities: /人物|实体/, variables: /变量|主角/, world: /世界|场外/,
  imagePrompt: /生图/, diary: /日记/, blackbook: /小黑书/, theater: /小剧场/,
};
function targets(text: string) {
  return stages.filter(([id, label]) => stageNames[id]?.test(text) || text.includes(label.slice(0, 2)) ||
    new RegExp('(?:^|[^a-z0-9_/-])' + id + '(?:$|[^a-z0-9_/-])', 'i').test(text)).map(([id]) => id);
}

function channelMatches(config: AiConfig, channelId: unknown, text: string, requested: ModelRoute[]) {
  const matches = config.channels.filter(c => named(text, c.id) || named(text, c.name));
  if (matches.length) return matches.some(c => c.id === channelId);
  if (requested.length && !/全部渠道|所有渠道|切换渠道|更换渠道|换(?:成|到|为).{0,10}渠道/.test(text))
    return requested.some(stage => selectedModelRoute(config, stage).channelId === channelId);
  return config.channels.some(c => c.id === channelId);
}

function route(config: AiConfig, args: Fields, clause: Directive) {
  const { text } = clause;
  const [subject, origin] = text.split(/跟随|跟着|沿用/);
  const target = subject.split(assignment)[0];
  const value = destination({ ...clause, text: subject });
  const requested = targets(target);
  const stage = stages.find(([id]) => id === args.stage)?.[0];
  if (!stage || requested.length && !requested.includes(stage)) return;
  if (!requested.length && !all.test(subject) && !/模型分配|路由/.test(subject) && stage !== 'story') return;
  if (origin !== undefined && args.follow !== !/取消|不再|停止|解除|关闭/.test(subject)) return false;
  if (origin === undefined && args.follow && !/一致|相同|同步|优化|自动|分配|路由/.test(subject)) return false;
  // A literal assignment such as “助手模型改为当前渠道的 next-assistant”
  // names the destination. A model ID resembling a stage does not designate another route.
  const selected = selectedModelRoute(config, stage);
  const channelId = args.channelId ?? selected.channelId;
  if (!channelMatches(config, channelId, clause.literal ? target + ' ' + value : subject, [stage])) return false;
  if (!value) return true;
  if (args.follow) return false;
  const channel = config.channels.find(c => c.id === channelId);
  const prefix = [channel?.name, channel?.id, '当前渠道'].find(label => label && value.startsWith(label));
  const model = prefix ? value.slice(prefix.length).trim().replace(/^的\s*/u, '') : value;
  if (!model || /^(?:自行|合适)/u.test(model)) return true;
  if (/^(?:渠道)?默认(?:模型)?$/u.test(model)) return args.modelId === '' || args.modelId === channel?.defaultModel;
  return args.modelId === model;
}

/** Authorize each changed leaf from a player directive, never from a tool result. */
export function permitsSetting(name: string, args: Fields, text: string | Directive[], settings: Settings): boolean {
  const clauses = typeof text === 'string' ? text.split(/[,，]/).filter(Boolean).map(text => ({ text })) : text;
  if (name === 'settings_update') return preferences(args, settings, clauses);
  if (name !== 'model_route_set' && name !== 'channel_parameters_set') return false;
  let config: AiConfig;
  try { config = readAiConfig(localStorage); } catch { return false; }
  if (name === 'model_route_set') {
    const applicable = clauses.map(clause => route(config, args, clause)).filter(result => result !== undefined);
    return applicable.length > 0 && applicable.every(Boolean);
  }
  const channel = config.channels.find(c => c.id === args.channelId);
  if (!channel) return false;
  return (['temperature', 'maxOutputTokens'] as const).every(key => {
    if (!(key in args)) return true;
    const applicable = clauses.filter(({ text }) => {
      const temperature = /温度|temperature/iu.test(text);
      const limit = /输出|token/iu.test(text);
      return (key === 'temperature' ? temperature || !limit : limit || !temperature)
        && channelMatches(config, args.channelId, text, targets(text));
    });
    return applicable.length > 0 && applicable.every(clause => reset.test(clause.text)
      ? args[key] === null : matchesValue(clause, args[key], channel.parameters[key]) !== false);
  });
}

// One tool call can carry several independently delegated fields. Attribute the receipt
// to the fields it actually supplied, never to an empty patch or an unrelated no-op.
export function settingPart(name: string, args: Fields, clause: Directive, settings: Settings): Fields | undefined {
  if (name === 'model_route_set') return permitsSetting(name, args, [clause], settings) ? args : undefined;
  if (name === 'channel_parameters_set') {
    const patch: Fields = { channelId: args.channelId };
    for (const key of ['temperature', 'maxOutputTokens']) {
      const part = { channelId: args.channelId, [key]: args[key] };
      if (args[key] !== undefined && permitsSetting(name, part, [clause], settings)) patch[key] = args[key];
    }
    return Object.keys(patch).length > 1 ? patch : undefined;
  }
  function select(values: Fields, path: string[]): Fields | undefined {
    const patch: Fields = {};
    for (const [key, value] of Object.entries(values)) {
      const next = [...path, key];
      if (value && typeof value === 'object') {
        const child = select(value as Fields, next);
        if (child) patch[key] = child;
      } else if (value !== undefined && permitsField(next, clause.text)) patch[key] = value;
    }
    return Object.keys(patch).length ? patch : undefined;
  }
  return select(args, []);
}
