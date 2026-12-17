import type { Page } from '@playwright/test';
import { test, expect } from './helpers/test';
import { seedPartnerAlbum } from './helpers/partnerAlbum';
import { openWorldArchive } from './helpers/gameLayout';
import { archiveFits, openPaperSettings } from './helpers/mobileArchives';
import { state } from './helpers/systemFlow';

async function album(page: Page) {
  await openWorldArchive(page);
  const links = page.getByRole('navigation', { name: '世界资料分类' });
  await expect(links.getByRole('button')).toHaveText([
    /NPC$/, /势力组织$/, /我的势力$/, /伴侣$/, /地图$/, /物品栏$/, /世界事件$/, /历史时间轴$/, /记忆$/, /小剧场$/,
  ]);
  await links.getByRole('button', { name: '伴侣', exact: true }).click();
  const panel = page.getByRole('dialog', { name: '伴侣档案' });
  await expect(panel).toBeVisible();
  return panel;
}

test('伴侣资料关联原人物与地图，过时活动不自动结算，返回保留正文阅读位置', { tag: '@ui-webkit' },
  async ({ page, isMobile }) => {
    const posts: string[] = [];
    page.on('request', request => { if (request.method() === 'POST') posts.push(request.url()); });
    const save = await seedPartnerAlbum(page, { long: true, stale: true });
    const person = save.npc.partner, segment = save.pureLove!.segments.reunion;
    const reader = page.getByTestId('story-reader');
    const scroll = await reader.evaluate(el => { el.scrollTop = 250; return el.scrollTop; });
    expect(scroll).toBeGreaterThan(0);
    const panel = await album(page);
    if (isMobile) {
      await panel.getByRole('button', { name: '展开面板' }).click();
      await expect(panel.getByRole('button', { name: '收起面板' })).toBeVisible();
    }
    const profile = panel.getByRole('button', { name: '查看' + person.name + '的人物档案' });
    await expect(profile).toContainText(person.identity!);
    for (const value of ['已婚', person.relationshipText, '86', '场外人物', '上次记录', segment.activity!.text,
      '08:20', '08:50', '09:00', segment.innerThought!.text, ...segment.longTermGoals!.goals,
      ...(person.kind === 'special' ? person.activeGoals : []), segment.livingSituation!.text]) {
      await expect(panel).toContainText(value);
    }
    await archiveFits(page);
    await profile.click();
    const npc = page.getByRole('dialog', { name: 'NPC 人物档案', exact: true });
    await expect(npc).toContainText(person.name);
    if (isMobile) await npc.getByRole('button', { name: '← 返回伴侣档案' }).click();
    else {
      await page.keyboard.press('Escape');
      await expect(profile).toBeFocused();
    }
    await panel.getByRole('button', { name: save.locations.archive.name }).click();
    const map = page.getByRole('dialog', { name: '地图', exact: true });
    await expect(map.locator('.place-card')).toContainText(save.locations.archive.name);
    await map.getByRole('button', { name: '← 返回伴侣档案' }).click();
    await expect(profile).toBeVisible();
    await panel.getByRole('button', { name: '关闭资料界面' }).click();
    await expect(panel).toHaveCount(0);
    await expect.poll(() => reader.evaluate(el => el.scrollTop)).toBe(scroll);
    expect((await state(page)).pureLove).toEqual(save.pureLove);
    expect(posts).toEqual([]);
  });

test('同一人物两段关系分开查阅，历史日记只显示本段且不能写入', async ({ page }) => {
  const save = await seedPartnerAlbum(page, { theme: 'day' });
  const panel = await album(page);
  await panel.getByRole('button', { name: '历史档案' }).click();
  const history = panel.locator('.partner-history');
  await expect(history.locator('.partner-episode')).toHaveCount(2);
  await expect(history).toContainText('解除档案绑定');
  await expect(history).toContainText('分手');
  await history.locator('[data-episode=first]').click();
  await expect(history).toContainText('毕业时的黑白合影');
  await history.getByText('当时的生活与想法').click();
  await expect(history.getByText('下次回学校，想再去后街看看。')).toBeVisible();
  await expect(history).not.toContainText(save.pureLove!.segments[save.pureLove!.activeSegmentId!].innerThought!.text);
  await expect(history).toContainText('2018/05/13');
  await expect(history).toContainText('2019/06/18');
  await expect(history).not.toContainText('末班轮渡的两张船票');
  await expect(history).not.toContainText('林禾');
  await history.getByRole('button', { name: '查看这段日记' }).click();
  await expect(history.locator('.diary-row')).toHaveCount(1);
  await expect(history.getByRole('button', { name: '手动生成日记' })).toHaveCount(0);
  await history.locator('.diary-row').click();
  await expect(history.getByRole('article')).toHaveText(save.pureLove!.diaries.find(row => row.id === 'campus')!.body);
  await history.getByRole('button', { name: '返回历史档案' }).click();
  await history.locator('[data-episode=second]').click();
  await history.getByRole('button', { name: '查看这段日记' }).click();
  await expect(history.locator('.diary-row')).toHaveCount(1);
  await expect(history.locator('.diary-row')).toContainText('第一次在教室里放映');
  await panel.getByRole('button', { name: '人物近况' }).click();
  await expect(panel).toContainText('已婚');
  expect((await state(page)).pureLove).toEqual(save.pureLove);
});

test('当前存档的私密设置说明与伴侣资格一致，偏好变更不删除已绑定人物', async ({ page }) => {
  const save = await seedPartnerAlbum(page);
  const settings = await openPaperSettings(page);
  await settings.locator('nav [data-page=harem]').click();
  await expect(settings).toContainText('伴侣');
  await expect(settings).not.toContainText('后宫');
  const preference = settings.getByRole('combobox', { name: '私密性别' });
  await expect(preference.locator('option')).toHaveText(['仅女性', '仅男性', '不限性别']);
  await preference.selectOption('male');
  await expect.poll(async () => (await state(page)).haremGenderPreference).toBe('male');
  await page.reload();
  await expect(page.getByTestId('story-reader')).toBeVisible();
  await expect(await album(page)).toContainText(save.npc.partner.name);
  expect((await state(page)).pureLove).toEqual(save.pureLove);
});

test('手动收藏中的伴侣目录只查历史快照，没有现行日记与绑定操作', async ({ page, isMobile }) => {
  const save = await seedPartnerAlbum(page);
  const posts: string[] = [];
  page.on('request', request => { if (request.method() === 'POST') posts.push(request.url()); });
  await page.goto('/');
  if (!isMobile) {
    await expect(page.locator('.home-experience')).toBeVisible();
    const saves = page.getByRole('button', { name: '存档馆', exact: true });
    if (await saves.isVisible()) await saves.click();
  }
  await page.getByRole('button', { name: '历史存档', exact: true }).click();
  const host = page.getByRole('dialog', { name: '历史存档', exact: true });
  await host.getByRole('button', { name: '保存当前正式节点' }).click();
  await host.getByLabel('历史收藏名称').fill('旧码头');
  await host.getByRole('button', { name: '保存收藏', exact: true }).click();
  await host.getByRole('button', { name: '预览第 ' + save.turnNumber + ' 回合', exact: true }).click();
  const history = host.getByRole('region', { name: '只读历史世界' });
  await expect(history.getByRole('button', { name: '后宫' })).toHaveCount(0);
  await history.getByRole('button', { name: '伴侣', exact: true }).click();
  await expect(history).toContainText('沈知微');
  await expect(history.locator('.partner-management')).toHaveCount(0);
  await history.getByRole('button', { name: '伴侣日记' }).click();
  await expect(history.locator('.diary-actions')).toHaveCount(0);
  await expect(history.locator('.diary-row')).toHaveCount(save.pureLove!.diaries.length);
  await history.locator('.diary-row').first().click();
  await expect(history.getByRole('article', { name: '日记原文' })).toContainText('今天把一条河接了回去。');
  expect(posts).toEqual([]);
});
