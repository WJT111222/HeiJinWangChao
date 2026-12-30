import { describe, expect, it, onTestFinished, vi } from 'vitest';
import raw from '../presets/resources/peinture-1118.json?raw';
import manifest from '../presets/resources/peinture-manifest.json';
import anime from '../presets/resources/peinture-1124-manifest.json';
import { applyPresetOverrides, loadPreset, packageOverride } from '../presets/package';
import { assemblePreset } from '../presets/messages';
import { builtInPresets, canResumeWriting, captureStoryWriting, legacyWritingDigest, resolveStoryPreset } from '../presets/library';
import { applyScheme, parseScheme, snapshotScheme } from '../presets/peintureScheme';
import { talentPromptInput } from './fixtures/talentPrompt';
import {
  customSlot,
  checkSelection,
  controls,
  controlsFor,
  editFixedLength,
  editFixedLengthText,
  editOutput,
  emptyOverride,
  enabled,
  fixedLengthId,
  fixedLengthPreference,
  fixedLengthRange,
  outputPreferences,
  samplingFields,
  toggleEntry,
} from '../presets/peintureSettings';

const preset = loadPreset(raw, manifest);
const defaults = emptyOverride(preset);
const materials = { user: '林舟', char: '馆员', markers: {}, history: [{ role: 'user' as const, content: '核对编号' }] };

it.each([manifest, anime])('$id 的数字目标复用本版固定规划，动态及不指定沿用原有互斥组', async definition => {
  const base = await resolveStoryPreset({ definition });
  const plain = emptyOverride(base);
  const render = async (overrides = plain) => JSON.stringify(assemblePreset(await resolveStoryPreset({ definition, overrides }), materials, () => 0.5).messages);
  const shipped = await render();
  const custom = editFixedLength(base, plain, { mode: 'custom', min: '4000', max: '5000' });
  const wire = await render(packageOverride.parse(JSON.parse(JSON.stringify(custom))));
  const target = '本轮正文目标：4000至5000字。';
  expect(wire.split(target)).toHaveLength(2);
  expect(wire).toBe(shipped.replace('本轮正文目标：800至1000字。', target));
  expect(wire.includes('目标到3000字及以上时')).toBe(definition.id === anime.id);
  const group = controls.groups.find(group => group.name === '正文篇幅')!;
  for (const id of group.ids.filter(id => id !== fixedLengthId)) {
    const dynamic = toggleEntry(base, custom, id, true);
    expect(await render(dynamic)).toBe(await render(toggleEntry(base, plain, id, true)));
    expect(fixedLengthPreference(base, dynamic)).toMatchObject({ min: '4000', max: '5000' });
  }
  expect(await render(toggleEntry(base, custom, fixedLengthId, false)))
    .toBe(await render(toggleEntry(base, plain, fixedLengthId, false)));
  expect(await render(editFixedLength(base, custom, { ...fixedLengthPreference(base, custom), mode: 'default' }))).toBe(shipped);
});

it('留空使用建议值，倒序时整理目标范围，保留完整的整数字符串', () => {
  expect(fixedLengthRange({ mode: 'custom', min: '', max: '' })).toEqual(['1500', '3000']);
  expect(fixedLengthRange({ mode: 'custom', min: '0012000', max: '6250' })).toEqual(['6250', '12000']);
  expect(fixedLengthRange({ mode: 'custom', min: '123', max: '999999999999999999999999' }))
    .toEqual(['123', '999999999999999999999999']);
});

it('保留 1124 历史手动模板，方案在两个版本使用各自的固定规划', async () => {
  const modern = await resolveStoryPreset({ definition: anime });
  const manualText = '{{setvar::wave_fixed_target::本轮正文目标：2600字。}}\n手动原稿。';
  const legacy = { ...emptyOverride(modern), entries: { [fixedLengthId]: { content: manualText } } };
  const preference = fixedLengthPreference(modern, legacy);
  expect(preference).toMatchObject({ mode: 'manual', manual: manualText });
  const numeric = editFixedLength(modern, legacy, { ...preference, mode: 'custom', min: '5200', max: '6400' });
  const scheme = parseScheme(JSON.parse(JSON.stringify(snapshotScheme(modern, numeric, '数字篇幅'))));
  const older = applyScheme(preset, defaults, scheme).edits;
  expect(older.entries[fixedLengthId].content).toContain('5200至6400字');
  expect(older.entries[fixedLengthId].content).not.toContain('目标到3000字及以上时');
  const next = applyScheme(modern, legacy, parseScheme(snapshotScheme(preset, older, '交换数字篇幅'))).edits;
  expect(next.entries[fixedLengthId].content).toContain('目标到3000字及以上时');
  const mode = fixedLengthPreference(modern, next);
  expect(editFixedLength(modern, next, { ...mode, mode: 'manual' }).entries[fixedLengthId].content).toBe(manualText);
  const inactive = toggleEntry(modern, numeric, fixedLengthId, false);
  const roundTrip = applyScheme(modern, emptyOverride(modern), parseScheme(snapshotScheme(modern, inactive, '不指定'))).edits;
  expect(enabled(modern, roundTrip, fixedLengthId)).toBe(false);
  expect(fixedLengthPreference(modern, roundTrip)).toEqual(mode);
  const oldScheme = parseScheme({ ...scheme, peintureLength: undefined, prompts: [{ id: fixedLengthId, enabled: true, content: manualText }] });
  expect(applyScheme(modern, numeric, oldScheme).edits.entries[fixedLengthId].content).toBe(manualText);
  expect(editFixedLengthText(modern, numeric, manualText).peintureLength).toMatchObject({ mode: 'manual', min: '5200', max: '6400' });
});

it('沿用旧续写见证，改动有效字数才改变当前指纹', async () => {
  const definition = anime, base = await resolveStoryPreset({ definition });
  const prompts = talentPromptInput('story', 'regular').settings.prompts;
  const shipped = await captureStoryWriting({ definition }, prompts);
  if (shipped.source !== 'preset') throw new Error('expected preset witness');
  const legacy = { ...shipped, configurationVersion: undefined, configuration: await legacyWritingDigest({ definition }) };
  const overrides = editFixedLength(base, emptyOverride(base), { mode: 'default', min: '6400', max: '7200' });
  const untouched = { definition, overrides };
  expect(await captureStoryWriting(untouched, prompts)).toEqual(shipped);
  expect(await canResumeWriting(legacy, shipped, untouched)).toBe(true);
  const changed = { definition, overrides: editFixedLength(base, overrides, { ...fixedLengthPreference(base, overrides), mode: 'custom' }) };
  const current = await captureStoryWriting(changed, prompts);
  expect(await canResumeWriting(legacy, current, changed)).toBe(false);
  expect(await canResumeWriting(current, current, changed)).toBe(true);
});
it('面板仅列出已排序、可用的内容条目，互斥组成员均有入口', () => {
  const ids = controls.sections.flatMap((section) => section.ids);
  expect(new Set(ids).size).toBe(ids.length);
  for (const id of ids) {
    const row = preset.entries.find((r) => r.identifier === id);
    expect(row?.content.trim()).toBeTruthy();
    expect(row?.marker).toBe(false);
    expect(manifest.lockedOff).not.toContain(id);
  }
  for (const g of controls.groups) expect(ids).toEqual(expect.arrayContaining(g.ids));
  expect(() => toggleEntry(preset, defaults, 'wave-extra-summary', true)).toThrow();
});
describe.each(controls.groups)('$name', (group) => {
  it('适配默认、替换、保存重载、取消选择和清除覆盖均遵循原组规则', () => {
    expect(group.rule).toBe('atMostOne');
    checkSelection(preset, defaults);
    let edits = defaults;
    for (const id of group.ids) {
      edits = toggleEntry(preset, edits, id, true);
      checkSelection(preset, edits);
      const saved = loadPreset(raw, manifest, JSON.parse(JSON.stringify(edits)));
      expect(
        saved.entries
          .filter((row) => group.ids.includes(row.identifier) && row.enabled)
          .map((row) => row.identifier),
      ).toEqual([id]);
    }
    const last = group.ids.at(-1)!;
    expect(group.ids.some((id) => enabled(preset, toggleEntry(preset, edits, last, false), id))).toBe(false);
    expect(loadPreset(raw, manifest).entries).toEqual(preset.entries);
    const conflicting = structuredClone(edits);
    for (const id of group.ids) conflicting.entries[id] = { enabled: true };
    expect(() => checkSelection(preset, conflicting)).toThrow(group.name);
  });
});
it('采样上下界、零值及脚本偏好独立于内置资源', () => {
  for (const { key, min, max } of samplingFields) {
    for (const value of [min, 0, max])
      expect(loadPreset(raw, manifest, { ...defaults, sampling: { [key]: value } }).sampling[key]).toBe(
        value,
      );
    for (const value of [min - 1, max + 1])
      expect(packageOverride.safeParse({ ...defaults, sampling: { [key]: value } }).success).toBe(false);
  }
  expect(outputPreferences(editOutput(defaults, { mode: 'text', unescape: true }))).toEqual({
    mode: 'text',
    unescape: true,
  });
  expect(outputPreferences(defaults)).toEqual({ mode: 'auto', unescape: false });
});

it('自定义输入保留已适配模板，字面宏和双冒号按文字读取', () => {
  for (const id of controls.sections.find((s) => s.name === '自定义')!.ids) {
    const original = preset.entries.find((r) => r.identifier === id)!.content;
    const slot = customSlot(id, original, original)!;
    expect(slot.value).toBe('');
    const text = '合成文字 {{user}}::保留';
    expect(customSlot(id, original, slot.replace(text))?.value).toBe(text);
    expect(customSlot(id, original, '旧模板')).toBeUndefined();
  }
});

it('可编辑条目在适配版消息中有实际效果，资料及输出边界仍在', async () => {
  const random = vi.spyOn(Math, 'random').mockReturnValue(0.25);
  onTestFinished(() => { random.mockRestore(); });
  const { composePrompt } = await import('../prompts/composer');
  const { talentPromptInput } = await import('./fixtures/talentPrompt');
  const input = talentPromptInput('story', 'regular');
  const base = await composePrompt(input, {definition:manifest});
  const unchanged:string[]=[];
  for(const id of controls.sections.flatMap(section=>section.ids)) {
    const edits=toggleEntry(preset,defaults,id,!enabled(preset,defaults,id));
    const changed=await composePrompt(input,{definition:manifest,overrides:edits});
    if(JSON.stringify(changed.messages)===JSON.stringify(base.messages)) unchanged.push(id);
    expect(changed.messages.at(-1)).toEqual(base.messages.at(-1));
  }
  expect(unchanged).toEqual([]);
});

it('1228 控制台覆盖本版可用词条，切换新增文风和导入旧方案时保留独立开关', async () => {
  const current = await resolveStoryPreset({ definition: builtInPresets.find(item => item.id === 'peinture-1228')! });
  const previous = await resolveStoryPreset({ definition: builtInPresets.find(item => item.id === 'peinture-1203')! });
  const menu = controlsFor(current.definition.id);
  const ids = menu.sections.flatMap(section => section.ids);
  const editable = current.entries.filter(row => !row.marker && row.content && !current.definition.lockedOff.includes(row.identifier));
  expect(ids.sort()).toEqual(editable.map(row => row.identifier).sort());
  for (const group of menu.groups) expect(ids).toEqual(expect.arrayContaining(group.ids));

  const original = emptyOverride(current);
  checkSelection(current, original);
  const first = toggleEntry(current, original, 'wave-style-old-europe', true);
  const next = toggleEntry(current, first, 'wave-style-contemporary-west', true);
  expect(enabled(current, next, 'wave-style-old-europe')).toBe(false);
  expect(enabled(current, next, 'wave-style-contemporary-west')).toBe(true);
  expect(enabled(current, next, 'wave-style-light-novel')).toBe(false);

  const local = toggleEntry(current, next, 'wave-intimacy-real', true);
  const scheme = snapshotScheme(previous, emptyOverride(previous), '1203');
  const { edits, skipped } = applyScheme(current, local, scheme);
  expect(skipped).toBe(8);
  expect(edits.entries['wave-plan-context']).toBeUndefined();
  expect(enabled(current, edits, 'wave-style-adaptive')).toBe(true);
  expect(enabled(current, edits, 'wave-style-contemporary-west')).toBe(false);
  expect(enabled(current, edits, 'wave-intimacy-real')).toBe(true);
  expect(applyScheme(previous, emptyOverride(previous), snapshotScheme(current, local, '1228')).skipped).toBe(6);
});

it.each(['peinture-1118', 'peinture-1124', 'peinture-1203', 'peinture-1228'])('%s 方案回读保留词条增删、改名、角色、开关和顺序', async id => {
  const definition = builtInPresets.find(item => item.id === id)!;
  const base = await resolveStoryPreset({ definition });
  const order = base.entries.map(row => row.identifier).filter(key => key !== 'wave-pace-fast');
  order.splice(1, 0, 'custom-a', 'custom-b');
  const edited = { ...emptyOverride(base), entryOrder: order, entries: {
    'custom-a': { name: '开场', enabled: true, content: '来信 {{user}}', customRole: 'assistant' as const },
    'custom-b': { name: '', enabled: false, content: '', customRole: 'user' as const },
    'wave-usage': { name: '说明', enabled: true, content: '非菜单正文' },
    'wave-pace-slow': { name: '慢速' },
    chatHistory: { prefix: '回顾' },
  } };
  const scheme = parseScheme(JSON.parse(JSON.stringify(snapshotScheme(base, edited, '试读'))));
  const target = { ...emptyOverride(base), sampling: { temperature: 0.74 }, scriptVariables: { voice: { mode: 'old' } } };
  const restored = applyScheme(base, target, scheme).edits;
  expect(restored.entryOrder).toEqual(order);
  expect(restored).toMatchObject({ sampling: target.sampling, scriptVariables: target.scriptVariables });
  expect(applyPresetOverrides(base, restored).entries).toEqual(applyPresetOverrides(base, edited).entries);
});

it('导入旧方案或另一版浪潮方案时只覆盖仍在列表中的兼容菜单项', async () => {
  const modern = await resolveStoryPreset({ definition: anime });
  const source = toggleEntry(modern, emptyOverride(modern), 'wave-pace-fast', true);
  source.entries.foreign = { customRole: 'assistant', enabled: true, content: '新版独有' };
  source.entryOrder = ['foreign', ...modern.entries.map(row => row.identifier)];
  source.entries['wave-pace-slow'] = { enabled: false, content: '兼容文本' };
  const scheme = snapshotScheme(modern, source, '另一版');
  const target = { ...defaults,
    entryOrder: [...preset.entries.map(row => row.identifier).filter(id => id !== 'wave-pace-fast'), 'own'],
    entries: { own: { customRole: 'user' as const, enabled: true, content: '本版独有' }, 'wave-pace-slow': { name: '慢镜头' } },
  };
  for (const candidate of [scheme, parseScheme({ ...scheme, layout: undefined })]) {
    const { edits } = applyScheme(preset, target, candidate);
    expect(edits.entryOrder).toEqual(target.entryOrder);
    expect(edits.entries.own).toEqual(target.entries.own);
    expect(edits.entries.foreign).toBeUndefined();
    expect(edits.entries['wave-pace-fast']).toBeUndefined();
    expect(edits.entries['wave-pace-slow']).toMatchObject({ name: '慢镜头', content: '兼容文本' });
  }
});
