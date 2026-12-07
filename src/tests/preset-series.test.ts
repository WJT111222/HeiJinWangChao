import { describe, expect, it } from 'vitest';
import { builtInPresets } from '../presets/library';
import { presetSeries, presetSeriesCatalog, seriesOfPreset } from '../presets/families';

describe('preset series', () => {
  it('places every built-in preset in exactly one series', () => {
    const series = presetSeries(builtInPresets);
    const listed = series.flatMap(item => item.versions.map(version => version.id));
    expect([...listed].sort()).toEqual(builtInPresets.map(preset => preset.id).sort());
    expect(new Set(listed).size).toBe(listed.length);
  });

  it('keeps every built-in preset in the catalog instead of falling back to a single-version series', () => {
    const catalogued = new Set(presetSeriesCatalog.flatMap(item => item.versions.map(version => version.id)));
    expect(builtInPresets.filter(preset => !catalogued.has(preset.id)).map(preset => preset.id)).toEqual([]);
  });

  it('lists versions newest first and finds the series of a preset', () => {
    const series = presetSeries(builtInPresets);
    expect(seriesOfPreset(series, 'peinture-1118')?.versions.map(version => version.id))
      .toEqual(['peinture-1203', 'peinture-1124', 'peinture-1118']);
    expect(seriesOfPreset(series, 'meowssiah-219')?.name).toBe('小猫之神');
    expect(seriesOfPreset(series, 'missing')).toBeUndefined();
  });

  it('shows an uncatalogued preset as its own series and drops unavailable versions', () => {
    const series = presetSeries([{ id: 'peinture-1124', title: '浪潮 1124' }, { id: 'new-pack', title: '新预设' }]);
    expect(series).toEqual([
      { ...presetSeriesCatalog[0], versions: [{ id: 'peinture-1124', label: '1124 anime' }] },
      { id: 'preset:new-pack', name: '新预设', seal: '文', author: '',
        settingsLabel: '预设设置', settingsDescription: '打开此预设的专属设置。',
        versions: [{ id: 'new-pack', label: '新预设' }] },
    ]);
  });
});
