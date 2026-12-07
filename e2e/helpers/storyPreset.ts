import type { Locator, Page } from '@playwright/test';

type Scope = Pick<Locator | Page, 'getByLabel'>;
import { presetSeriesCatalog } from '../../src/presets/families';

/** Chooses a story preset through the series and version selectors; '' turns the preset off. */
export async function chooseStoryPreset(scope: Scope, presetId: string) {
  const series = presetSeriesCatalog.find(item => item.versions.some(version => version.id === presetId));
  if (presetId && !series) throw new Error(`未登记的预设：${presetId}`);
  await scope.getByLabel('正文预设', { exact: true }).selectOption(series?.id ?? '');
  if (series) await scope.getByLabel('预设版本', { exact: true }).selectOption(presetId);
}

/** The selected preset version, or '' when no preset is selected. */
export function storyPresetVersion(scope: Scope) {
  return scope.getByLabel('预设版本', { exact: true });
}
