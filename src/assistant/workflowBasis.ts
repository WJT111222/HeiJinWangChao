import { fingerprint } from '../domain/commands';
import { hash53 } from '../domain/worldbook/triggerSupport';
import { literaryPreset } from '../presets/library';
import { readPresetSettings, storyMode } from '../presets/settings';
import { captureAssistantPreferences, hostNeedsRefresh } from '../presets/tavern/hostState';
import { nativeLiteraryModule } from '../prompts/literaryStory';
import { editablePrompt, promptManifest } from '../prompts/manifest';
import { readPromptOrder } from '../prompts/order';
import { parsePromptScheme, promptOverride, promptOverrides, promptOverridesKey } from '../prompts/overrides';
import { type ModelRoute, readAiConfig } from '../services/ai/configuration';
import { resolveModelRoute, selectedModelRoute } from '../services/ai/snapshot';
import { readDocument } from '../services/local/documents';
import { defaultSettings, settingsKey, SettingsSchema, type Settings } from '../ui/settings/model';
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

type Patch = Record<string, unknown>;

function matchesPatch(source: unknown, patch: unknown): boolean {
  if (!patch || typeof patch !== 'object') return source === patch;
  return !!source && typeof source === 'object' && Object.entries(patch).every(([key, value]) =>
    matchesPatch(Reflect.get(source, key), value));
}

function routeMatches(args: Patch) {
  const config = readAiConfig(localStorage);
  if (typeof args.stage !== 'string' || !Object.hasOwn(config.routes, args.stage)) return false;
  const stage = args.stage as ModelRoute;
  const route = config.routes[stage];
  // A saved independent choice in a following route is dormant. Resolve the
  // actual assignment without opening the vault or issuing a model request.
  const { channel, model } = resolveModelRoute(config, stage);
  const following = 'mode' in route && route.mode !== 'independent';
  if (following !== (args.follow === true)) return false;
  if (args.channelId !== undefined && channel.id !== args.channelId) return false;
  if (args.modelId === '') return !selectedModelRoute(config, stage).modelId && model === channel.defaultModel;
  return args.modelId === undefined || model === args.modelId;
}

function parametersMatch(args: Patch) {
  const config = readAiConfig(localStorage);
  const channel = config.channels.find(item => item.id === args.channelId);
  if (!channel || !phases.some(stage => selectedModelRoute(config, stage).channelId === channel.id)) return false;
  const fields = (['temperature', 'maxOutputTokens'] as const).filter(field => args[field] !== undefined);
  return fields.length > 0 && fields.every(field => args[field] === null
    ? channel.parameters[field] === undefined
    : channel.compatibility[field] && channel.parameters[field] === args[field]);
}

function presetMatches(args: Patch) {
  if (typeof args.id !== 'string') return false;
  const id = args.id.replace(/^preset:/, '');
  const saved = readPresetSettings();
  const mode = storyMode(saved);
  if (hostNeedsRefresh(mode)) return false;
  const live = captureAssistantPreferences();
  if (id === 'native') return mode === null && live === null;
  if (id !== mode || !live || typeof live !== 'object' || live.definition.id !== id) return false;
  const pack = saved.packages[id];
  const entry = args.entry;
  if (typeof entry === 'string') {
    const row = pack?.entries[entry];
    if (fingerprint(row) !== fingerprint(live.overrides?.entries[entry])) return false;
    if (args.reset && row && Object.keys(row).some(key => key !== 'useListPosition')) return false;
    if (args.enabled !== undefined && row?.enabled !== undefined && row.enabled !== args.enabled) return false;
    if (args.name !== undefined && args.name !== row?.name) return false;
    if (args.content !== undefined && args.content !== row?.content && args.content !== row?.prefix) return false;
    if (args.position !== undefined && pack?.entryOrder && pack.entryOrder.indexOf(entry) + 1 !== args.position) return false;
  }
  // The writer verifies stock defaults against the loaded package and removes
  // redundant overrides. Check that a live console change has not superseded it.
  return Object.entries(args.sampling ?? {}).every(([key, value]) => {
    const stored = Reflect.get(pack?.sampling ?? {}, key);
    return stored === Reflect.get(live.overrides?.sampling ?? {}, key) && (stored === undefined || stored === value);
  });
}

/** Recheck successful prerequisite receipts immediately before a delegated recovery. */
export function effectiveConfiguration(ctx: ActionContext, name: string, args: Patch): boolean {
  try {
    switch (name) {
      case 'settings_update': {
        const saved = readDocument(localStorage, settingsKey, SettingsSchema) ?? defaultSettings();
        if (!Object.keys(args).length || !matchesPatch(saved, args) || !matchesPatch(ctx.settings(), args)) return false;
        if (args.prompts && typeof args.prompts === 'object') {
          const live = captureAssistantPreferences();
          if (live && 'playerInstructions' in args.prompts) return false;
          if (live && typeof live === 'object' && Object.keys(args.prompts).some(key =>
            ['style', 'perspective', 'minNarrativeChars', 'maxNarrativeChars', 'naturalProse'].includes(key))) return false;
        }
        return true;
      }
      case 'model_route_set': return routeMatches(args);
      case 'channel_parameters_set': return parametersMatch(args);
      case 'preset_edit': return presetMatches(args);
      case 'prompt_edit': {
        if (typeof args.id !== 'string') return false;
        const id = args.id.replace(/^prompt:/, '');
        if (!promptManifest.modules.some(item => item.id === id && editablePrompt(item))) return false;
        if (nativeLiteraryModule(id) && literaryPreset(captureAssistantPreferences())) return false;
        const overrides = parsePromptScheme(JSON.parse(localStorage.getItem(promptOverridesKey) ?? 'null'));
        const actual = promptOverride(id, overrides);
        if (!args.reset) return typeof args.text === 'string' && actual === args.text;
        return actual === undefined && (id !== 'theater.novel' || ctx.settings().theaterPrompt === undefined
          && readDocument(localStorage, settingsKey, SettingsSchema)?.theaterPrompt === undefined);
      }
      default: return false;
    }
  } catch { return false; }
}
