import same from 'lodash/isEqual';
import { z } from 'zod';
import {
  AiConfigSchema, captureAiConfigUndo, ChannelSchema, followTargets, modelIdSchema, readAiConfig, saveAiConfig,
  setModelRouteFollow, type AiConfig, type ModelRoute,
} from '../../services/ai/configuration';
import { selectedModelRoute } from '../../services/ai/snapshot';
import { readDocument } from '../../services/local/documents';
import {
  AiConfigConflict, AiReloadRequired, mergeAiDraft, storedDraft, withAiSaveLock,
} from '../../ui/settings/aiDraftMerge';
import { settingsKey, SettingsSchema, type Settings } from '../../ui/settings/model';
import { stages } from '../../ui/settings/modelStages';
import { operation, type ActionContext, type Change } from '../actions';
import { protectData } from '../privacy';
import { defineTool, type AssistantTool } from '../tools';
import { parameters, route, update } from './settings/assistantKnowledge';

// Project patch fields from the persisted input. Defaults, migrations and object-level
// constraints belong to the merged settings, never to an incomplete patch.
function partialFields(schema: z.ZodObject) {
  const fields: Record<string, z.ZodType> = {};
  for (const [key, field] of Object.entries(schema.shape)) {
    let input = field as z.ZodType;
    while (input instanceof z.ZodDefault || input instanceof z.ZodOptional || input instanceof z.ZodPipe) {
      input = (input instanceof z.ZodPipe ? input.in : input.unwrap()) as z.ZodType;
    }
    fields[key] = (input instanceof z.ZodObject ? partialFields(input) : input).optional();
  }
  return z.strictObject(fields);
}
const preferences = partialFields(SettingsSchema.omit({ version: true }));
const routeInput = z.strictObject({
  stage: z.enum(stages.map(([id]) => id)), channelId: z.string().optional(),
  modelId: z.union([modelIdSchema, z.literal('')]).optional(), follow: z.boolean().optional(),
});
const sampling = ChannelSchema.in.shape.parameters.shape;
const parametersInput = z.strictObject({
  channelId: z.string(), temperature: sampling.temperature.nullish(), maxOutputTokens: sampling.maxOutputTokens.nullish(),
});

type Fields = Record<string, unknown>;
const record = (value: unknown): value is Fields => !!value && typeof value === 'object' && !Array.isArray(value);

function differences(before: unknown, after: unknown, path: string): Change[] {
  if (same(before, after)) return [];
  if (!record(before) && !record(after)) return [{ path, before, after }];
  const a = record(before) ? before : {}, b = record(after) ? after : {};
  return Object.keys({ ...a, ...b }).flatMap(key => differences(a[key], b[key], path + '.' + key));
}

function checkChange(base: unknown, latest: unknown, requested: unknown) {
  if (!same(base, latest) && !same(latest, requested)) throw new AiConfigConflict('相同配置');
}

function patchSettings(base: Settings, latest: Settings, patch: Fields) {
  function merge(before: Fields, now: Fields, edits: Fields) {
    const result = { ...now };
    for (const [key, value] of Object.entries(edits)) {
      if (record(value)) {
        if (!Object.keys(value).length) continue;
        const old = before[key], current = now[key];
        result[key] = merge(record(old) ? old : {}, record(current) ? current : {}, value);
      } else {
        checkChange(before[key], now[key], value);
        result[key] = value;
      }
    }
    return result;
  }
  return SettingsSchema.safeParse(merge(base, latest, patch));
}

function readPreferences() {
  return readDocument(localStorage, settingsKey, SettingsSchema);
}

function updatePreferences(ctx: ActionContext, signal: AbortSignal, base: Settings, patch: Fields, stored: boolean) {
  const title = '游戏设置';
  let saving = false;
  try {
    const disk = readPreferences();
    if (stored && !disk) return operation(title, 'failed', [], '本机设置已经移除，未恢复旧配置。');
    const latest = disk ?? ctx.settings();
    const edited = patchSettings(base, latest, patch);
    if (!edited.success) return operation(title, 'failed', [], '未保存，请核对设置字段及关联范围。');
    if (same(latest, edited.data)) return operation(title, 'unchanged', [], '指定设置已经一致。');
    signal.throwIfAborted();
    saving = true;
    ctx.saveSettings(edited.data, latest);
    const saved = readPreferences();
    if (!saved || !same(saved, edited.data))
      return operation(title, 'unknown', [], '保存后复读与预期不一致，请核对本机设置。');
    return operation(title, 'applied', differences(latest, saved, 'settings'), '已保存并复读。当前已发出的请求不受影响。');
  } catch (error) {
    if (error instanceof AiConfigConflict) return operation(title, 'failed', [], '该设置在任务期间已变化，未覆盖。');
    return saving ? operation(title, 'unknown', [], '保存结果未能核实，请检查本机设置。')
      : operation(title, 'failed', [], signal.aborted ? '保存前已停止。' : '无法读取本机设置。');
  }
}

function routeEdit(config: AiConfig, { stage, channelId, modelId, follow }: z.output<typeof routeInput>) {
  if (stage !== 'story' && follow !== undefined && channelId === undefined && modelId === undefined)
    return AiConfigSchema.parse(setModelRouteFollow(config, stage, follow));
  if (follow || (channelId === undefined && modelId === undefined)) return;
  const current = selectedModelRoute(config, stage);
  const next = { channelId: channelId ?? current.channelId,
    modelId: modelId ?? (channelId && channelId !== current.channelId ? '' : current.modelId) };
  return AiConfigSchema.parse({ ...config, routes: { ...config.routes,
    [stage]: stage === 'story' ? next : { mode: 'independent', ...next } } });
}

function parameterEdit(config: AiConfig, args: z.output<typeof parametersInput>) {
  const copy = structuredClone(config);
  const channel = copy.channels.find(item => item.id === args.channelId);
  if (!channel) return;
  for (const key of ['temperature', 'maxOutputTokens'] as const) {
    if (args[key] === null) delete channel.parameters[key];
    else if (args[key] !== undefined) channel.parameters[key] = args[key];
  }
  return copy;
}

// A changed provider may retain the old channel ID. Never apply a previous plan to that provider.
function targetChannel(config: AiConfig, id: string) {
  const channel = config.channels.find(item => item.id === id);
  if (!channel) throw new AiConfigConflict('目标渠道');
  return [channel.protocol, channel.baseUrl, channel.vertex, channel.defaultModel];
}

type Plan = {
  title: string;
  path: string;
  channelId: string;
  inherited?: ModelRoute;
  select(config: AiConfig): unknown;
  edited: AiConfig;
};

export function settingsActions(ctx: ActionContext): AssistantTool[] {
  let ordinary: Settings | undefined;
  let stored = false;
  try {
    const disk = readPreferences();
    stored = !!disk;
    ordinary = disk ?? structuredClone(ctx.settings());
  } catch { /* Damaged preferences do not affect model routing. */ }
  let config: AiConfig | undefined;
  try { config = readAiConfig(localStorage); } catch { /* Ordinary preferences remain independent. */ }

  async function commit(base: AiConfig, plan: Plan, signal: AbortSignal) {
    const { title, path, edited, select, channelId } = plan;
    const desired = select(edited);
    try {
      return await withAiSaveLock((publish, registerUndo) => {
        signal.throwIfAborted();
        const latest = readAiConfig(localStorage);
        if (!same(targetChannel(base, channelId), targetChannel(latest, channelId)))
          throw new AiConfigConflict('渠道服务商或默认模型');
        const current = select(latest);
        checkChange(select(base), current, desired);
        if (same(current, desired)) return operation(title, 'unchanged', [], '指定配置已经一致。');
        if (plan.inherited && selectedModelRoute(latest, plan.inherited).channelId !== channelId)
          throw new AiConfigConflict('跟随的渠道');
        // This writer never changes providers, credential slots, keys or remember flags.
        const { draft } = mergeAiDraft(storedDraft(base, []), storedDraft(edited, []), storedDraft(latest, []), [], []);
        const rollback = captureAiConfigUndo(localStorage);
        registerUndo(() => rollback() ? undefined : '配置回滚未能核实。');
        saveAiConfig(localStorage, draft.config);
        const saved = readAiConfig(localStorage);
        const actual = select(saved);
        if (!same(actual, desired)) throw new Error('配置复读失败');
        const uses = stages.filter(([id]) => selectedModelRoute(saved, id).channelId === channelId).map(([, label]) => label);
        publish();
        return operation(title, 'applied', differences(current, actual, path),
          '已保存并复读。后续请求使用新配置。' + (uses.length ? '当前渠道用于' + uses.join('、') + '。' : '尚无任务使用该渠道。'));
      });
    } catch (error) {
      if (error instanceof AiReloadRequired) return operation(title, 'unknown', [], '保存或回滚未能核实，请重新读取模型配置。');
      if (error instanceof AiConfigConflict) return operation(title, 'failed', [], '配置已变化或依赖渠道缺少模型，未保存。');
      return operation(title, 'failed', [], signal.aborted ? '保存前已停止。' : '模型配置未保存，请检查浏览器存储和配置。');
    }
  }

  async function ai(title: string, signal: AbortSignal, plan: (base: AiConfig) => Omit<Plan, 'title'> | undefined) {
    if (!config) return operation(title, 'failed', [], '无法读取模型配置。');
    let requested;
    try { requested = plan(config); } catch { /* Ignore raw parsing errors, which may include private data. */ }
    if (!requested) return operation(title, 'failed', [], '请核对目标渠道、任务及模型分配。');
    const result = await commit(config, { title, ...requested }, signal);
    if (result.evidence.operation?.status === 'applied') config = requested.edited;
    return protectData(result, ctx.secrets);
  }

  return [
    defineTool(update, preferences, async (patch, signal) => {
      if (!ordinary) return operation('游戏设置', 'failed', [], '无法读取本机设置。');
      const result = updatePreferences(ctx, signal, ordinary, patch, stored);
      if (result.evidence.operation?.status === 'applied') {
        // An unrelated edit in a different tab was preserved, not acknowledged as our new basis.
        const next = patchSettings(ordinary, ordinary, patch);
        if (next.success) ordinary = next.data;
        stored = true;
      }
      return protectData(result, ctx.secrets);
    }),
    defineTool(route, routeInput, (args, signal) => ai('模型分配', signal, base => {
      const edited = routeEdit(base, args);
      if (!edited) return;
      const selection = edited.routes[args.stage];
      const inherited = !('channelId' in selection) ? followTargets[selection.mode]
        : args.channelId === undefined && args.modelId !== undefined ? args.stage : undefined;
      return { path: 'routes.' + args.stage, edited, inherited,
        channelId: selectedModelRoute(edited, args.stage).channelId, select: config => config.routes[args.stage] };
    })),
    defineTool(parameters, parametersInput, (args, signal) => ai('渠道共享参数', signal, base => {
      const edited = parameterEdit(base, args);
      const { channelId, ...fields } = args;
      if (edited) return { path: 'channels.' + channelId + '.parameters', edited, channelId, select(config) {
        const channel = config.channels.find(item => item.id === channelId)!;
        return Object.fromEntries((Object.keys(fields) as (keyof typeof fields)[]).map(key => [key, channel.parameters[key]]));
      } };
    })),
  ];
}
