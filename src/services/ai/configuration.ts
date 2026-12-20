import { z } from 'zod';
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
export const ChannelSchema = z.strictObject({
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
}).transform(channel => {
  if (channel.protocol === 'vertex') {
    // Recompute even for restored/imported settings. Credentials only go to the official host.
    return { ...channel, baseUrl: vertexBaseUrl(channel.vertex), generationRoute: 'direct' as const };
  }
  return isDirectOnlyAiAddress(classifyAiAddress(channel.baseUrl))
    ? { ...channel, generationRoute: 'direct' as const }
    : channel;
});
export type Channel = z.infer<typeof ChannelSchema>;
const direct = z.strictObject({
  channelId: z.string(),
  modelId: z.union([modelIdSchema, z.literal('')]),
});
function optionalRoute<M extends keyof typeof followTargets>(mode: M) {
  return z.discriminatedUnion('mode', [
    z.strictObject({ mode: z.literal(mode), independent: direct.optional() }),
    direct.extend({ mode: z.literal('independent') }),
  ]);
}
const AssistantRouteSchema = optionalRoute(routeDefaults.assistant);
export const AiConfigSchema = z
  .strictObject({
    version: z.literal(1),
    channels: z.array(ChannelSchema),
    routes: z.strictObject({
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
      assistant: AssistantRouteSchema.default({ mode: routeDefaults.assistant }),
    }).transform(routes => ({ ...routes, entities: routes.entities ?? structuredClone(routes.variables) })),
  })
  .superRefine((config, ctx) => {
    if (new Set(config.channels.map((c) => c.id)).size !== config.channels.length)
      ctx.addIssue({ code: 'custom', message: '渠道 ID 重复' });
    for (const route of Object.values(config.routes)) {
      const saved = 'independent' in route ? route.independent : undefined;
      if (
        'channelId' in route &&
        route.channelId &&
        !config.channels.some((c) => c.id === route.channelId)
      )
        ctx.addIssue({ code: 'custom', message: '路由引用的渠道不存在' });
      if (saved?.channelId && !config.channels.some((c) => c.id === saved.channelId))
        ctx.addIssue({ code: 'custom', message: '独立模型选择引用的渠道不存在' });
    }
  });
export type AiConfig = z.infer<typeof AiConfigSchema>;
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

export function readAiConfig(storage: Pick<Storage, 'getItem'>) {
  const config = readDocument(storage, aiConfigKey, AiConfigSchema);
  if (!config) return defaultAiConfig();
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
