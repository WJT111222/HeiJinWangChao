// Separate page and module graph per operation: no page chat, preset editor, retry
// lease, inventory, or credentials from the game are bound to this host.
import type { Protocol } from '../services/ai/configuration';
import type { AiMessage } from '../services/ai/protocols';
import type { AiResponse } from '../services/ai/client';
import type { LoadedPreset, PackageOverride } from './package';
import type { TavernHost } from './tavern/backend';
import { installTavernFetch, fetchGeneration } from './tavern/fetch';
import { tavernEvents, tavernTools, tavernGeneration, promptReady } from './tavern/events';
import { mountPresetScripts } from './tavern/scriptHost';
import { presetResponseText } from './tavern/responsePostprocess';
import { type TheaterChat, withTheaterChat } from './tavern/hostState';
import { savePresetSettings } from './settings';
import { isPeinture } from './peintureSettings';

function ephemeralStorage() {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    getItem(key: string) { return values.get(key) ?? null; },
    setItem(key: string, value: string) { values.set(key, String(value)); },
    removeItem(key: string) { values.delete(key); },
    clear() { values.clear(); },
    key(index: number) { return [...values.keys()][index] ?? null; },
  } satisfies Storage;
}

async function run(input: {
  preset: LoadedPreset; overrides?: PackageOverride; chat: TheaterChat; protocol: Protocol; messages: AiMessage[];
}, signal: AbortSignal, generate: (messages: AiMessage[], host: TavernHost, restore: (plain: string) => string) => Promise<AiResponse>) {
  const { preset, overrides, chat, protocol, messages } = structuredClone(input);
  const { id } = preset.definition;
  // Preset code can access storage directly in its own script frame or via
  // the parent host. Both must see the same request-local stores.
  const storage = {
    localStorage: { value: ephemeralStorage() }, sessionStorage: { value: ephemeralStorage() },
  };
  Object.defineProperties(window, storage);
  savePresetSettings({ enabled: true, selected: id, packages: overrides ? { [id]: overrides } : {} });
  // Wave wraps the top-level fetch as well as its parent. In this nested host
  // both references must designate this page, never the actual game window.
  if (isPeinture(id)) for (const script of preset.scripts) {
    if (typeof script.content === 'string')
      script.content = script.content.replace(/\b(window|runtime)\.top\b/g, '$1.parent');
  }
  installTavernFetch();
  await mountPresetScripts(preset, realm => Object.defineProperties(realm, storage));
  return withTheaterChat(chat, protocol, overrides, () =>
    tavernGeneration('normal', signal, false, 1, async () => {
      const prepared = await promptReady(messages, false);
      const restore = (text: string) => presetResponseText(id, text, false);
      const response = await generate(prepared, { tavernEvents, tavernTools, fetchGeneration }, restore);
      return { ...response, text: restore(response.text) };
    }));
}
export type TheaterWindow = Window & { runTheaterScripts: typeof run };
Object.assign(window, { runTheaterScripts: run });
