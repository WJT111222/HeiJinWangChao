import { credentialScope } from '../../services/ai/compatibleEndpoints';
import { AiConfigSchema, type AiConfig, type ModelRoute } from '../../services/ai/configuration';
import { credentialId, type VaultSnapshot } from '../../services/ai/credentials';
import { AiConfigConflict } from '../../services/ai/settingsWriteLock';
import { detectPreset, type PresetId } from './aiPresets';

export { AiConfigConflict, AiReloadRequired, AiSaveFailure, LegacyReceiptConflict, readLatestAiSettings, withAiSaveLock }
  from '../../services/ai/settingsWriteLock';

export interface AiDraft {
  config: AiConfig;
  keys: Record<string, string>;
  remember: Record<string, boolean>;
  presets: Record<string, PresetId | ''>;
}

export function storedDraft(config: AiConfig, credentials: VaultSnapshot): AiDraft {
  const draft: AiDraft = { config, keys: {}, remember: {}, presets: {} };
  for (const channel of config.channels) {
    const entry = credentials.find(item => item.id === credentialId(channel));
    const key = entry?.session ?? entry?.persistent ?? '';
    draft.keys[channel.id] = key;
    draft.remember[channel.id] = channel.protocol === 'vertex'
      ? channel.vertex?.auth === 'apiKey' && entry?.session == null && entry?.persistent != null
      : key ? entry?.persistent != null : true;
    draft.presets[channel.id] = detectPreset(channel);
  }
  return draft;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function mergeField(base: unknown, mine: unknown, latest: unknown, label: string): unknown {
  if (same(base, mine) || same(mine, latest)) return latest;
  if (same(base, latest)) return mine;
  if (record(base) && record(mine) && record(latest)) {
    return Object.fromEntries([...new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(latest)])]
      .map(key => [key, mergeField(base[key], mine[key], latest[key], label)]));
  }
  throw new AiConfigConflict(label);
}

export function effectiveRouteModel(config: AiConfig, route: { channelId: string; modelId: string }) {
  return route.modelId || config.channels.find(channel => channel.id === route.channelId)?.defaultModel || '';
}

export function mergeAiDraft(base: AiDraft, mine: AiDraft, latest: AiDraft, before: VaultSnapshot, now: VaultSnapshot) {
  const channels = [];
  const remove: string[] = [], write: string[] = [];
  const ids = new Set([...latest.config.channels, ...mine.config.channels, ...base.config.channels].map(channel => channel.id));
  for (const id of ids) {
    const channel = (draft: AiDraft) => draft.config.channels.find(item => item.id === id);
    const b = channel(base), m = channel(mine), r = channel(latest);
    const label = `渠道「${r?.name || m?.name || b?.name}」`;
    const baseKey = b && credentialId(b), mineKey = m && credentialId(m), latestKey = r && credentialId(r);
    const mineSecret = (mine.keys[id] ?? '') !== (base.keys[id] ?? '') || mine.remember[id] !== base.remember[id]
      || mineKey !== baseKey;
    const existing = now.find(item => item.id === (latestKey ?? mineKey));
    const original = before.find(item => item.id === baseKey);
    const sharedChanged = (original?.persistent ?? null) !== (existing?.persistent ?? null);
    if (b && (!m || !r)) {
      if (!m && !r) continue;
      if (!m && (!same(b, r) || sharedChanged) || !r && (!same(b, m) || mineSecret)) throw new AiConfigConflict(label);
      if (!m) remove.push(id);
      continue;
    }
    if (!b && m && (r || sharedChanged)) throw new AiConfigConflict(label);
    if (b && m && r) {
      const localEndpoint = credentialScope(b.baseUrl) !== credentialScope(m.baseUrl);
      const remoteEndpoint = credentialScope(b.baseUrl) !== credentialScope(r.baseUrl);
      const key = mine.keys[id]?.trim() || null;
      const sameCredential = (existing?.persistent ?? null) === (mine.remember[id] ? key : null)
        && (existing?.session ?? null) === (mine.remember[id] ? null : key);
      if ((mineSecret || localEndpoint) && sharedChanged && !sameCredential
          || mineSecret && latestKey !== baseKey && mineKey !== latestKey
          || mineSecret && remoteEndpoint && credentialScope(m.baseUrl) !== credentialScope(r.baseUrl))
        throw new AiConfigConflict(label + '的密钥或服务地址');
      // Protocol and endpoint must continue to describe the same provider.
      if ((b.protocol !== m.protocol && b.baseUrl !== r.baseUrl || b.protocol !== r.protocol && b.baseUrl !== m.baseUrl)
          && (m.protocol !== r.protocol || m.baseUrl !== r.baseUrl)) throw new AiConfigConflict(label + '的服务商');
    }
    channels.push(mergeField(b, m, r, label));
    if (m && (mineSecret || !b)) write.push(id);
  }
  const routes = { ...latest.config.routes };
  for (const stage of Object.keys(routes) as ModelRoute[]) {
    const b = base.config.routes[stage], m = mine.config.routes[stage], r = routes[stage];
    if (same(b, m) || same(m, r)) continue;
    if (!same(b, r)) throw new AiConfigConflict('模型分配中的同一任务');
    Object.assign(routes, { [stage]: m });
  }
  const result = AiConfigSchema.safeParse({ ...latest.config, channels, routes });
  if (!result.success) throw new AiConfigConflict('相互依赖的渠道或模型分配');
  const merged = result.data;
  const invalidModel = Object.values(merged.routes).some(route => 'channelId' in route
    && (merged.channels.length > 0 || 'mode' in route)
    && (!route.channelId || !effectiveRouteModel(merged, route)));
  if (invalidModel) throw new AiConfigConflict('模型分配依赖的渠道默认模型');
  const draft = storedDraft(merged, now);
  for (const id of write) {
    draft.keys[id] = (mine.keys[id] ?? '').trim();
    const target = merged.channels.find(channel => channel.id === id)!;
    draft.remember[id] = target.protocol === 'vertex' ? target.vertex?.auth === 'apiKey' && Boolean(mine.remember[id])
      : mine.remember[id] ?? true;
  }
  return { draft, remove, write };
}
