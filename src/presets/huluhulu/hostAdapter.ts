import { readAiConfig } from '../../services/ai/configuration';
import { capturePresetRetryLease, isPresetRetryLeaseCurrent, runPresetAction, type PresetRetryLease } from '../tavern/hostState';
import { setPresetResponseTransform } from '../tavern/responsePostprocess';
import { huluSecondaryRequest } from './secondary';
import manifest from './manifest.json';

const profiles = () => {
  try { return readAiConfig(localStorage).channels.map(channel => ({ id: channel.id, name: channel.name })); }
  catch { return []; }
};
const connection = { async sendRequest(id: string, messages: unknown, maxTokens: unknown,
  _features: unknown, request?: { model?: unknown }) {
  const response = await huluSecondaryRequest({ channelId: id, model: request?.model }, messages, { maxTokens });
  if (!response.ok) throw new Error('副请求渠道返回错误');
  return response.json();
} };

export const huluHostAdapter = {
  id: manifest.id,
  context: () => ({ extensionSettings: { connectionManager: { profiles: profiles() } }, ConnectionManagerRequestService: connection }),
  install(realm: Window) {
    Object.assign(realm, {
      huluhuluFetch: huluSecondaryRequest,
      huluhuluCaptureRetryLease: capturePresetRetryLease,
      huluhuluRetryLeaseCurrent: isPresetRetryLeaseCurrent,
      huluhuluRetry: (lease: PresetRetryLease) => runPresetAction('/trigger', lease),
      ConnectionManagerRequestService: connection,
      triggerSlash: runPresetAction,
    });
  },
  ready(realm: Window) {
    const bridge = (realm as Window & { huluhuluPostprocess?: (text: string) => string }).huluhuluPostprocess;
    if (typeof bridge === 'function') setPresetResponseTransform(manifest.id, text => bridge(text));
  },
  dispose() { setPresetResponseTransform(manifest.id); },
};
