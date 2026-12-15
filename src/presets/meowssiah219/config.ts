import { packageOverride, type LoadedPreset, type PackageOverride } from '../package';
import { oracle219Definition, upgradeOracle219Preferences } from './definition';
import menu from './menu.json';

export { menu };
export const defaults = (): PackageOverride => ({ version: oracle219Definition.version, entries: {}, scripts: {} });
export function checkOracle219(preset: LoadedPreset) {
  const active = new Set<string>();
  for (const row of menu.filter(row => row.kind === 'radio')) {
    if (!preset.entries.find(entry => entry.identifier === row.id)?.enabled) continue;
    if (active.has(row.group)) throw new Error('同组只能选择一项：' + row.group);
    active.add(row.group);
  }
}
export function oracle219Edits(value: unknown) {
  const edits = upgradeOracle219Preferences(packageOverride.parse(value));
  if (edits.version !== oracle219Definition.version || Object.keys(edits.scripts).length
    || edits.scriptVariables || edits.assistant || edits.variables) throw new Error('方案版本或设置不适用');
  return edits;
}
