import { z } from 'zod';
import type { ModelRoute } from './configuration';

const names = {
  story: '正文生成', entities: '人物与实体', variables: '主角与现场', world: '场外与网络',
  memory: '记忆总结', phone: '私聊回复', phoneGroup: '群聊回复', blackbook: '小黑书刷新',
  theater: '小剧场', imagePrompt: '生图提示词', diary: '伴侣日记', assistant: '智能助手',
} satisfies Record<ModelRoute, string>;

export const configRules = {
  storage_unavailable: '无法读取浏览器中的 AI 配置，请检查存储权限。',
  json_invalid: '本地 AI 配置无法解析，原始数据已保留。',
  config_invalid: '本地 AI 配置结构损坏或版本不兼容，原始数据已保留。',
  channels_empty: '尚未添加 AI 渠道。',
  channel_missing: '尚未选择渠道。',
  channel_not_found: '指定的渠道已不存在，请重新选择。',
  saved_channel_missing: '此前保留的独立配置引用了已不存在的渠道。',
  channel_invalid: '渠道资料不完整或格式不正确。',
  duplicate_channel: '多个渠道使用了同一个内部标识。',
  channel_name: '渠道名称不能为空，且最多为 100 个字符。',
  base_url_missing: '尚未填写 API 基础地址。',
  base_url_invalid: 'API 基础地址须使用 HTTP 或 HTTPS，且不能包含凭证、查询参数或片段。',
  protocol_invalid: '渠道的服务商协议无效。',
  route_invalid: '模型分配不完整或来源无效。',
  independent_incomplete: '单独指定的渠道或模型配置不完整。',
  follow_missing: '找不到要跟随的模型配置。',
  model_missing: '尚未选择模型，渠道也没有默认模型。',
  model_whitespace: '模型 ID 首尾有空白，请去掉空白。',
  model_invalid: '模型 ID 格式不正确，请检查控制字符和长度（最多 200 个字符）。',
  api_key_missing: '该渠道尚未填写 API 密钥。',
  credential_unavailable: '当前会话无法读取凭证，请检查浏览器存储权限。',
  vertex_invalid: 'Vertex AI 认证信息不完整，请检查认证方式、项目 ID 和区域。',
  vertex_project: 'Vertex AI 项目 ID 为空或格式不正确。',
  vertex_location: 'Vertex AI 区域为空或格式不正确。',
  vertex_token_missing: '该渠道尚未填写 Vertex AI 的 OAuth 访问令牌。',
  credential_in_address: '服务地址中含有凭证，请移除并更换凭证。',
  credential_in_model: '模型 ID 中含有凭证，请移除并更换凭证。',
  parameters_invalid: '渠道参数配置不完整或格式不正确。',
  temperature_invalid: '温度必须是 0 至 2 之间的数值。',
  output_tokens_invalid: '最大输出 Token 必须是 1 至 1000000 之间的整数。',
  compatibility_invalid: '渠道兼容选项无效，请核对高级设置。',
} as const;
export type ConfigRule = keyof typeof configRules;
const route = z.enum(Object.keys(names) as ModelRoute[]);
export const configFields = {
  configStage: z.union([route, z.literal('global')]),
  configSource: route.optional(),
  routeMode: z.enum(['independent', 'follow']).optional(),
  configRule: z.enum(Object.keys(configRules) as ConfigRule[]),
};
const channelFields = ['channel', 'channel.id', 'channel.name', 'channel.protocol', 'channel.baseUrl',
  'channel.generationRoute', 'channel.defaultModel', 'channel.parameters', 'channel.parameters.temperature',
  'channel.parameters.maxOutputTokens', 'channel.compatibility', 'channel.compatibility.cotModels',
  'channel.vertex', 'channel.vertex.auth', 'channel.vertex.projectId', 'channel.vertex.location',
  'channel.vertex.token', 'channel.credentials'];
const routeFields = route.options.flatMap(source =>
  ['', '.mode', '.channelId', '.modelId', '.independent', '.independent.channelId', '.independent.modelId']
    .map(suffix => `routes.${source}${suffix}`));
const diagnostic = z.object({ ...configFields,
  fieldPath: z.enum(['aiConfig', 'channels', 'routes', ...channelFields, ...routeFields]),
});
export type ConfigDiagnostic = z.infer<typeof diagnostic>;
export type ConfigTarget = { page: 'channels' | 'routing'; source?: ModelRoute };

export function safeConfigDiagnostic(value: unknown) {
  const parsed = diagnostic.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

export function configTarget(details: ConfigDiagnostic): ConfigTarget {
  const page = details.fieldPath.startsWith('routes') ? 'routing' : 'channels';
  // The row that owns a saved choice can differ from the active provider.
  const owner = page === 'routing' ? route.safeParse(details.fieldPath.split('.')[1]).data : undefined;
  return { page, source: owner ?? details.configSource };
}

export function configMessage(details: ConfigDiagnostic) {
  const { configStage, configSource, configRule, routeMode } = details;
  const label = configStage === 'global' ? '全局 AI 配置' : names[configStage];
  const follow = routeMode === 'follow' && configSource ? `当前跟随${names[configSource]}，` : '';
  const target = configTarget(details);
  const page = target.page === 'channels' ? '渠道与密钥' : '模型分配' + (target.source ? ' → ' + names[target.source] : '');
  const saved = details.fieldPath.includes('.independent');
  const prefix = saved && follow ? follow + '但' : follow;
  const subject = saved && configRule !== 'saved_channel_missing' ? '此前保留的独立配置有误。' : '';
  const action = ['storage_unavailable', 'credential_unavailable', 'json_invalid', 'config_invalid', 'duplicate_channel',
    'independent_incomplete', 'route_invalid', 'follow_missing', 'channel_invalid', 'protocol_invalid', 'compatibility_invalid',
    'parameters_invalid'].includes(configRule) ? '查看恢复说明'
    : saved ? '重新指定或清除失效的独立配置'
    : configRule === 'model_missing' ? '选择模型'
    : configRule === 'channel_missing' || configRule === 'channel_not_found' ? '选择渠道'
    : configRule === 'api_key_missing' ? '补充密钥'
    : configRule === 'vertex_token_missing' ? '补充访问令牌'
    : configRule === 'channels_empty' ? '添加并配置渠道'
    : '检查配置';
  return `【${label}】${prefix}${subject}${configRules[configRule]}\n请前往「设置 → ${page}」${action}。`;
}
