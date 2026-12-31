import type { FunctionTool, GenerationData } from '../tavern/events';
import { currentTavernRequest } from '../tavern/hostState';
import { corridorOpenEvent, corridorPreferences, corridorScript, corridorTool } from './config';
import original from './manifest.json';
import latest from './manifest-091-3.json';
import deliveryTool from './delivery-tool.json';

type Realm = Window & { eventOn(name: string, cb: (data: GenerationData) => void): void };

// The game already sends history with the prompt. Keep its single-call
// description, but use the parameter schema of the selected release.
function outputTool(modern: boolean): FunctionTool {
  const fn = structuredClone(deliveryTool.function);
  if (modern) Reflect.deleteProperty(fn.parameters, 'additionalProperties');
  return { type: 'function', function: fn };
}

export const corridorHostAdapters = [original, latest].map(({ id, version }) => ({
  id,
  context: () => ({}),
  install(realm: Window) {
    Object.assign(realm, { openCreationCorridor: () => window.dispatchEvent(new CustomEvent(corridorOpenEvent, { detail: id })) });
  },
  ready(realm: Window) {
    (realm as Realm).eventOn('chat_completion_settings_ready', data => {
      const request = currentTavernRequest();
      if (!request?.settings.function_calling || request.presetId !== id) return;
      const prefs = corridorPreferences(request.variables?.[corridorScript], version);
      if (!prefs.toolTransport) return;
      const modern = id === latest.id;
      if (modern && (data.tools?.length || (data.tool_choice && data.tool_choice !== 'auto'))) return;
      data.tools = [outputTool(modern)];
      data.tool_choice = request.protocol === 'anthropic' ? 'auto'
        : prefs.toolChoiceStrategy === 'named' ? { type: 'function', function: { name: corridorTool } } : prefs.toolChoiceStrategy;
    });
  },
  dispose() {},
}));
