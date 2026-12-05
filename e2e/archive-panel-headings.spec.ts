import { test, expect } from './helpers/test';
import { seedDayReading } from './helpers/dayReadability';
import { openProfile, openWorldArchive } from './helpers/gameLayout';
import { openEconomy, seedMobileArchives } from './helpers/mobileArchives';
import type { Locator } from '@playwright/test';

test.use({ reducedMotion: 'reduce' });

const worldPanels = [
  { name: 'NPC', seal: '人', subtitle: '人物名录' },
  { name: '势力组织', seal: '势', subtitle: '势力与机构' },
  { name: '我的势力', seal: '盟', subtitle: '主角的主势力' },
  { name: '后宫', seal: '家', subtitle: '成员与家庭' },
  { name: '地图', seal: '图', subtitle: '地点层级' },
  { name: '物品栏', seal: '物', subtitle: '随身与仓储' },
  { name: '世界事件', seal: '事', subtitle: '进行中的事' },
  { name: '历史时间轴', seal: '史', subtitle: '已发生的事' },
  { name: '记忆', seal: '忆', subtitle: '主角的记忆' },
];

async function expectHeading(dialog: Locator, seal: string, subtitle?: string) {
  const heading = dialog.locator(':scope > .dialog-heading');
  await expect(heading.locator('.dialog-seal')).toHaveText(seal);
  const subtitleElement = heading.locator('.dialog-subtitle');
  if (subtitle === undefined) await expect(subtitleElement).toHaveCount(0);
  else await expect(subtitleElement).toHaveText(subtitle);
}

test('资料目录与面板显示各自的印章和桌面副标题', async ({ page, isMobile }) => {
  const state = await seedMobileArchives(page);
  const directory = page.getByRole('navigation', { name: '世界资料分类', exact: true });

  for (const { name, seal, subtitle } of worldPanels) {
    await test.step(name, async () => {
      await openWorldArchive(page);
      const entry = directory.getByRole('button', { name, exact: true });
      await expect(entry.locator('.dock-seal')).toHaveText(seal);
      await entry.click();
      const dialog = page.getByRole('dialog', { name, exact: true });
      await expectHeading(dialog, seal, isMobile ? undefined : subtitle);
      await dialog.getByRole('button', { name: '关闭资料界面', exact: true }).click();
      await expect(dialog).toBeHidden();
    });
  }

  await openProfile(page);
  const profile = page.getByRole('dialog', { name: '人物档案', exact: true });
  await expectHeading(profile, isMobile ? '人' : '档', isMobile ? undefined : `主角 · ${state.protagonist.name}`);
  await profile.getByRole('button', { name: '关闭资料界面', exact: true }).click();
  await expect(profile).toBeHidden();

  const economy = await openEconomy(page);
  await expectHeading(economy, '财', isMobile ? undefined : '现金、收入与资产');
});

test('人物档案的副标题随当前存档的主角姓名显示', async ({ page, isMobile }) => {
  await seedDayReading(page, 'chongqing');
  await openProfile(page);
  const profile = page.getByRole('dialog', { name: '人物档案', exact: true });
  await expectHeading(profile, isMobile ? '人' : '档', isMobile ? undefined : '主角 · 沈砚');
});
