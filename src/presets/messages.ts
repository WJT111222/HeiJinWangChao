import type { AiMessage } from '../services/ai/protocols';
import { historyForSending } from './history';
import { xiajinId } from './xiajinLiangyuan/config';
import { presetMacros } from './macros';
import type { LoadedPreset, PackageOverride, PromptEntry } from './package';
import { corridorMessageSlots, legacyCorridorSlots } from './corridor/request';

export const materialSlots = ['charDescription', 'charPersonality', 'dialogueExamples', 'enhanceDefinitions',
  'personaDescription', 'scenario', 'worldInfoBefore', 'worldInfoAfter'] as const;
export type MaterialSlot = typeof materialSlots[number];
// Optional Tavern markers. Hosts without an agent supply no text for these slots.
const agentSlots = ['agentSystemPrompt', 'agentTask', 'agentResults'] as const;

// Standard slots are identified by name even if a resource omits the marker flag.
export function entrySlot(id: string) {
  return id === 'chatHistory' ? id : materialSlots.find(key => key === id);
}

export function literaryEntry(entry: PromptEntry) {
  const id = entry.identifier;
  const prefix = entry.prefix ? { prefix: entry.prefix, prefixRole: entry.role } : {};
  const slot = entrySlot(id) ?? (entry.marker ? agentSlots.find(key => key === id) : undefined);
  if (slot === 'chatHistory') return { kind: 'history' as const, id, ...prefix };
  if (!slot && entry.marker) throw new Error('不支持的预设占位条目：' + id);
  const placement = entry.injection_position === 1
    ? { position: 1 as const, depth: entry.injection_depth, order: entry.injection_order }
    : { position: 0 as const };
  const delivery = { id, role: entry.role, ...placement };
  return slot ? { ...delivery, ...prefix, kind: 'material' as const, slot } : { ...delivery, kind: 'text' as const, text: entry.content };
}

export interface StoryMaterials {
  user: string;
  char: string;
  markers: Record<string, string>;
  history: AiMessage[];
  summaries?: ReadonlyMap<number, string>;
}

export function assemblePreset(preset: LoadedPreset, materials: StoryMaterials, random?: () => number, overrides?: PackageOverride) {
  const assembled = assemblePresetBody(preset, materials, random, overrides);
  corridorMessageSlots(preset, assembled.messages, overrides, random);
  return assembled;
}

// The main game also has host messages before and after this body. Finish
// the text libraries once on the whole request, including its first system row.
export function assemblePresetBody(preset: LoadedPreset, materials: StoryMaterials, random?: () => number, overrides?: PackageOverride) {
  const lastUserMessage = [...materials.history].reverse().find(message => message.role === 'user')?.content ?? '';
  const macros = presetMacros(materials.user, materials.char, random, lastUserMessage, preset.definition.id === xiajinId);
  const sequence: (AiMessage | 'history')[] = [];
  const absolute: { depth: number; order: number; role: AiMessage['role']; content: string }[] = [];
  let history = historyForSending(materials.history, preset, materials.summaries);
  const header = legacyCorridorSlots(preset, history, overrides);
  for (const entry of preset.entries) {
    if (!entry.enabled) continue;
    const input = literaryEntry(entry);
    if (input.kind !== 'text' && input.prefix) {
      const content = macros.expand(input.prefix);
      if (content.trim()) sequence.push({ role: entry.role, content });
    }
    if (input.kind === 'history') {
      sequence.push('history');
      continue;
    }
    const content = input.kind === 'material' ? materials.markers[input.slot] ?? '' : macros.expand(input.text);
    if (!content.trim()) continue;
    if (input.position === 1) absolute.push({ ...input, content });
    else sequence.push({ role: input.role, content });
  }
  // Removing chatHistory omits past turns, but the player's current action still belongs to this request.
  if (!sequence.includes('history')) {
    const action = history.at(-1);
    history = action?.role === 'user' ? [action] : [];
    sequence.push('history');
  }
  // 酒馆从历史末端按 depth 插入后反转；超出已有楼层的深度聚集在最早一端。
  const reversed = [...history].reverse();
  let inserted = 0;
  for (const depth of [...new Set(absolute.map((p) => p.depth))].sort((a, b) => a - b)) {
    const atDepth = absolute.filter((p) => p.depth === depth);
    const batch: AiMessage[] = [];
    for (const order of [...new Set(atDepth.map((p) => p.order))].sort((a, b) => b - a)) {
      for (const role of ['system', 'user', 'assistant'] as const) {
        const content = atDepth
          .filter((p) => p.order === order && p.role === role)
          .map((p) => p.content.trim())
          .join('\n');
        if (content) batch.push({ role, content });
      }
    }
    reversed.splice(depth + inserted, 0, ...batch);
    inserted += batch.length;
  }
  const injected = reversed.reverse().filter((m) => m.content.trim());
  return {
    messages: [...header, ...sequence.flatMap((m) => (m === 'history' ? injected : [m]))],
    history: history.filter(m => m.content.trim()),
    unknownMacros: [...macros.unknown],
  };
}
