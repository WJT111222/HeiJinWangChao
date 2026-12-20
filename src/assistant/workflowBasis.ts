import { fingerprint } from '../domain/commands';
import { hash53 } from '../domain/worldbook/triggerSupport';
import { readPresetSettings, storyMode } from '../presets/settings';
import { captureAssistantPreferences } from '../presets/tavern/hostState';
import { promptManifest } from '../prompts/manifest';
import { readPromptOrder } from '../prompts/order';
import { promptOverrides } from '../prompts/overrides';
import { readAiConfig } from '../services/ai/configuration';
import { selectedModelRoute } from '../services/ai/snapshot';
import { readDocument } from '../services/local/documents';
import { settingsKey, SettingsSchema, type Settings } from '../ui/settings/model';
import type { ActionContext } from './actions';

const phases = ['story', 'entities', 'variables', 'world'] as const;
const modules = promptManifest.modules.filter(item => phases.some(stage => item.applicableStages.includes(stage)));

function preferences(settings: Settings) {
  return {
    runtime: { ...settings.runtime, phoneChat: undefined }, prompts: settings.prompts, window: settings.memory.immediateWindowSize,
    diaryReferenceTurns: settings.diaryReferenceTurns, moments: settings.phone?.momentsEnabled !== false,
  };
}

function routes() {
  const config = readAiConfig(localStorage);
  return phases.map(stage => {
    const { channelId, modelId } = selectedModelRoute(config, stage);
    const route = config.routes[stage];
    const channel = config.channels.find(item => item.id === channelId);
    if (!channel) return [stage, channelId, modelId];
    const { protocol, baseUrl, generationRoute, vertex, parameters, compatibility } = channel;
    return [stage, 'mode' in route && route.mode, channelId, modelId || channel.defaultModel,
      protocol, baseUrl, generationRoute, vertex, parameters, compatibility];
  });
}

function preset() {
  const stored = readPresetSettings();
  const mode = storyMode(stored);
  // Capture editor changes from the same in-memory copy used by story generation.
  // A pending switch still has a stored mode even if the current page needs a reload.
  try {
    const live = captureAssistantPreferences();
    if (live && typeof live === 'object') return [mode, mode && stored.packages[mode], live.definition.id, live.definition.version, live.overrides];
  } catch { /* A stale host must not hide a change to the persisted selection. */ }
  return [mode, mode && stored.packages[mode]];
}

function stamp(read: () => unknown) {
  try { return hash53(fingerprint(read())).toString(36); }
  catch { return '-'; }
}

/** Local change detector only. Never open the credential vault or put settings in model context. */
export function workflowBasis(ctx: ActionContext, changing?: string): string {
  const settings = changing === 'settings_update';
  return [
    settings ? '' : stamp(() => preferences(ctx.settings())),
    // The storage event updating the page may not yet have run.
    settings ? '' : stamp(() => preferences(readDocument(localStorage, settingsKey, SettingsSchema) ?? ctx.settings())),
    changing === 'model_route_set' || changing === 'channel_parameters_set' ? '' : stamp(routes),
    changing === 'preset_edit' ? '' : stamp(preset),
    changing === 'prompt_edit' ? '' : stamp(() => {
      const overrides = promptOverrides();
      return modules.filter(item => Object.hasOwn(overrides, item.id)).map(({ id }) => [id, overrides[id]]);
    }),
    stamp(() => readPromptOrder(localStorage).overrides),
  ].join('.');
}
