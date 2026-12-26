import { ChannelSchema, channelIssue, defaultMaxOutputTokens, modelIdSchema, modelIssue, parseAiConfig, routeSelection } from './configuration';
import type { AiConfig, ModelRoute, ModelUse, Channel } from './configuration';
import { credentialId, type CredentialVault } from './credentials';
import { vertexConfigIssue } from './vertex';
import { AiError, configError } from './errors';
import { thinkingCapability } from './thinking';
import type { ThinkingCapability } from './thinking';

const secrets = new WeakMap<object, string>();
export interface RequestSnapshot {
  readonly channel: Readonly<Channel>;
  readonly model: string;
  readonly stage: ModelUse;
  readonly useCot: boolean;
  readonly thinkingCapability: ThinkingCapability;
  readonly diagnostics: readonly string[];
}
export function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}
export function channelSnapshot(
  channel: Channel,
  vault: CredentialVault,
  model = channel.defaultModel,
  stage: RequestSnapshot['stage'] = 'story',
  selection?: { route: ModelRoute; source: ModelRoute; useDefault: boolean },
): RequestSnapshot {
  // A channel test or model listing alone does not establish a workflow stage.
  const { route, source } = selection ?? {};
  const parsed = ChannelSchema.safeParse(channel);
  if (!parsed.success) throw channelIssue(parsed.error.issues[0].path, channel, route, source);
  const modelPath = selection && !selection.useDefault ? `routes.${source}.modelId` : 'channel.defaultModel';
  if (model && !modelIdSchema.safeParse(model).success) throw configError(modelIssue(model), modelPath, route, source);
  if (channel.protocol === 'vertex') {
    const issue = vertexConfigIssue(parsed.data.vertex);
    if (issue) throw configError(issue, issue === 'vertex_project' ? 'channel.vertex.projectId'
      : issue === 'vertex_location' ? 'channel.vertex.location' : 'channel.vertex', route, source);
  }
  let secret: string;
  try { secret = vault.get(credentialId(parsed.data)); }
  catch { throw configError('credential_unavailable', 'channel.credentials', route, source); }
  if (!secret) {
    if (channel.protocol === 'vertex' && channel.vertex?.auth === 'oauth')
      throw configError('vertex_token_missing', 'channel.vertex.token', route, source);
    throw configError('api_key_missing', 'channel.credentials', route, source);
  }
  if (parsed.data.baseUrl.includes(secret)) throw configError('credential_in_address', 'channel.baseUrl', route, source);
  if (model.includes(secret)) throw configError('credential_in_model', modelPath, route, source);
  parsed.data.parameters.maxOutputTokens ??= defaultMaxOutputTokens;
  const diagnostics: string[] = [];
  const compatibility = parsed.data.compatibility;
  const useCot = cotSupported(parsed.data, model, stage);
  if (stage === 'story' && compatibility.cotMode === 'prefix') diagnostics.push('COT_PREFIX_FALLBACK_COMPLETE_HISTORY');
  if (compatibility.cotMode !== 'off' && !useCot) diagnostics.push('COT_SKIPPED_PROTOCOL_OR_MODEL');
  const snapshot = freeze({ channel: parsed.data, model, stage, useCot, diagnostics,
    thinkingCapability: stage === 'imagePrompt' || stage === 'diary' ? 'none' as const : thinkingCapability(parsed.data, model, stage === 'assistant') });
  secrets.set(snapshot, secret);
  return snapshot;
}
// The settings editor can resolve a partially filled draft without validating unrelated channels.
export function selectedModelRoute(config: AiConfig, stage: ModelRoute) {
  return routeSelection(config, stage).route;
}
function resolvedRoute(config: AiConfig, stage: ModelRoute) {
  const checked = parseAiConfig(config, stage);
  const { route, source } = routeSelection(checked, stage);
  const channel = checked.channels.find((c) => c.id === route.channelId);
  if (!channel) {
    if (!checked.channels.length) throw configError('channels_empty', 'channels', stage, source);
    throw configError(route.channelId ? 'channel_not_found' : 'channel_missing', `routes.${source}.channelId`, stage, source);
  }
  const model = route.modelId || channel.defaultModel;
  if (!modelIdSchema.safeParse(model).success)
    throw configError(model ? modelIssue(model) : 'model_missing', `routes.${source}.modelId`, stage, source);
  return { channel, model, source, useDefault: !route.modelId };
}
export function resolveModelRoute(config: AiConfig, stage: ModelRoute) {
  const { channel, model } = resolvedRoute(config, stage);
  return { channel, model };
}
// 完整历史确认不依赖模型名单；旧名单仅为配置读取兼容保留。
export function cotSupported(channel: Channel, _model: string, stage: RequestSnapshot['stage']) {
  return stage === 'story' && channel.compatibility.cotMode !== 'off';
}
export function requestSnapshot(
  config: AiConfig,
  stage: RequestSnapshot['stage'],
  vault: CredentialVault,
  options?: { route: ModelRoute },
): RequestSnapshot {
  const route = options?.route ?? stage;
  const { channel, model, source, useDefault } = resolvedRoute(config, route);
  return channelSnapshot(channel, vault, model, stage, { route, source, useDefault });
}
/** Narrow an existing request's output budget without re-reading routing or credentials. */
export function cappedSnapshot(snapshot: RequestSnapshot, max: number): RequestSnapshot {
  if (!Number.isSafeInteger(max) || max < 1 || !snapshot.channel.compatibility.maxOutputTokens) throw new AiError('configuration');
  const parameters = snapshot.channel.parameters;
  const capped = freeze({ ...snapshot, channel: { ...snapshot.channel, parameters: { ...parameters,
    maxOutputTokens: Math.min(parameters.maxOutputTokens ?? max, max) } } });
  secrets.set(capped, secretFor(snapshot));
  return capped;
}

export function secretFor(snapshot: RequestSnapshot) {
  const key = secrets.get(snapshot);
  if (!key) throw new AiError('credentials');
  return key;
}
