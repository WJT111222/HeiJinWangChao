import type { AiMessage } from '../../services/ai/protocols';
import type { LoadedPreset, PackageOverride } from '../package';
import manifest from './manifest.json';
import { corridorEdits, corridorScript } from './config';

export function corridorMessageSlots(preset: LoadedPreset, history: AiMessage[], overrides?: PackageOverride): AiMessage[] {
  if (preset.definition.id !== manifest.id || !preset.scripts.some(script => script.id === corridorScript && script.enabled)) return [];
  const prefs = corridorEdits(overrides ?? { version: manifest.version, entries: {}, scripts: {} });
  const latest = history.at(-1);
  const action = prefs.textLibraryUserInputEnabled ? prefs.userInputSlots[prefs.userInputSlot] : '';
  if (action.trim() && latest?.role === 'user') {
    history[history.length - 1] = { ...latest, content: [latest.content, action].filter(Boolean).join('\n\n') };
  }
  const header = prefs.textLibraryPromptEnabled ? prefs.systemPromptSlots[prefs.systemPromptSlot] : '';
  return header.trim() ? [{ role: 'system', content: header }] : [];
}
