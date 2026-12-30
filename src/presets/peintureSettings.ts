import controls from './resources/peinture-controls.json';
import type { LoadedPreset, PackageOverride } from './package';
import { packageOverride } from './package';
import { wave1203Editor, wave1228Editor } from './wave1203/editor';

export { controls };
export const outputKey = 'wave-out-channel-v1';
export const samplingFields = [
  { key: 'temperature', label: '温度', min: 0, max: 2 },
  { key: 'top_p', label: 'Top P', min: 0, max: 1 },
  { key: 'frequency_penalty', label: '频率惩罚', min: -2, max: 2 },
  { key: 'presence_penalty', label: '存在惩罚', min: -2, max: 2 },
] as const;
const animeControls = {
  ...controls,
  sections: controls.sections.map(section => {
    if (section.name === '人物与关系') return { ...section, ids: [...section.ids, 'wave-core-anti-ceo'] };
    if (section.name === '篇幅与文风') return { ...section, ids: [...section.ids, 'wave-style-xianzi', 'wave-style-stream-of-consciousness'] };
    return section;
  }),
  groups: controls.groups.map(group => group.name === '文风'
    ? { ...group, ids: [...group.ids, 'wave-style-xianzi', 'wave-style-stream-of-consciousness'] } : group),
};
interface EditorProfile {
  controls: typeof controls;
  themed: boolean;
  fixedLength: boolean;
  customSlots: boolean;
  extra?: {
    title: string;
    label: string;
    modes: { id: string; label: string }[];
    read(edits: PackageOverride): string;
    edit(edits: PackageOverride, mode: string): PackageOverride;
  };
}
const editors = new Map<string, EditorProfile>([
  ['peinture-1118', { controls, themed: false, fixedLength: true, customSlots: true }],
  ['peinture-1124', { controls: animeControls, themed: true, fixedLength: true, customSlots: true }],
  [wave1203Editor.id, wave1203Editor],
  [wave1228Editor.id, wave1228Editor],
]);
export const isPeinture = (id: string) => editors.has(id);
export const editorProfile = (id: string) => editors.get(id) ?? editors.get('peinture-1118')!;
export const controlsFor = (id: string) => editorProfile(id).controls;
export function emptyOverride(preset: LoadedPreset): PackageOverride {
  return { version: preset.definition.version, entries: {}, scripts: {} };
}
export function enabled(preset: LoadedPreset, edits: PackageOverride, id: string) {
  if (edits.entryOrder && !edits.entryOrder.includes(id)) return false;
  return edits.entries[id]?.enabled ?? preset.entries.find((row) => row.identifier === id)?.enabled ?? false;
}
const streamStyle = 'wave-style-stream-of-consciousness';
const streamRequired = ['wave-person-first', 'wave-mind-blackbox'];
const dialogueOnly = 'wave-dialogue-only';
const streamLocked = new Set([dialogueOnly, ...animeControls.groups
  .filter(group => group.ids.some(id => streamRequired.includes(id))).flatMap(group => group.ids)]);

function streamActive(preset: LoadedPreset, edits: PackageOverride) {
  return (preset.definition.id === 'peinture-1124' || preset.definition.id === wave1228Editor.id)
    && enabled(preset, edits, streamStyle);
}

export function lockedByWritingStyle(preset: LoadedPreset, edits: PackageOverride, id: string) {
  return streamLocked.has(id) && streamActive(preset, edits);
}

/** The order is authoritative. Never reinsert a deleted entry to satisfy a linked choice. */
export function missingStreamEntries(preset: LoadedPreset, edits: PackageOverride, order = edits.entryOrder) {
  if (preset.definition.id !== wave1228Editor.id || !streamActive(preset, edits)) return;
  const missing = streamRequired.filter(id => order && !order.includes(id));
  if (missing.length) {
    const names = missing.map(id => id === 'wave-person-first' ? '第一人称' : '黑箱心声');
    return '意识流需要的' + names.join('、') + '词条已删除。已保留当前编辑，请改选文风或取消指定。';
  }
}

/** Resolve an entire menu edit before applying the final style's linked choices. */
export function applyMenuChoices(preset: LoadedPreset, edits: PackageOverride, choices: ReadonlyMap<string, boolean>) {
  return applySchemeChoices(preset, edits, choices).edits;
}

export function applySchemeChoices(
  preset: LoadedPreset, edits: PackageOverride, choices: ReadonlyMap<string, boolean>, from1228 = false,
) {
  const controls = controlsFor(preset.definition.id);
  const resolveConflicts = preset.definition.id === wave1228Editor.id || from1228;
  const next = structuredClone(edits);
  const conflicts: typeof controls.groups = [];
  const notices: string[] = [];
  function set(id: string, on: boolean) {
    if (enabled(preset, next, id) !== on) next.entries[id] = { ...next.entries[id], enabled: on };
  }
  for (const [id, on] of choices) {
    if (!controls.sections.some(s => s.ids.includes(id))) throw new Error('此条目由王朝管理。');
    set(id, on);
  }
  // The 1228 console replays the scheme in saved order, not menu or outbound order.
  const requested = [...choices.keys()].filter(id => choices.get(id));
  for (const group of controls.groups) {
    const chosen = requested.filter(id => group.ids.includes(id));
    if (chosen.length > 1) {
      if (!resolveConflicts) throw new Error('「' + group.name + '」存在互斥选项，最多启用一项。');
      conflicts.push(group);
    }
    if (chosen.length) for (const id of group.ids) set(id, id === chosen.at(-1));
  }
  if (streamActive(preset, next)) {
    const missing = missingStreamEntries(preset, next);
    if (missing) throw new Error(missing);
    let linked = false;
    for (const id of streamLocked) {
      const required = streamRequired.includes(id);
      if (!resolveConflicts && choices.has(id) && choices.get(id) !== required)
        throw new Error('意识流须使用第一人称和黑箱心声，并关闭纯对白。');
      if (enabled(preset, next, id) !== required) linked = true;
      set(id, required);
    }
    if (resolveConflicts && linked) notices.push('意识流联动优先，已选第一人称、黑箱心声，关闭「全是对话」。');
  }
  for (const group of conflicts) {
    const id = group.ids.find(key => enabled(preset, next, key));
    const name = id ? next.entries[id]?.name || preset.entries.find(row => row.identifier === id)?.name || id : '不指定';
    const rule = streamActive(preset, next) ? '按方案顺序取最后一项，意识流联动优先' : '按方案顺序取最后一项';
    notices.push('「' + group.name + '」多项同时开启。' + rule + '，生效项为「' + name + '」。');
  }
  return { edits: next, notices };
}
export function toggleEntry(preset: LoadedPreset, edits: PackageOverride, id: string, on: boolean) {
  if (lockedByWritingStyle(preset, edits, id)) throw new Error('请先切换意识流文风，再调整视角、心声或纯对白。');
  return applyMenuChoices(preset, edits, new Map([[id, on]]));
}

export const fixedLengthId = 'wave-length-800-1000';
const suggestedLength = { min: '1500', max: '3000' };
type FixedLength = NonNullable<PackageOverride['peintureLength']>;

function officialFixedLength(preset: LoadedPreset) {
  return preset.entries.find(row => row.identifier === fixedLengthId)!.content;
}

export function fixedLengthPreference(preset: LoadedPreset, edits: PackageOverride): FixedLength {
  if (edits.peintureLength) return edits.peintureLength;
  const content = edits.entries[fixedLengthId]?.content;
  return content !== undefined && content !== officialFixedLength(preset)
    ? { mode: 'manual', ...suggestedLength, manual: content }
    : { mode: 'default', ...suggestedLength };
}

export function fixedLengthRange(preference: FixedLength) {
  function digits(value: string, fallback: string) {
    const text = value.trim();
    return /^[0-9]+$/u.test(text) ? text.replace(/^0+(?=\d)/u, '') : fallback;
  }
  const min = digits(preference.min, suggestedLength.min), max = digits(preference.max, suggestedLength.max);
  return min.length > max.length || (min.length === max.length && min > max) ? [max, min] as const : [min, max] as const;
}

/** Store the actual macro template in the existing fixed entry. Other modes retain it while disabled. */
export function editFixedLength(preset: LoadedPreset, edits: PackageOverride, preference: FixedLength): PackageOverride {
  const entry = { ...edits.entries[fixedLengthId] };
  if (preference.mode === 'custom') {
    const [min, max] = fixedLengthRange(preference);
    entry.content = officialFixedLength(preset).replace(
      '{{setvar::wave_fixed_target::本轮正文目标：800至1000字。}}',
      '{{setvar::wave_fixed_target::本轮正文目标：' + min + '至' + max + '字。}}',
    );
  } else if (preference.mode === 'manual' && preference.manual !== undefined) {
    entry.content = preference.manual;
  } else delete entry.content;
  const entries = { ...edits.entries };
  if (!Object.keys(entry).length) delete entries[fixedLengthId];
  else entries[fixedLengthId] = entry;
  return { ...edits, entries, peintureLength: preference };
}

/** A raw edit keeps its exact text and retains the previously entered numeric values. */
export function editFixedLengthText(preset: LoadedPreset, edits: PackageOverride, content: string) {
  const previous = fixedLengthPreference(preset, edits);
  return editFixedLength(preset, edits, content === officialFixedLength(preset)
    ? { ...previous, mode: 'default' }
    : { ...previous, mode: 'manual', manual: content });
}

export function checkSelection(preset: LoadedPreset, edits: PackageOverride) {
  if (edits.version !== preset.definition.version) throw new Error('预设覆盖版本不匹配，请先恢复默认。');
  packageOverride.parse(edits);
  const missing = missingStreamEntries(preset, edits);
  if (missing) throw new Error(missing);
  if (lockedByWritingStyle(preset, edits, dialogueOnly) &&
    (enabled(preset, edits, dialogueOnly) || streamRequired.some(id => (!edits.entryOrder || edits.entryOrder.includes(id)) && !enabled(preset, edits, id)))) {
    throw new Error('意识流须使用第一人称和黑箱心声，并关闭纯对白。');
  }
  for (const group of controlsFor(preset.definition.id).groups) {
    if (group.ids.filter((id) => enabled(preset, edits, id)).length > 1)
      throw new Error('请重新选择「' + group.name + '」，同组最多启用一项。');
  }
}
export function outputPreferences(edits: PackageOverride) {
  return effectiveOutput(edits.scriptVariables?.[controls.mainScript]?.[outputKey]);
}

// Matches the built-in script's waveOutPrepare. The companion console only edits preferences.
export function peintureWritingVariables(id: string, variables: Record<string, unknown>) {
  return id === controls.mainScript ? effectiveOutput(variables[outputKey]) : null;
}
function effectiveOutput(raw: unknown) {
  const value = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  return { mode: typeof value.mode === 'string' && ['auto','native','text','off'].includes(value.mode) ? value.mode : 'auto', unescape: value.unescape === true };
}
export function editOutput(edits: PackageOverride, prefs: ReturnType<typeof outputPreferences>) {
  const next = structuredClone(edits);
  ((next.scriptVariables ??= {})[controls.mainScript] ??= {})[outputKey] = prefs;
  return next;
}

// Edit only the player's insertion point. Keep the authored macros, checks and boundaries around it.
const slotStarts: Record<string, string> = {
  'wave-style-custom': '{{setvar::wave_cfg_style::',
  'wave-prose-private-ban': '补充避词与禁用句式：\n',
  'wave-custom-seam': '【要求】\n',
  'wave-custom-intimacy': '【要求】\n',
};
export function customSlot(id: string, original: string, current: string) {
  const marker = slotStarts[id];
  const at = marker ? original.lastIndexOf(marker) : -1;
  if (at < 0) return;
  const prefix = original.slice(0, at + marker.length),
    suffix = original.slice(prefix.length);
  if (
    !current.startsWith(prefix) ||
    !current.endsWith(suffix) ||
    current.length < prefix.length + suffix.length
  )
    return;
  const value = current.slice(prefix.length, current.length - suffix.length).replace(/\\([{}:\\])/gu, '$1');
  return { value, replace: (text: string) => prefix + text.replace(/[{}:\\]/gu, '\\$&') + suffix };
}
