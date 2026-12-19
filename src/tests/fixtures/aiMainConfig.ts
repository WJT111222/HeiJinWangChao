// 固定在 origin/main 420d194 的配置读写和严格路由 Schema，避免用新版解析器模拟旧标签页。
// 渠道字段和模型 ID 沿用两版相同的定义。
import { z } from 'zod';
import { ChannelSchema, modelIdSchema } from '../../services/ai/configuration';
import { readDocument, writeDocument } from '../../services/local/documents';

const aiConfigKey = 'heijin.ai.v1';
export const routeDefaults = {
  entities: 'follow-story', variables: 'follow-story', world: 'follow-story', memory: 'follow-story',
  phone: 'follow-variables', phoneGroup: 'follow-phone', blackbook: 'follow-phone',
  theater: 'follow-story', imagePrompt: 'follow-variables', diary: 'follow-story',
} as const;
export const followTargets = { 'follow-story': 'story', 'follow-variables': 'variables', 'follow-phone': 'phone' } as const;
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
export function readAiConfig(storage: Pick<Storage, 'getItem'>) {
  return readDocument(storage, aiConfigKey, AiConfigSchema) ?? defaultAiConfig();
}
export function saveAiConfig(storage: Pick<Storage, 'setItem'>, config: AiConfig) {
  return writeDocument(storage, aiConfigKey, AiConfigSchema, config);
}
