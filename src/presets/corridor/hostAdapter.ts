import type { FunctionTool, GenerationData } from '../tavern/events';
import { currentTavernRequest } from '../tavern/hostState';
import { corridorOpenEvent, corridorPreferences, corridorScript, corridorTool } from './config';
import manifest from './manifest.json';
import deliveryTool from './delivery-tool.json';

type Realm = Window & { eventOn(name: string, cb: (data: GenerationData) => void): void };
const output: FunctionTool = { type: 'function', function: deliveryTool.function };

export const corridorHostAdapter = {
  id: manifest.id,
  context: () => ({}),
  install(realm: Window) {
    Object.assign(realm, { openCreationCorridor: () => window.dispatchEvent(new Event(corridorOpenEvent)) });
  },
  ready(realm: Window) {
    (realm as Realm).eventOn('chat_completion_settings_ready', data => {
      const request = currentTavernRequest();
      if (!request?.settings.function_calling) return;
      const prefs = corridorPreferences(request.variables?.[corridorScript]);
      if (!prefs.toolTransport) return;
      // Formal history is already supplied in messages. Only the output tool is needed.
      data.tools = [output];
      data.tool_choice = request.protocol === 'anthropic' ? 'auto'
        : prefs.toolChoiceStrategy === 'named' ? { type: 'function', function: { name: corridorTool } } : prefs.toolChoiceStrategy;
    });
  },
  dispose() {},
};
