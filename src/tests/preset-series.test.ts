import { describe, expect, it } from 'vitest';
import { builtInPresets, presetConsole } from '../presets/library';
import { presetSeries, presetSeriesCatalog, seriesOfPreset } from '../presets/families';

describe('preset series', () => {
  it('places every built-in preset in exactly one series', () => {
    const series = presetSeries(builtInPresets);
    const listed = series.flatMap(item => item.versions.map(version => version.id));
    expect([...listed].sort()).toEqual(builtInPresets.map(preset => preset.id).sort());
    expect(new Set(listed).size).toBe(listed.length);
  });

  it('keeps dedicated console labels in the series catalog', () => {
    const catalogued = new Set(presetSeriesCatalog.flatMap(item => item.versions.map(version => version.id)));
    for (const preset of builtInPresets.filter(preset => presetConsole(preset.id))) {
      expect(catalogued.has(preset.id)).toBe(true);
      expect(seriesOfPreset(presetSeries(builtInPresets), preset.id)?.settingsLabel).toBeTruthy();
    }
  });

  it('lists versions newest first and finds the series of a preset', () => {
    const series = presetSeries(builtInPresets);
    expect(seriesOfPreset(series, 'peinture-1118')?.versions.map(version => version.id))
      .toEqual(['peinture-1228', 'peinture-1203', 'peinture-1124', 'peinture-1118']);
    expect(seriesOfPreset(series, 'meowssiah-219')?.name).toBe('小猫之神');
    expect(seriesOfPreset(series, 'huluhulu-120')?.versions.map(version => version.id)).toEqual(['huluhulu-125', 'huluhulu-120']);
    expect(seriesOfPreset(series, 'creation-corridor-086')?.versions.map(version => version.id))
      .toEqual(['creation-corridor-091-3', 'creation-corridor-086']);
    expect(seriesOfPreset(series, 'missing')).toBeUndefined();
  });

  it('shows an uncatalogued preset as its own series and drops unavailable versions', () => {
    const series = presetSeries([{ id: 'peinture-1124', title: '浪潮 1124' }, { id: 'new-pack', title: '新预设', author: '新作者', version: '1.0' }]);
    expect(series).toEqual([
      { ...presetSeriesCatalog[0], versions: [{ id: 'peinture-1124', label: '1124 anime' }] },
      { id: 'preset:new-pack', name: '新预设', seal: '文', author: '新作者',
        settingsDescription: '可编辑词条、调整顺序或恢复默认。',
        versions: [{ id: 'new-pack', label: '1.0' }] },
    ]);
  });
});
