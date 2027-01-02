// Story presets grouped by series for the selector. Versions are listed newest first.
// A built-in preset missing here still appears as its own series (see presetSeries).
export interface PresetSeriesVersion { id: string; label: string }
export interface PresetSeries {
  id: string; name: string; seal: string; author: string;
  settingsLabel?: string; settingsDescription: string;
  versions: readonly PresetSeriesVersion[];
}

export const entryEditorDescription = '可编辑词条、调整顺序或恢复默认。';

export const presetSeriesCatalog: readonly PresetSeries[] = [
  { id: 'wave', name: '我即浪潮', seal: '浪', author: '⁺✞ʚ界徐盛重度依赖ɞ✟',
    settingsLabel: '王朝预设设置', settingsDescription: '可在「王朝预设设置」里调整字数方案和预设条目。', versions: [
    { id: 'peinture-1228', label: '1228 sexuelle' },
    { id: 'peinture-1203', label: '1203 Éclaircissement' },
    { id: 'peinture-1124', label: '1124 anime' },
    { id: 'peinture-1118', label: '1118 peinture' },
  ] },
  { id: 'oracle', name: '小猫之神', seal: '猫', author: 'SoliUmbra',
    settingsLabel: '神域控制台', settingsDescription: '在「神域控制台」里选择文学选项、自定义创作要求并管理方案。', versions: [
    { id: 'meowssiah-219', label: '2.1.9-3' },
    { id: 'meowssiah', label: '2.1.7' },
  ] },
  { id: 'hulu', name: '呼噜呼噜', seal: '噜', author: '凛冬咚咚咚-MIDDLE',
    settingsLabel: '呼噜呼噜设置', settingsDescription: '在「呼噜呼噜设置」里编辑条目、缝合槽和采样参数。', versions: [
    { id: 'huluhulu-125', label: 'v1.2.5' },
    { id: 'huluhulu-120', label: 'v1.2.0' },
  ] },
  { id: 'corridor', name: '创世回廊', seal: '廊', author: '灰鸠「低电量版」（bolt072）',
    settingsLabel: '创世回廊设置', settingsDescription: '编辑正文条目和采样参数，打开创世回廊调整文本槽与反截断方式。',
    versions: [
      { id: 'creation-corridor-091-3', label: 'v0.91_3' },
      { id: 'creation-corridor-086', label: 'v0.86-2' },
    ] },
  { id: 'xia-jin-liang-yuan', name: '夏瑾/梁元', seal: '夏', author: 'Mj.',
    settingsLabel: '夏瑾/梁元设置', settingsDescription: '推荐 DeepSeek / GLM。可调整字数、人称、文风、预填充模板和采样参数。',
    versions: [{ id: 'xia-jin-liang-yuan-41-beta', label: 'v4.1 Beta' }] },
];

/** Groups the given presets by series, keeping catalog order; unknown presets become single-version series. */
export function presetSeries(presets: readonly { id: string; title: string; author?: string; version?: string }[]): PresetSeries[] {
  const available = new Set(presets.map(preset => preset.id));
  const grouped = presetSeriesCatalog
    .map(series => ({ ...series, versions: series.versions.filter(version => available.has(version.id)) }))
    .filter(series => series.versions.length > 0);
  const known = new Set(grouped.flatMap(series => series.versions.map(version => version.id)));
  const rest = presets.filter(preset => !known.has(preset.id))
    .map(preset => ({ id: `preset:${preset.id}`, name: preset.title, seal: '文', author: preset.author ?? '',
      settingsDescription: entryEditorDescription,
      versions: [{ id: preset.id, label: preset.version ?? preset.title }] }));
  return [...grouped, ...rest];
}

export function seriesOfPreset(series: readonly PresetSeries[], presetId: string) {
  return series.find(item => item.versions.some(version => version.id === presetId));
}
