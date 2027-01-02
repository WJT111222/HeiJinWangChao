import { afterEach, expect, it, vi } from 'vitest';
import {
  canResumeWriting, captureStoryPreset, captureStoryWriting, presetConsole, resolveStoryPreset,
} from '../presets/library';
import {
  applyPresetOverrides, exportWithOverrides, loadPreset, resetEntryOverrides, type PackageOverride,
} from '../presets/package';
import { presetSettingsKey, readPresetSettings, savePresetSettings } from '../presets/settings';
import { readEditorOverride, storeEditorOverride } from '../presets/tavern/hostState';
import {
  normalizeXiajinOverride, toggleXiajinEntry, xiajinExcludedIds, xiajinGroups, xiajinId,
  xiajinLengthId, xiajinPerspectiveId, xiajinTemplates,
} from '../presets/xiajinLiangyuan/config';
import definition from '../presets/xiajinLiangyuan/manifest.json';
import { defaultSettings } from '../ui/settings/model';

const empty = (): PackageOverride => ({ version: definition.version, entries: {}, scripts: {} });
const { plain, prefill } = xiajinTemplates;
function storage() {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => { items.set(key, value); },
  };
}
afterEach(() => { vi.unstubAllGlobals(); });

it('夏瑾/梁元按正式顺序载入，写作选择与词条开关逐组互斥，不改资源及默认总风格', async () => {
  const pack = await resolveStoryPreset({ definition });
  expect(presetConsole(xiajinId)).toBe('xiajin');
  expect(pack.entries).toHaveLength(66);
  // The excluded pair removed one enabled and one disabled row from the original 68.
  const expected = pack.data.prompt_order.find(table => table.character_id === 100001)!.order;
  expect(expected.filter(entry => entry.enabled)).toHaveLength(31);
  expect(pack.entries.map(({ identifier, enabled }) => ({ identifier, enabled }))).toEqual(
    expected.map(({ identifier, enabled }) => ({ identifier, enabled })));
  const active = (edit: PackageOverride) =>
    applyPresetOverrides(pack, edit).entries.filter(row => row.enabled).map(row => row.identifier);
  const defaults = active(empty());
  expect(defaults).toEqual(expect.arrayContaining([...plain, xiajinLengthId, xiajinPerspectiveId]));
  expect(pack.entries[25].enabled).toBe(true);
  const edit = empty();
  for (const { choices } of xiajinGroups) {
    const ids = choices.map(([id]): string => id);
    expect(pack.entries.map(row => row.identifier)).toEqual(expect.arrayContaining(ids));
    let next = edit;
    for (const id of ids) {
      next = toggleXiajinEntry(next, id, true);
      const result = active(next);
      expect(result.filter(key => ids.includes(key))).toEqual([id]);
      expect(result).toContain(pack.entries[25].identifier);
      expect(active(toggleXiajinEntry(next, id, false)).filter(key => ids.includes(key))).toEqual([]);
    }
  }
  expect(edit).toEqual(empty());
  expect(active(empty())).toEqual(defaults);
});

it('预填充模板双向切换，冲突按当前顺序最后显式启用项生效，单独取消与删除不被补回', async () => {
  const pack = await resolveStoryPreset({ definition });
  const modes = [...plain, ...prefill];
  const active = (edit: PackageOverride) => applyPresetOverrides(pack, edit).entries
    .filter(row => row.enabled && modes.some(id => row.identifier === id)).map(row => row.identifier);
  let edit = toggleXiajinEntry(empty(), prefill[0], true);
  expect(active(edit)).toEqual(prefill);
  edit = toggleXiajinEntry(edit, plain[1], true);
  expect(active(edit)).toEqual(plain);
  edit = toggleXiajinEntry(edit, plain[1], false);
  expect(active(edit)).toEqual([plain[0]]);
  edit = { ...empty(), entries: { [plain[0]]: { enabled: true }, [prefill[0]]: { enabled: true, content: '定制版' } },
    entryOrder: [plain[0], prefill[0], plain[1]] };
  expect(active(edit)).toEqual([prefill[0]]);
  const fixed = normalizeXiajinOverride(edit);
  expect(normalizeXiajinOverride(fixed)).toEqual(fixed);
  expect(fixed.entries[prefill[0]].content).toBe('定制版');
  expect(fixed.entries[prefill[1]]).toBeUndefined();
  expect(toggleXiajinEntry(fixed, prefill[1], true)).toEqual(fixed);
  expect(edit.entries[plain[0]].enabled).toBe(true);
});

it('设置读写、回载、导出阻断排除 ID 和元数据重新排入，不影响玩家自建项', async () => {
  const pack = await resolveStoryPreset({ definition });
  const reserved = [...xiajinExcludedIds, 'SPresetSettings', 'f0cbc62f-a900-4b94-ac08-91557a7df4a4'];
  const order = [...reserved, 'custom-one', xiajinLengthId];
  const entries = Object.fromEntries(order.map(id => [id, {
    enabled: true, customRole: 'user' as const, content: '手工文本', name: '自建', prefix: '开头',
  }]));
  const edit = { ...empty(), entries, entryOrder: order, scripts: { extra: { enabled: true } },
    variables: { a: '非本预设' }, assistant: { function_calling: true } };
  const stale = { enabled: true, selected: xiajinId, packages: { [xiajinId]: edit } };
  const clean = { ...empty(), entries: { 'custom-one': entries['custom-one'], [xiajinLengthId]: entries[xiajinLengthId] },
    entryOrder: ['custom-one', xiajinLengthId] };
  const store = storage();
  store.setItem(presetSettingsKey, JSON.stringify(stale));
  expect(readPresetSettings(store).packages[xiajinId]).toEqual(clean);
  savePresetSettings(stale, store);
  expect(JSON.parse(store.getItem(presetSettingsKey)!).packages[xiajinId]).toEqual(clean);
  for (const id of reserved) expect(toggleXiajinEntry(empty(), id, true)).toEqual(empty());
  const output = exportWithOverrides(pack.raw, definition, edit);
  for (const id of xiajinExcludedIds) expect(output.includes(id)).toBe(false);
  const restored = loadPreset(output, definition);
  expect(restored.entries.map(item => item.identifier)).toEqual(clean.entryOrder);
  expect(restored.entries[0]).toMatchObject({ content: '手工文本', name: '自建', role: 'user', enabled: true });
  expect(stale.packages[xiajinId].entryOrder).toHaveLength(order.length);
});

it('切版恢复、跨页并发与候选快照保持独立，采样变化影响续写校验，恢复词条保留参数', async () => {
  vi.stubGlobal('localStorage', storage());
  const legacy = 'peinture-1203';
  const original = { version: 'legacy', entries: { old: { enabled: true } }, scripts: {} };
  const preferences = { enabled: true, selected: legacy, packages: { [legacy]: original } };
  savePresetSettings(preferences);
  expect(readPresetSettings()).toEqual(preferences);
  savePresetSettings({ ...preferences, selected: xiajinId });
  const initial = captureStoryPreset()!;
  const prompts = defaultSettings().prompts;
  const before = await captureStoryWriting(initial, prompts);
  const base = readEditorOverride(xiajinId);
  const edit = { ...empty(), sampling: { temperature: 0.6, top_p: 0.9, presence_penalty: 0.15, frequency_penalty: -0.2 } };
  expect(storeEditorOverride(xiajinId, base, edit)).toBe(false);
  expect(() => storeEditorOverride(xiajinId, base, empty())).toThrow('另一处更新');
  const current = captureStoryPreset()!;
  expect((await resolveStoryPreset(initial)).sampling.temperature).toBe(1);
  expect((await resolveStoryPreset(current)).sampling).toEqual(edit.sampling);
  const after = await captureStoryWriting(current, prompts);
  expect(await canResumeWriting(before, after, current)).toBe(false);
  expect(await canResumeWriting(before, await captureStoryWriting(initial, prompts), initial)).toBe(true);
  expect(resetEntryOverrides(toggleXiajinEntry(edit, prefill[0], true))).toEqual(edit);
  savePresetSettings({ ...readPresetSettings(), selected: legacy });
  expect(captureStoryPreset()?.overrides).toEqual(original);
  savePresetSettings({ ...readPresetSettings(), selected: xiajinId });
  expect(captureStoryPreset()?.overrides).toEqual(edit);
  storeEditorOverride(xiajinId, edit, empty());
  expect(await captureStoryWriting(captureStoryPreset(), prompts)).toEqual(before);
  expect(readPresetSettings().packages[legacy]).toEqual(original);
});
