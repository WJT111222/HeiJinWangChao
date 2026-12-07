import type { Locator, Page } from '@playwright/test';

type Scope = Pick<Locator | Page, 'getByRole'>;
import { presetSeriesCatalog } from '../../src/presets/families';

/** Chooses a story preset through the series and version selectors; '' turns the preset off. */
export async function chooseStoryPreset(scope: Scope, presetId: string) {
  const series = presetSeriesCatalog.find(item => item.versions.some(version => version.id === presetId));
  if (presetId && !series) throw new Error(`未登记的预设：${presetId}`);
  await scope.getByRole('radiogroup', { name: '正文预设' })
    .getByRole('radio', { name: series?.name ?? '王朝原生正文', exact: true }).click();
  if (series) await scope.getByRole('radiogroup', { name: '预设版本' })
    .locator(`input[type="radio"][value="${presetId}"]`).check();
}

/** The checked version radio in the expanded literary series. */
export function storyPresetVersion(scope: Scope) {
  return scope.getByRole('radiogroup', { name: '预设版本' }).getByRole('radio', { checked: true });
}
