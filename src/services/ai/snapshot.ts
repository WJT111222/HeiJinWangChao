import { AiConfigSchema, ChannelSchema, defaultMaxOutputTokens, followTargets, modelIdSchema } from './configuration';
import type { AiConfig, ModelRoute, ModelUse, Channel } from './configuration';
import { credentialId, type CredentialVault } from './credentials';
import { vertexConfigValid } from './vertex';
import { AiError } from './errors';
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
): RequestSnapshot {
  const parsed = ChannelSchema.safeParse(channel);
  if (!parsed.success) throw new AiError('configuration');
  if (model && !modelIdSchema.safeParse(model).success) throw new AiError('configuration');
  if (channel.protocol === 'vertex' && !vertexConfigValid(parsed.data.vertex))
    throw new AiError('configuration', undefined, { fieldPath: 'channel.vertex' });
  const secret = vault.get(credentialId(parsed.data));
  if (!secret) throw new AiError('credentials', undefined, channel.protocol === 'vertex' && channel.vertex?.auth === 'oauth'
    ? { fieldPath: 'channel.vertex.token' } : undefined);
  if (parsed.data.baseUrl.includes(secret) || model.includes(secret))
    throw new AiError('configuration');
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
  const seen = new Set<ModelRoute>();
  while (!seen.has(stage)) {
    seen.add(stage);
    const selected = config.routes[stage];
    if (!selected) break;
    if ('channelId' in selected) return selected;
    stage = followTargets[selected.mode];
  }
  throw new AiError('configuration');
}
export function resolveModelRoute(config: AiConfig, stage: ModelRoute) {
  const checked = AiConfigSchema.safeParse(config);
  if (!checked.success) throw new AiError('configuration');
  const route = selectedModelRoute(checked.data, stage);
  const channel = checked.data.channels.find((c) => c.id === route.channelId);
  if (!channel) throw new AiError('configuration');
  const model = route.modelId || channel.defaultModel;
  if (!modelIdSchema.safeParse(model).success) throw new AiError('configuration');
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
  const { channel, model } = resolveModelRoute(config, options?.route ?? stage);
  return channelSnapshot(channel, vault, model, stage);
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
