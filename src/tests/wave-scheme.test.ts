import { expect, it } from 'vitest';
import { builtInPresets, resolveStoryPreset } from '../presets/library';
import { applyPresetOverrides, type LoadedPreset, type PackageOverride } from '../presets/package';
import { applyScheme, parseScheme, snapshotScheme } from '../presets/peintureScheme';
import { editFixedLength, emptyOverride, enabled, fixedLengthId } from '../presets/peintureSettings';

const load = (version: string) => resolveStoryPreset({
  definition: builtInPresets.find(item => item.id === 'peinture-' + version)!,
});
// Compute the intersection independently of the scheme and menu adapters.
function defaults(base: LoadedPreset) {
  return new Map(base.entries.filter(row => !row.marker && row.content && !base.definition.lockedOff.includes(row.identifier))
    .map(row => [row.identifier, row.content]));
}
function changed(base: LoadedPreset, before: PackageOverride, after: PackageOverride) {
  const contents = new Map(applyPresetOverrides(base, before).entries.map(row => [row.identifier, row.content]));
  const actual = applyPresetOverrides(base, after).entries;
  expect(actual.map(row => row.identifier)).toEqual([...contents.keys()]);
  return actual.filter(row => contents.get(row.identifier) !== row.content).map(row => row.identifier);
}

for (const [from, to] of [['1203', '1228'], ['1228', '1203']]) {
  it(from + ' → ' + to + ' 默认只载入共有开关，逐项核对启用和关闭的正文', async () => {
    const source = await load(from), target = await load(to);
    const a = defaults(source), b = defaults(target);
    const shared = [...b.keys()].filter(id => a.has(id));
    const different = shared.filter(id => a.get(id) !== b.get(id));
    expect([shared.length, different.length]).toEqual([106, 99]);
    const scheme = snapshotScheme(source, emptyOverride(source), from);
    const original = emptyOverride(target);
    const result = applyScheme(target, original, scheme);
    expect(result.applied).toBe(shared.length);
    expect(changed(target, original, result.edits)).toHaveLength(0);
    expect(Object.values(result.edits.entries).some(row => row.content !== undefined)).toBe(false);
    const explicit = applyScheme(target, original, scheme, { includeContent: true }).edits;
    expect(changed(target, original, explicit)).toEqual(different);
    for (const id of shared) expect(explicit.entries[id].content === a.get(id), id).toBe(true);
  });

  it(from + ' → ' + to + ' 只允许覆盖双方仍有的菜单正文，保留玩家编辑与版本独有项', async () => {
    const source = await load(from), target = await load(to);
    const scheme = snapshotScheme(source, emptyOverride(source), from);
    const row = scheme.prompts.find(item => item.id === 'wave-pace-slow')!;
    row.enabled = false;
    row.content = '来源关闭项';
    const own = to === '1228' ? 'wave-intimacy-real' : 'wave-plan-context';
    scheme.prompts.push({ id: own, content: '非共有项', enabled: false });
    const current: PackageOverride = {
      ...emptyOverride(target), scriptVariables: { local: { setting: true } },
      entryOrder: ['custom', ...target.entries.map(item => item.identifier).reverse().filter(id => id !== 'wave-pace-fast')],
      entries: {
        custom: { name: '自建', customRole: 'assistant', enabled: true, content: '本地' },
        [own]: { enabled: true, content: '本版独有' },
        [row.id]: { enabled: true, name: '慢', content: '本地修改', prefix: '前缀', useListPosition: true },
        chatHistory: { prefix: '历史' },
      },
    };
    const before = structuredClone({ current, scheme });
    for (const includeContent of [false, true]) {
      const { edits } = applyScheme(target, current, scheme, { includeContent });
      expect(edits.entryOrder).toEqual(current.entryOrder);
      expect(edits.scriptVariables).toEqual(current.scriptVariables);
      expect(edits.entries['wave-pace-fast']).toBeUndefined();
      for (const id of ['custom', own, 'chatHistory']) expect(edits.entries[id]).toEqual(current.entries[id]);
      expect(edits.entries[row.id]).toEqual({ ...current.entries[row.id], enabled: false,
        content: includeContent ? row.content : '本地修改' });
      if (!includeContent) expect(changed(target, current, edits)).toHaveLength(0);
    }
    expect({ current, scheme }).toEqual(before);
  });
}

it('1228 不信任缺失或无法确认的来源版本，同版同版本才完整恢复', async () => {
  const base = await load('1228'), local = emptyOverride(base);
  const edits = emptyOverride(base);
  edits.entries['wave-pace-slow'] = { name: '慢', content: '自定义', enabled: false };
  const scheme = snapshotScheme(base, edits, '试读');
  for (const layout of [undefined, { ...scheme.layout, version: undefined },
    { ...scheme.layout, version: 'other' }, { ...scheme.layout, presetId: 'unknown' }]) {
    const input = parseScheme({ ...scheme, layout });
    const result = applyScheme(base, local, input);
    expect(changed(base, local, result.edits)).toHaveLength(0);
    expect(applyScheme(base, local, input, { includeContent: true }).edits.entries['wave-pace-slow'].content).toBe('自定义');
  }
  const restored = applyScheme(base, local, parseScheme(JSON.parse(JSON.stringify(scheme))));
  expect(restored.edits.entries['wave-pace-slow']).toEqual(edits.entries['wave-pace-slow']);
});

it('1228 跨版默认不可通过篇幅偏好改写固定模板', async () => {
  const source = await load('1228'), target = await load('1124');
  const scheme = snapshotScheme(source, emptyOverride(source), '测试');
  scheme.peintureLength = { mode: 'custom', min: '8000', max: '9000' };
  const local = editFixedLength(target, emptyOverride(target), { mode: 'custom', min: '2000', max: '3000' });
  const { edits } = applyScheme(target, local, scheme);
  expect(edits.peintureLength).toEqual(local.peintureLength);
  expect(changed(target, local, edits)).toHaveLength(0);
  const fixed = scheme.prompts.find(row => row.id === fixedLengthId);
  if (fixed) {
    const explicit = applyScheme(target, local, scheme, { includeContent: true });
    expect(explicit.edits.entries[fixedLengthId].content === fixed.content).toBe(true);
  }
});

it('1228 冲突方案在副本中按原顺序解决，删除必需项时拒绝半载入', async () => {
  const base = await load('1228'), local = emptyOverride(base);
  const scheme = snapshotScheme(base, local, '冲突');
  const stream = 'wave-style-stream-of-consciousness', old = 'wave-style-old-europe';
  scheme.prompts = [stream, old].map(id => ({ id, enabled: true, content: id }));
  const saved = structuredClone(scheme);
  const result = applyScheme(base, local, scheme);
  expect(enabled(base, result.edits, stream)).toBe(false);
  expect(enabled(base, result.edits, old)).toBe(true);
  expect(result.notices.join('')).toContain('旧日欧陆');
  expect(scheme).toEqual(saved);
  scheme.prompts.reverse();
  const deleted = { ...local, entryOrder: base.entries.map(row => row.identifier).filter(id => id !== 'wave-person-first') };
  expect(() => applyScheme(base, deleted, scheme)).toThrow(/第一人称.*删除/u);
  expect(deleted.entries).toEqual({});
});

it('来源可辨认为 1228 时，版本或布局缺损仍不默认写入旧版正文', async () => {
  const target = await load('1203'), original = emptyOverride(target);
  const source = await load('1228'), saved = snapshotScheme(source, emptyOverride(source), '旧记录');
  for (const layout of [{ presetId: source.definition.id }, { ...saved.layout, version: undefined }]) {
    const input = parseScheme({ ...saved, layout });
    expect(changed(target, original, applyScheme(target, original, input).edits)).toHaveLength(0);
  }
});

it('载入同版意识流方案不会无声恢复被删除的必需词条，即使文风条目也已删除', async () => {
  const target = await load('1228'), original = emptyOverride(target);
  const stream = 'wave-style-stream-of-consciousness';
  const saved = snapshotScheme(target, original, '同版');
  saved.prompts = [{ id: stream, enabled: true, content: '测试' }];
  const removed = [stream, 'wave-mind-blackbox'];
  const edits = { ...original, entryOrder: target.entries.map(row => row.identifier).filter(id => !removed.includes(id)) };
  expect(() => applyScheme(target, edits, saved)).toThrow(/黑箱心声.*删除/u);
  expect(edits.entries).toEqual({});
});
