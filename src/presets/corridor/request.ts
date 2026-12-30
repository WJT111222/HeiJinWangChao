import type { StoryWriting } from '../../domain/storyWriting';
import type { AiMessage } from '../../services/ai/protocols';
import type { LoadedPreset, PackageOverride } from '../package';
import latest from './manifest-091-3.json';
import original from './manifest.json';
import { corridorEdits, corridorScript } from './config';

// The author's libraries choose a window of Unicode code points, once per request.
// Keep the previous release's unsliced libraries and its saved writing identity.
function libraryText(text: string, size: number, random: () => number) {
  const units = Array.from(text);
  if (units.length <= size) return text;
  const start = Math.floor(random() * (units.length - size + 1));
  return units.slice(start, start + size).join('');
}

function preferences(preset: LoadedPreset, overrides?: PackageOverride) {
  if (!preset.scripts.some(script => script.id === corridorScript && script.enabled)) return;
  return corridorEdits(overrides ?? { version: preset.definition.version, entries: {}, scripts: {} });
}

const userMarker = /\{\{\s*(?:LATEST_USER_INPUT|USER_INPUT_LIBRARY|占位2)\s*\}\}/g;
const escapedUserMarker = /\[\\_([^\]]+?)\\_\]/g;

// Subsequent stages receive the original action as JSON, not the library.
// Only literal markers from a 091 draft need the host's JSON brace escaping.
export function corridorActionMarkers(writing?: StoryWriting) {
  return writing?.source === 'preset' && writing.id === latest.id ? userMarker : undefined;
}

// The host assembles text-only AiMessages. Apply both passes to the outgoing
// copy after history regexes, macro expansion and absolute insertions.
export function corridorMessageSlots(preset: LoadedPreset, messages: AiMessage[], overrides?: PackageOverride, random = Math.random) {
  if (preset.definition.id !== latest.id) return;
  const prefs = preferences(preset, overrides);
  if (!prefs) return;
  const header = prefs.textLibraryPromptEnabled ? prefs.systemPromptSlots[prefs.systemPromptSlot] : '';
  if (header) {
    const first = messages.find(m => m.role === 'system') ?? messages.find(m => m.role === 'user');
    if (first) first.content = libraryText(header, 14460, random) + '\n\n' + first.content;
  }

  if (!prefs.textLibraryUserInputEnabled) return;
  const input = prefs.userInputSlots[prefs.userInputSlot];
  if (!input) return;
  let sample: string | undefined;
  const substitute = () => sample ??= libraryText(input, 7514, random);
  const bracket = (whole: string, name: string) =>
    ['LATEST_USER_INPUT', 'USER_INPUT_LIBRARY', '占位2'].includes(name.trim()) ? substitute() : whole;
  for (const message of messages) {
    message.content = message.content.replace(userMarker, substitute).replace(escapedUserMarker, bracket);
  }
}

export function legacyCorridorSlots(preset: LoadedPreset, messages: AiMessage[], overrides?: PackageOverride): AiMessage[] {
  if (preset.definition.id !== original.id) return [];
  const prefs = preferences(preset, overrides);
  if (!prefs) return [];
  // 086 keeps a separate header and appends its full input slot to the last history entry.
  const last = messages.at(-1);
  const action = prefs.textLibraryUserInputEnabled ? prefs.userInputSlots[prefs.userInputSlot] : '';
  if (action.trim() && last?.role === 'user') {
    messages[messages.length - 1] = { ...last, content: [last.content, action].filter(Boolean).join('\n\n') };
  }
  const header = prefs.textLibraryPromptEnabled ? prefs.systemPromptSlots[prefs.systemPromptSlot] : '';
  return header.trim() ? [{ role: 'system', content: header }] : [];
}
