import { readAiConfig, type AiConfig, type ModelRoute } from '../services/ai/configuration';
import { selectedModelRoute } from '../services/ai/snapshot';
import type { Settings } from '../ui/settings/model';
import { stages } from '../ui/settings/modelStages';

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
const assign = /改成|改为|设为|换为|设置为|换成|替换为|切到|切换到|改用|内容是/;

function permitsField(path: string[], text: string) {
  const [section, group, layer] = path;
  const key = path.at(-1)!;
  if (fields.playerInstructions.test(text)) text = text.split(assign)[0];
  const paths = text.match(/[a-z]\w*(?:\.[a-z]\w*)+/gi);
  if (paths) return paths.some(token => token.replace(/^settings\./i, '').toLowerCase() === path.join('.').toLowerCase());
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
function preferences(patch: Fields, base: Fields, clauses: string[], path: string[] = []): boolean {
  return Object.entries(patch).every(([key, value]) => {
    const current = base[key], next = [...path, key];
    if (value && typeof value === 'object') return preferences(value as Fields, (current ?? {}) as Fields, clauses, next);
    return value === current || clauses.some(text => permitsField(next, text));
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

function route(config: AiConfig, args: Fields, text: string) {
  const [subject, origin] = text.split(/跟随|跟着|沿用/);
  const [target, value] = subject.split(assign);
  const requested = targets(target);
  const stage = stages.find(([id]) => id === args.stage)?.[0];
  if (!stage || requested.length && !requested.includes(stage)) return false;
  if (!requested.length && !all.test(subject) && !/模型分配|路由/.test(subject) && stage !== 'story') return false;
  if (origin !== undefined && args.follow !== !/取消|不再|停止|解除|关闭/.test(subject)) return false;
  if (origin === undefined && args.follow && !/一致|相同|同步|优化|自动|分配|路由/.test(subject)) return false;
  // A literal assignment such as “助手模型改为当前渠道的 next-assistant”
  // names the destination. A model ID resembling a stage does not designate another route.
  const model = value?.trim().match(/^(?:当前渠道的?\s*)?([a-z0-9][\w.\-/:+]*)$/i)?.[1];
  if (model && !config.channels.some(c => c.name === model || c.id === model) && args.modelId !== model) return false;
  const selected = selectedModelRoute(config, stage);
  return channelMatches(config, args.channelId ?? selected.channelId, subject, [stage]);
}

/** Authorize each changed leaf from a player directive, never from a tool result. */
export function permitsSetting(name: string, args: Fields, text: string, settings: Settings): boolean {
  const clauses = text.split(/[,，]/).filter(Boolean);
  if (name === 'settings_update') return preferences(args, settings, clauses);
  if (name !== 'model_route_set' && name !== 'channel_parameters_set') return false;
  let config: AiConfig;
  try { config = readAiConfig(localStorage); } catch { return false; }
  if (name === 'model_route_set') return clauses.some(clause => route(config, args, clause));
  return ['temperature', 'maxOutputTokens'].every(key => !(key in args) || clauses.some(clause => {
    const temperature = /温度|temperature/iu.test(clause);
    const limit = /输出|token/iu.test(clause);
    return (key === 'temperature' ? temperature || !limit : limit || !temperature)
      && channelMatches(config, args.channelId, clause, targets(clause));
  }));
}
