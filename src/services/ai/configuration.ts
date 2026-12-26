import { z } from 'zod';
import { AiError, configError, type ConfigContext } from './errors';
import { VertexConfigSchema, defaultVertex, vertexBaseUrl, vertexRoot } from './vertex';
import { IdSchema } from '../../domain/common';
import { readDocument } from '../local/documents';
import { classifyAiAddress, isDirectOnlyAiAddress } from './address';

export const aiConfigKey = 'heijin.ai.v1';
// 主线旧页严格解析 routes，不能把它不认识的键写入共享文档。
export const assistantRouteKey = 'heijin.ai.assistant-route.v1';
export const ProtocolSchema = z.enum(['openai', 'gemini', 'vertex', 'anthropic', 'deepseek']);
export type Protocol = z.infer<typeof ProtocolSchema>;
/** DeepSeek 官方 Chat Completions 兼容 OpenAI 的传输与响应结构，保留独立协议标识。 */
export const isOpenAiCompatible = (protocol: Protocol): protocol is 'openai' | 'deepseek' =>
  protocol === 'openai' || protocol === 'deepseek';
export const isGeminiCompatible = (protocol: string | undefined): protocol is 'gemini' | 'vertex' =>
  protocol === 'gemini' || protocol === 'vertex';
export type AiStage = 'story' | 'entities' | 'variables' | 'world';
export type AiTask = AiStage | 'memory';
export type ModelUse = AiTask | 'phone' | 'theater' | 'imagePrompt' | 'diary' | 'assistant';
export const routeDefaults = {
  entities: 'follow-story', variables: 'follow-story', world: 'follow-story', memory: 'follow-story',
  phone: 'follow-variables', phoneGroup: 'follow-phone', blackbook: 'follow-phone',
  theater: 'follow-story', imagePrompt: 'follow-variables', diary: 'follow-story', assistant: 'follow-story',
} as const;
export type ModelRoute = 'story' | keyof typeof routeDefaults;
export const followTargets = { 'follow-story': 'story', 'follow-variables': 'variables', 'follow-phone': 'phone' } as const;
export const modelIdSchema = z
  .string()
  .min(1)
  .max(200)
  .refine((value) => value === value.trim() && !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value), '模型 ID 不能包含控制字符或首尾空白');
const endpointSchema = z
  .string()
  .refine((value) => classifyAiAddress(value) !== undefined, '服务地址须为 HTTP 或 HTTPS，不能含凭证、查询参数或片段');
const channelFields = z.strictObject({
  id: IdSchema,
  name: z.string().trim().min(1).max(100),
  protocol: ProtocolSchema,
  vertex: VertexConfigSchema.optional(),
  baseUrl: endpointSchema,
  generationRoute: z.enum(['direct', 'relay']).optional(),
  defaultModel: z.union([modelIdSchema, z.literal('')]),
  parameters: z.strictObject({
    temperature: z.number().min(0).max(2).optional(),
    maxOutputTokens: z.number().int().positive().max(1000000).optional(),
  }),
  compatibility: z.strictObject({
    temperature: z.boolean(),
    maxOutputTokens: z.boolean(),
    jsonMode: z.boolean(),
    cotMode: z.enum(['off', 'confirmation', 'prefix']),
    cotModels: z.array(modelIdSchema),
  }),
});
function normalizeChannel(channel: z.infer<typeof channelFields>) {
  if (channel.protocol === 'vertex') {
    // Recompute even for restored/imported settings. Credentials only go to the official host.
    return { ...channel, baseUrl: vertexBaseUrl(channel.vertex), generationRoute: 'direct' as const };
  }
  return isDirectOnlyAiAddress(classifyAiAddress(channel.baseUrl))
    ? { ...channel, generationRoute: 'direct' as const }
    : channel;
}
export const ChannelSchema = channelFields.transform(normalizeChannel);
export type Channel = z.infer<typeof ChannelSchema>;
function routeSchema(modelId: z.ZodType<string, string>) {
  const direct = z.strictObject({
    channelId: z.string(),
    modelId,
  });
  function optionalRoute<M extends keyof typeof followTargets>(mode: M) {
    return z.discriminatedUnion('mode', [
      z.strictObject({ mode: z.literal(mode), independent: direct.optional() }),
      direct.extend({ mode: z.literal('independent') }),
    ]);
  }
  return z.strictObject({
    story: direct,
    entities: optionalRoute(routeDefaults.entities).optional(),
    variables: optionalRoute(routeDefaults.variables),
    world: optionalRoute(routeDefaults.world),
    phone: optionalRoute(routeDefaults.phone).default({ mode: routeDefaults.phone }),
    memory: optionalRoute(routeDefaults.memory).default({ mode: routeDefaults.memory }),
    phoneGroup: optionalRoute(routeDefaults.phoneGroup).default({ mode: routeDefaults.phoneGroup }),
    blackbook: optionalRoute(routeDefaults.blackbook).default({ mode: routeDefaults.blackbook }),
    theater: optionalRoute(routeDefaults.theater).default({ mode: routeDefaults.theater }),
    imagePrompt: optionalRoute(routeDefaults.imagePrompt).default({ mode: routeDefaults.imagePrompt }),
    diary: optionalRoute(routeDefaults.diary).default({ mode: routeDefaults.diary }),
    assistant: optionalRoute(routeDefaults.assistant).default({ mode: routeDefaults.assistant }),
  }).transform(routes => ({ ...routes, entities: routes.entities ?? structuredClone(routes.variables) }));
}
const routes = routeSchema(z.union([modelIdSchema, z.literal('')]));
const editableRoutes = routeSchema(z.string());
const AssistantRouteSchema = routes.in.shape.assistant.unwrap();
const configFields = z.strictObject({
  version: z.literal(1),
  channels: z.array(ChannelSchema),
  routes,
});
export const AiConfigSchema = configFields
  .superRefine((config, ctx) => {
    if (new Set(config.channels.map((c) => c.id)).size !== config.channels.length)
      ctx.addIssue({ code: 'custom', path: ['channels'], message: '渠道 ID 重复' });
    for (const [stage, route] of Object.entries(config.routes)) {
      const saved = 'independent' in route ? route.independent : undefined;
      if (
        'channelId' in route &&
        route.channelId &&
        !config.channels.some((c) => c.id === route.channelId)
      )
        ctx.addIssue({ code: 'custom', path: ['routes', stage, 'channelId'], message: '路由引用的渠道不存在' });
      if (saved?.channelId && !config.channels.some((c) => c.id === saved.channelId))
        ctx.addIssue({ code: 'custom', path: ['routes', stage, 'independent', 'channelId'], message: '独立模型选择引用的渠道不存在' });
    }
  });
export type AiConfig = z.infer<typeof AiConfigSchema>;

// Use the same chain for draft previews, request snapshots and error attribution.
export function routeSelection(config: AiConfig, stage: ModelRoute) {
  const seen = new Set<ModelRoute>();
  let source = stage;
  let mode: NonNullable<ConfigContext['mode']> = 'independent';
  while (!seen.has(source)) {
    seen.add(source);
    const selected = config.routes?.[source];
    if (!selected || typeof selected !== 'object') break;
    if ('channelId' in selected && (source === 'story' || 'mode' in selected && selected.mode === 'independent'))
      return { route: selected, context: { stage, source, mode } };
    if (source === 'story' || !('mode' in selected) || selected.mode !== routeDefaults[source]) break;
    mode = 'follow';
    source = followTargets[selected.mode];
  }
  if (source === stage) throw configError('route_invalid', `routes.${stage}`, { stage });
  throw configError('follow_missing', `routes.${source}`, {
    stage, mode: 'follow', source: source === 'story' ? source : undefined,
  });
}

export function modelIssue(value: unknown) {
  return typeof value === 'string' && value !== value.trim() ? 'model_whitespace' : 'model_invalid';
}

export function channelIssue(path: PropertyKey[], channel: Partial<Channel> | undefined, context?: ConfigContext) {
  const [field, part] = path;
  const fail = (rule: Parameters<typeof configError>[0], name: string) => configError(rule, name, context);
  switch (field) {
    case 'id': return fail('channel_invalid', 'channel.id');
    case 'name': return fail('channel_name', 'channel.name');
    case 'protocol': return fail('protocol_invalid', 'channel.protocol');
    case 'generationRoute': return fail('channel_invalid', 'channel.generationRoute');
    case 'baseUrl': return fail(channel?.baseUrl ? 'base_url_invalid' : 'base_url_missing', 'channel.baseUrl');
    case 'defaultModel': return fail(modelIssue(channel?.defaultModel), 'channel.defaultModel');
    case 'vertex':
      if (part === 'projectId') return fail('vertex_project', 'channel.vertex.projectId');
      if (part === 'location') return fail('vertex_location', 'channel.vertex.location');
      return fail('vertex_invalid', part === 'auth' ? 'channel.vertex.auth' : 'channel.vertex');
    case 'parameters':
      if (part === 'maxOutputTokens') return fail('output_tokens_invalid', 'channel.parameters.maxOutputTokens');
      if (part === 'temperature') return fail('temperature_invalid', 'channel.parameters.temperature');
      return fail('parameters_invalid', 'channel.parameters');
    case 'compatibility': return fail('compatibility_invalid', part === 'cotModels' ? 'channel.compatibility.cotModels' : 'channel.compatibility');
    default: return fail('channel_invalid', 'channel');
  }
}

function routeName(value: unknown): value is ModelRoute {
  return value === 'story' || typeof value === 'string' && Object.hasOwn(routeDefaults, value);
}

// A shared or unused channel has no unique owner during global document validation.
export function channelOwner(config: AiConfig, channel: Channel, requested?: ModelRoute) {
  if (!channel?.id) return;
  if (requested) {
    try {
      const { context, route } = routeSelection(config, requested);
      if (route.channelId === channel.id) return context;
    } catch { /* The document may also have a broken route. */ }
  }
  const owners = Object.keys(config.routes ?? {}).filter(routeName).filter(stage => {
    const selection = config.routes[stage];
    return selection && typeof selection === 'object' && 'channelId' in selection && selection.channelId === channel.id;
  });
  if (owners.length === 1) {
    try { return routeSelection(config, owners[0]).context; }
    catch { /* No reliable source for a malformed route. */ }
  }
}

// Only translate a schema failure. Never copy raw issue text, unknown keys or channel identifiers.
export function configIssue(config: AiConfig, issue: z.ZodIssue, requested?: ModelRoute) {
  const [root, key, field, nested] = issue.path;
  if (root === 'channels') {
    if (issue.code === 'custom' && key === undefined) return configError('duplicate_channel', 'channels');
    if (typeof key !== 'number') return configError('channel_invalid', 'channels');
    const channel = config.channels[key];
    const owner = channelOwner(config, channel, requested);
    return channelIssue(issue.path.slice(2), channel, owner);
  }
  if (root !== 'routes') return configError('config_invalid', 'aiConfig');
  if (!routeName(key)) return configError('config_invalid', 'routes');
  const route = config.routes[key];
  const saved = field === 'independent';
  const part = saved ? nested : field;
  const prefix = `routes.${key}${saved ? '.independent' : ''}`;
  const path = part === 'modelId' || part === 'channelId' || part === 'mode' ? prefix + '.' + part : prefix;
  // A saved choice belongs to its own row even when a different route is currently in use.
  let context: ConfigContext = { stage: key };
  try {
    const active = routeSelection(config, !saved && requested ? requested : key).context;
    context = saved || active.source === key ? active : routeSelection(config, key).context;
  } catch (error) {
    if (!saved && error instanceof AiError && error.details?.configSource === key) return error;
  }
  if (issue.code === 'custom' && part === 'channelId')
    return configError(saved ? 'saved_channel_missing' : 'channel_not_found', path, context);
  if (route && typeof route === 'object') {
    const direct = saved && 'independent' in route ? route.independent : route;
    if (part === 'modelId' && direct && typeof direct === 'object' && 'modelId' in direct && typeof direct.modelId === 'string')
      return configError(modelIssue(direct.modelId), path, context);
    if (saved || 'mode' in route && route.mode === 'independent') return configError('independent_incomplete', path, context);
  }
  return configError('route_invalid', path, context);
}

export function parseAiConfig(value: unknown, stage?: ModelRoute) {
  const result = AiConfigSchema.safeParse(value);
  if (!result.success) {
    // Apply the same legacy defaults for attribution only. The failed document never becomes a request.
    const raw = value as AiConfig;
    const resolved = editableRoutes.safeParse(raw?.routes);
    throw configIssue(resolved.success ? { ...raw, routes: resolved.data } : raw, result.error.issues[0], stage);
  }
  return result.data;
}

export function defaultAiConfig(): AiConfig {
  return AiConfigSchema.parse({ version: 1, channels: [], routes: {
    story: { channelId: '', modelId: '' }, variables: { mode: routeDefaults.variables }, world: { mode: routeDefaults.world },
  } });
}
export const defaultUrls: Record<Protocol, string> = {
  openai: 'https://api.openai.com/v1',
  vertex: vertexRoot,
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  anthropic: 'https://api.anthropic.com/v1',
  deepseek: 'https://api.deepseek.com',
};
export const defaultMaxOutputTokens = 32768;
export function newChannel(protocol: Protocol = 'openai'): Channel {
  return {
    id: crypto.randomUUID(),
    name: '新渠道',
    protocol,
    baseUrl: defaultUrls[protocol],
    ...(protocol === 'vertex' ? { vertex: { ...defaultVertex }, generationRoute: 'direct' as const } : {}),
    defaultModel: '',
    parameters: { maxOutputTokens: defaultMaxOutputTokens },
    compatibility: {
      temperature: true,
      maxOutputTokens: true,
      jsonMode: false,
      cotMode: 'confirmation',
      cotModels: [],
    },
  };
}
function readAssistantRoute(storage: Pick<Storage, 'getItem'>) {
  try { return readDocument(storage, assistantRouteKey, AssistantRouteSchema); }
  catch { return undefined; } // 助手偏好不可读时仍能用原有渠道和模型分配。
}

function readConfigDocument(storage: Pick<Storage, 'getItem'>) {
  try { return readDocument(storage, aiConfigKey, z.unknown()); }
  catch (error) { throw configError(error instanceof SyntaxError ? 'json_invalid' : 'storage_unavailable', 'aiConfig'); }
}

function withAssistantRoute(storage: Pick<Storage, 'getItem'>, config: AiConfig) {
  // 第二阶段集成页会内嵌独立选择或备份。它自动补出的默认跟随不应覆盖新页的选择。
  const inline = config.routes.assistant;
  if (inline.mode === 'independent' || inline.independent) return config;
  const route = readAssistantRoute(storage);
  if (!route) return config;
  // 旧页可能已删除独立渠道。与 removeChannel 保持一致，去掉失效引用，读取不写盘。
  const id = route.mode === 'independent' ? route.channelId : route.independent?.channelId;
  if (!id || config.channels.some(item => item.id === id)) config.routes.assistant = route;
  return config;
}

export function readAiConfig(storage: Pick<Storage, 'getItem'>, stage?: ModelRoute) {
  const raw = readConfigDocument(storage);
  return raw === undefined ? defaultAiConfig() : withAssistantRoute(storage, parseAiConfig(raw, stage));
}

// Settings only. Keep the exact values players can edit, including dangling choices.
// Identity, protocol, credential slots, route shapes and version stay strict.
const editableConfig = configFields.extend({
  channels: z.array(channelFields.extend({
    name: z.string(), baseUrl: z.string(), defaultModel: z.string(),
    parameters: z.strictObject({ temperature: z.number().optional(), maxOutputTokens: z.number().optional() }),
  }).refine(channel => channel.protocol !== 'vertex' || endpointSchema.safeParse(channel.baseUrl).success, { path: ['baseUrl'] })
    .transform(normalizeChannel)),
  routes: editableRoutes,
}).refine(config => new Set(config.channels.map(channel => channel.id)).size === config.channels.length, { path: ['channels'] });

export function readAiConfigForEditing(storage: Pick<Storage, 'getItem'>): AiConfig {
  const raw = readConfigDocument(storage);
  if (raw === undefined) return defaultAiConfig();
  const checked = AiConfigSchema.safeParse(raw);
  if (checked.success) return withAssistantRoute(storage, checked.data);
  const editable = editableConfig.safeParse(raw);
  if (!editable.success) throw configIssue(raw as AiConfig, editable.error.issues[0]);
  return withAssistantRoute(storage, editable.data);
}

export function saveAiConfig(storage: Pick<Storage, 'getItem' | 'setItem'>, config: AiConfig) {
  const parsed = AiConfigSchema.parse(config);
  const { assistant, ...routes } = parsed.routes;
  const stored = readAssistantRoute(storage);
  if ((stored || assistant.mode === 'independent' || assistant.independent)
    && JSON.stringify(stored) !== JSON.stringify(assistant))
    storage.setItem(assistantRouteKey, JSON.stringify(assistant));
  storage.setItem(aiConfigKey, JSON.stringify({ ...parsed, routes }));
  return parsed;
}

/** Capture both physical documents under the existing settings lock, before any credential changes. */
export function captureAiConfigUndo(storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>) {
  const before = [aiConfigKey, assistantRouteKey].map(key => [key, storage.getItem(key)] as const);
  return () => {
    let restored = true;
    for (const [key, value] of before) {
      try {
        if (storage.getItem(key) === value) continue;
        if (value === null) storage.removeItem(key);
        else storage.setItem(key, value);
        if (storage.getItem(key) !== value) restored = false;
      } catch { restored = false; }
    }
    return restored;
  };
}
export function setModelRouteFollow(config: AiConfig, stage: Exclude<ModelRoute, 'story'>, follow: boolean): AiConfig {
  const route = config.routes[stage];
  if ((route.mode !== 'independent') === follow) return config;
  const next = route.mode === 'independent'
    ? { mode: routeDefaults[stage], ...(route.channelId ? { independent: { channelId: route.channelId, modelId: route.modelId } } : {}) }
    : { mode: 'independent' as const, ...(route.independent ?? { channelId: '', modelId: '' }) };
  return { ...config, routes: { ...config.routes, [stage]: next } };
}
export function removeChannel(config: AiConfig, id: string): AiConfig {
  const routes = { ...config.routes };
  if (routes.story.channelId === id) routes.story = { channelId: '', modelId: '' };
  for (const stage of Object.keys(routeDefaults) as (keyof typeof routeDefaults)[]) {
    const route = routes[stage];
    const uses = route.mode === 'independent' ? route.channelId === id : route.independent?.channelId === id;
    if (uses) Object.assign(routes, { [stage]: { mode: routeDefaults[stage] } });
  }
  return { ...config, channels: config.channels.filter(channel => channel.id !== id), routes };
}
