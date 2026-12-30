import { expect, test } from './helpers/test';
import { chooseStoryPreset, storyPresetVersion } from './helpers/storyPreset';

test('文学预设卡片：系列、版本、保存和破甲模式 @core', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '设置', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: '设置', exact: true });
  const back = dialog.getByRole('button', { name: '返回设置', exact: true });
  if (await back.isVisible()) await back.click();
  await dialog.getByRole('button', { name: '文学预设', exact: true }).click();

  const families = dialog.getByRole('radiogroup', { name: '正文预设' });
  const wave = families.getByRole('radio', { name: '我即浪潮', exact: true });
  const cat = families.getByRole('radio', { name: '小猫之神', exact: true });
  const corridor = families.getByRole('radio', { name: '创世回廊', exact: true });
  const save = dialog.getByRole('button', { name: '保存预设并刷新' });
  const armor = dialog.getByLabel('防截断破甲模式', { exact: true });
  await expect(families.getByRole('radio', { name: '王朝原生正文' })).toBeChecked();
  await expect(armor).toBeVisible();
  await expect(armor).toBeEnabled();
  await expect(save).toBeDisabled();
  await expect(dialog.getByRole('status').filter({ hasText: '当前：王朝原生正文' })).toBeVisible();
  await expect(corridor.getByText('作者：灰鸠「低电量版」（bolt072）', { exact: true })).toBeVisible();

  for (const preset of [families.getByRole('radio', { name: '呼噜呼噜', exact: true }), corridor]) {
    await preset.click();
    await expect(preset).toBeChecked();
    await expect(armor).toHaveCount(0);
    await expect(families.locator('.story-preset-hint')).toHaveCount(0);
  }

  await wave.click();
  await expect(wave).toBeChecked();
  await expect(storyPresetVersion(dialog)).toHaveValue('peinture-1228');
  await expect(dialog.getByRole('status').filter({ hasText: '未保存：将切换为 我即浪潮 · 1228 sexuelle' })).toBeVisible();
  await expect(armor).toHaveCount(0);
  await expect(families.locator('.story-preset-hint')).toHaveCount(0);
  await expect(save).toBeEnabled();

  await chooseStoryPreset(dialog, 'peinture-1124');
  await expect(storyPresetVersion(dialog)).toHaveValue('peinture-1124');
  await cat.click();
  await expect(storyPresetVersion(dialog)).toHaveValue('meowssiah-219');
  await expect(armor).toHaveCount(0);
  await expect(families.locator('.story-preset-hint')).toHaveCount(0);
  await cat.press('ArrowUp');
  await expect(wave).toBeChecked();
  await expect(storyPresetVersion(dialog)).toHaveValue('peinture-1228');
  await storyPresetVersion(dialog).press('ArrowRight');
  await expect(storyPresetVersion(dialog)).toHaveValue('peinture-1203');
  await expect(dialog.getByRole('status').filter({ hasText: '未保存：将切换为 我即浪潮 · 1203 Éclaircissement' })).toBeVisible();
  await storyPresetVersion(dialog).press('ArrowRight');
  await expect(storyPresetVersion(dialog)).toHaveValue('peinture-1124');

  await Promise.all([page.waitForNavigation(), save.click()]);
  await page.getByRole('button', { name: '设置', exact: true }).first().click();
  const reopened = page.getByRole('dialog', { name: '设置', exact: true });
  const reopenBack = reopened.getByRole('button', { name: '返回设置', exact: true });
  if (await reopenBack.isVisible()) await reopenBack.click();
  await reopened.getByRole('button', { name: '文学预设', exact: true }).click();
  await expect(storyPresetVersion(reopened)).toHaveValue('peinture-1124');
  await expect(reopened.getByLabel('防截断破甲模式', { exact: true })).toHaveCount(0);
  await expect(reopened.getByRole('status').filter({ hasText: '当前：我即浪潮 · 1124 anime' })).toBeVisible();
  await expect(reopened.getByRole('button', { name: '保存预设并刷新' })).toBeDisabled();
});
