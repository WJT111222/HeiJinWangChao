// Story presets grouped by series for the selector. Versions are listed newest first.
// A built-in preset missing here still appears as its own series (see presetSeries).
export interface PresetSeriesVersion { id: string; label: string }
export interface PresetSeries { id: string; name: string; versions: readonly PresetSeriesVersion[] }

export const presetSeriesCatalog: readonly PresetSeries[] = [
  { id: 'wave', name: '我即浪潮', versions: [
    { id: 'peinture-1203', label: '1203 Éclaircissement' },
    { id: 'peinture-1124', label: '1124 anime' },
    { id: 'peinture-1118', label: '1118 peinture' },
  ] },
  { id: 'oracle', name: '小猫之神', versions: [
    { id: 'meowssiah', label: '3.0 Preview' },
    { id: 'meowssiah-219', label: '2.1.9-3' },
  ] },
  { id: 'hulu', name: '呼噜呼噜', versions: [
    { id: 'huluhulu-120', label: 'v1.2.0' },
  ] },
];

/** Groups the given presets by series, keeping catalog order; unknown presets become single-version series. */
export function presetSeries(presets: readonly { id: string; title: string }[]): PresetSeries[] {
  const available = new Set(presets.map(preset => preset.id));
  const grouped = presetSeriesCatalog
    .map(series => ({ ...series, versions: series.versions.filter(version => available.has(version.id)) }))
    .filter(series => series.versions.length > 0);
  const known = new Set(grouped.flatMap(series => series.versions.map(version => version.id)));
  const rest = presets.filter(preset => !known.has(preset.id))
    .map(preset => ({ id: `preset:${preset.id}`, name: preset.title, versions: [{ id: preset.id, label: preset.title }] }));
  return [...grouped, ...rest];
}

export function seriesOfPreset(series: readonly PresetSeries[], presetId: string) {
  return series.find(item => item.versions.some(version => version.id === presetId));
}
