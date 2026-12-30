import { describe, expect, it } from 'vitest';
import { assemblePreset } from '../presets/messages';
import { applyPresetOverrides, loadPreset, type PackageOverride } from '../presets/package';
import { applyScheme, parseScheme } from '../presets/peintureScheme';
import { checkSelection, controlsFor, emptyOverride, enabled, lockedByWritingStyle, toggleEntry } from '../presets/peintureSettings';
import manifest from '../presets/resources/peinture-1228-manifest.json';
import raw from '../presets/resources/peinture-1228.json?raw';

const preset = loadPreset(raw, manifest);
const defaults = emptyOverride(preset);
const menu = controlsFor(manifest.id);
const order = preset.entries.map(row => row.identifier);
const styles = [
  'light-novel', 'japanese-fantasy', 'chinese-campus', 'classical-vernacular', 'xianxia', 'xianzi',
  'urban', 'rural', 'western', 'old-europe', 'contemporary-west', 'wuxia', 'essay', 'adaptive',
  'sensual', 'ear-whisper', 'custom', 'stream-of-consciousness',
].map(name => 'wave-style-' + name);
const stream = 'wave-style-stream-of-consciousness';
const first = 'wave-person-first';
const blackbox = 'wave-mind-blackbox';
const only = 'wave-dialogue-only';
const activeStyles = (edit: PackageOverride) => styles.filter(id => enabled(preset, edit, id));
const select = (edits: PackageOverride, id: string, on = true) => toggleEntry(preset, edits, id, on);
const scheme = (...ids: string[]) => parseScheme({
  format: 'wave-console-scheme', version: 1, family: 'wave-1103-dame', name: '旧版多选',
  prompts: ids.map(id => ({ id, enabled: true, content: '测试 ' + id })),
});

describe('1228 控制台和词条列表使用同一套文风规则', () => {
  it('18 种文风按控制台单选组顺序排列，保留 112 个菜单入口与原出站顺序', () => {
    const ids = menu.sections.flatMap(s => s.ids);
    expect(ids).toHaveLength(112);
    expect(new Set(ids).size).toBe(112);
    expect(menu.groups.find(g => g.name === '文风')?.ids).toEqual(styles);
    expect(menu.sections.find(s => s.name === '原版其他条目')?.ids.some(id => styles.includes(id))).toBe(false);
    expect(order).toHaveLength(170);
    expect(preset.entries.filter(row => row.enabled)).toHaveLength(93);
    expect(order).toEqual(preset.data.prompt_order[0].order.map(row => row.identifier));
    expect(activeStyles(defaults)).toEqual(['wave-style-light-novel']);
  });

  it('启用意识流时同步视角、心声和全是对话，取消后解锁且可不指定文风', () => {
    const before = select(select(defaults, 'wave-mind-inline'), only);
    const edits = select(before, stream);
    expect(activeStyles(edits)).toEqual([stream]);
    const unlocked = select(edits, stream, false);
    expect(activeStyles(unlocked)).toEqual([]);
    const linked = menu.groups.filter(g => ['视角', '心声'].includes(g.name)).flatMap(g => g.ids);
    for (const id of [...linked, only]) {
      const required = id === first || id === blackbox;
      expect(enabled(preset, edits, id)).toBe(required);
      expect(lockedByWritingStyle(preset, edits, id)).toBe(true);
      expect(() => select(edits, id, !required)).toThrow('意识流');
      expect(lockedByWritingStyle(preset, unlocked, id)).toBe(false);
    }
    expect(enabled(preset, select(unlocked, only), only)).toBe(true);
    expect(lockedByWritingStyle(preset, edits, 'wave-dialogue-more')).toBe(false);
  });

  it.each(styles.filter(id => id !== stream))('改选 %s 后实际组装仅保留新文风，且不改变词条顺序', id => {
    const edit = select(select(defaults, stream), id);
    expect(activeStyles(edit)).toEqual([id]);
    expect(lockedByWritingStyle(preset, edit, first)).toBe(false);
    // Mark each style with synthetic text to inspect only which rows were sent.
    for (const style of styles) edit.entries[style] = { ...edit.entries[style], content: 'STYLE_TEST_' + style };
    const loaded = applyPresetOverrides(preset, edit);
    expect(loaded.entries.map(row => row.identifier)).toEqual(order);
    const { messages } = assemblePreset(loaded, { user: '甲', char: '乙', markers: {}, history: [] }, () => 0.5);
    expect(messages.map(row => row.content).filter(text => text.startsWith('STYLE_TEST_'))).toEqual(['STYLE_TEST_' + id]);
  });

  it.each([first, blackbox])('已删除 %s 时启用或载入意识流提示缺失，保留未保存编辑', id => {
    const edit = { ...defaults, entryOrder: order.filter(key => key !== id), entries: { main: { name: '本地修改' } } };
    const before = structuredClone(edit);
    expect(() => select(edit, stream)).toThrow(/意识流.*已删除/u);
    expect(() => applyScheme(preset, edit, scheme(stream))).toThrow(/意识流.*已删除/u);
    expect(edit).toEqual(before);
    const invalid = { ...select(defaults, stream), entryOrder: edit.entryOrder };
    expect(() => checkSelection(preset, invalid)).toThrow(/意识流.*已删除/u);
    expect(() => checkSelection(preset, select(invalid, 'wave-style-essay'))).not.toThrow();
  });

  it('旧方案按最后一个开启项决定文风，意识流联动优先，方案本身不变', () => {
    const legacy = scheme('wave-style-old-europe', stream, 'wave-person-third', 'wave-mind-inline', only);
    const before = structuredClone(legacy);
    const result = applyScheme(preset, defaults, legacy);
    expect(activeStyles(result.edits)).toEqual([stream]);
    expect(enabled(preset, result.edits, first)).toBe(true);
    expect(enabled(preset, result.edits, blackbox)).toBe(true);
    expect(enabled(preset, result.edits, only)).toBe(false);
    expect(legacy).toEqual(before);
    const reverse = applyScheme(preset, defaults, scheme(stream, 'wave-style-contemporary-west', 'wave-person-third'));
    expect(activeStyles(reverse.edits)).toEqual(['wave-style-contemporary-west']);
    expect(enabled(preset, reverse.edits, 'wave-person-third')).toBe(true);
  });
});
