import type { AiMessage } from '../../services/ai/protocols';
import type { LoadedPreset, PackageOverride } from '../package';
import latest from './manifest-091-3.json';
import { isCorridor } from './versions';
import { corridorEdits, corridorScript } from './config';

// The author's libraries choose a window of Unicode code points, once per request.
// Keep the previous release's unsliced libraries and its saved writing identity.
function libraryText(text: string, size: number, random: () => number) {
  const units = Array.from(text);
  if (units.length <= size) return text;
  const start = Math.floor(random() * (units.length - size + 1));
  return units.slice(start, start + size).join('');
}

export function corridorMessageSlots(preset: LoadedPreset, history: AiMessage[], overrides?: PackageOverride, random = Math.random): AiMessage[] {
  if (!isCorridor(preset.definition.id) || !preset.scripts.some(script => script.id === corridorScript && script.enabled)) return [];
  const prefs = corridorEdits(overrides ?? { version: preset.definition.version, entries: {}, scripts: {} });
  const modern = preset.definition.id === latest.id;
  const last = history.at(-1);
  const action = prefs.textLibraryUserInputEnabled ? prefs.userInputSlots[prefs.userInputSlot] : '';
  if (action.trim() && last?.role === 'user') {
    // In the game's prompt the current action takes the place of the Tavern input marker.
    const text = modern ? libraryText(action, 7514, random) : action;
    history[history.length - 1] = { ...last, content: [last.content, text].filter(Boolean).join('\n\n') };
  }
  const header = prefs.textLibraryPromptEnabled ? prefs.systemPromptSlots[prefs.systemPromptSlot] : '';
  return header.trim() ? [{ role: 'system', content: modern ? libraryText(header, 14460, random) : header }] : [];
}
