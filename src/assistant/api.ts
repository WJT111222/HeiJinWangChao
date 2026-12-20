import { z } from 'zod';
import { ChannelSchema, readAiConfig, type Channel } from '../services/ai/configuration';
import { CredentialVault, credentialId } from '../services/ai/credentials';
import { credentialScope } from '../services/ai/compatibleEndpoints';
import { AiError } from '../services/ai/errors';
import { channelSnapshot, resolveModelRoute } from '../services/ai/snapshot';
import { AiConfigConflict, withAiSaveLock } from '../services/ai/settingsWriteLock';
import { readDocument } from '../services/local/documents';

export const assistantApiKey = 'heijin.ai.assistant-api.v1';
const schema = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('game'), channel: ChannelSchema.optional() }),
  z.strictObject({ mode: z.literal('dedicated'), channel: ChannelSchema }),
]);
export type AssistantApi = z.infer<typeof schema>;
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function readAssistantApi(local: Pick<Store, 'getItem'>): AssistantApi {
  try {
    return readDocument(local, assistantApiKey, schema) ?? { mode: 'game' };
  } catch {
    // Never forward a conversation to another provider when the selected profile is unreadable.
    throw new AiError('configuration');
  }
}

export function assistantRoute(local: Pick<Store, 'getItem'>) {
  const api = readAssistantApi(local);
  if (api.mode === 'game') return { ...resolveModelRoute(readAiConfig(local), 'assistant'), mode: api.mode };
  if (!api.channel.defaultModel) throw new AiError('configuration');
  return { channel: api.channel, model: api.channel.defaultModel, mode: api.mode };
}

export function assistantSnapshot(session: Store, local: Store) {
  const { mode, channel, model } = assistantRoute(local);
  const vault = new CredentialVault(session, local, mode === 'dedicated' ? 'assistant' : undefined);
  return channelSnapshot(channel, vault, model, 'assistant');
}

export function openAssistantApi() {
  const raw = localStorage.getItem(assistantApiKey);
  const profile = readAssistantApi(localStorage);
  const vault = new CredentialVault(sessionStorage, localStorage, 'assistant');
  const credentials = vault.snapshot(profile.channel ? [credentialId(profile.channel)] : []);
  return { raw, profile, vault, credentials };
}

type Choice = { mode: 'game'; clear?: boolean } | { mode: 'dedicated'; channel: Channel; key: string; remember: boolean };

export function saveAssistantApi(start: ReturnType<typeof openAssistantApi>, choice: Choice) {
  return withAiSaveLock((publish, registerUndo) => {
    const { raw, profile, vault, credentials } = start;
    const old = profile.channel;
    const original = old && credentialId(old);
    if (localStorage.getItem(assistantApiKey) !== raw ||
      (original && JSON.stringify(vault.snapshot([original])) !== JSON.stringify(credentials)))
      throw new AiConfigConflict('浮生 API 设置');
    const channel = choice.mode === 'game' ? choice.clear ? undefined : old : { ...choice.channel };
    if (choice.mode === 'dedicated' && channel) {
      if (!channel.defaultModel) throw new AiError('configuration');
      // A different tab may still have the old origin's session-only credential.
      if (old && (credentialScope(channel.baseUrl) !== credentialScope(old.baseUrl)
        || channel.protocol !== old.protocol || credentialId(channel) !== original))
        channel.id = crypto.randomUUID();
    }
    const value = schema.parse({ mode: choice.mode, channel });
    const next = value.channel && credentialId(value.channel);
    const before = vault.snapshot([original, next].filter((id): id is string => !!id));
    registerUndo(() => {
      const restored = vault.restore(before).restored;
      if (raw === null) localStorage.removeItem(assistantApiKey);
      else localStorage.setItem(assistantApiKey, raw);
      if (!restored || localStorage.getItem(assistantApiKey) !== raw) return '请检查浮生专属渠道及凭据的保存状态。';
    });
    if (original && original !== next) vault.delete(original);
    if (choice.mode === 'dedicated' && next) {
      const oauth = choice.channel.protocol === 'vertex' && choice.channel.vertex?.auth !== 'apiKey';
      vault.set(next, choice.key, !oauth && choice.remember);
    }
    localStorage.setItem(assistantApiKey, JSON.stringify(value));
    publish();
  });
}
