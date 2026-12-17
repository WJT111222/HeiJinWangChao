import { expect, test } from './helpers/test';
import { openWorldArchive } from './helpers/gameLayout';
import { seedPartnerAlbum } from './helpers/partnerAlbum';
import { archiveFits } from './helpers/mobileArchives';

test('共同记录按时间翻阅，保留更正与约定历史，子女档案只读并返回原位', async ({ page, isMobile }, info) => {
  const posts: string[] = [];
  page.on('request', request => { if (request.method() === 'POST') posts.push(request.url()); });
  const state = await seedPartnerAlbum(page, { theme: isMobile ? 'day' : 'night' });
  const partner = state.pureLove!.segments.reunion;
  await openWorldArchive(page);
  await page.getByRole('complementary', { name: '世界资料' }).getByRole('button', { name: '伴侣', exact: true }).click();
  const panel = page.getByRole('dialog', { name: '伴侣档案', exact: true });
  await panel.getByRole('button', { name: '共同记录', exact: true }).click();
  const timeline = panel.getByRole('region', { name: '两人的时间线' });
  const keepsakes = panel.getByRole('region', { name: '共同纪念物' });
  await expect(timeline.getByRole('listitem').first()).toContainText(partner.timeline.at(-1)!.text);
  for (const { name, description, status, meaning } of partner.keepsakes) {
    for (const text of [name, description, status, meaning]) await expect(keepsakes).toContainText(text);
  }
  await expect(keepsakes).not.toContainText('毕业时的黑白合影');
  await expect(keepsakes.getByRole('button')).toHaveCount(0);
  await page.screenshot({ animations: 'disabled', scale: 'css', path: info.outputPath('shared.png') });

  await timeline.getByRole('button', { name: '最近在前' }).click();
  await expect(timeline.getByRole('listitem').first()).toContainText(partner.history[0].reason);
  await timeline.getByRole('button', { name: /查看更多/ }).click();
  await expect(timeline.getByRole('listitem').last()).toContainText('时间不详');
  for (const event of partner.timeline) await expect(timeline).toContainText(event.text);
  await timeline.getByText(/更正于/).click();
  await expect(timeline.getByText(partner.timeline[1].correction!.reason)).toBeVisible();

  for (const [title, rows] of [['彼此约定', partner.promises], ['共同计划', partner.jointPlans]] as const) {
    const section = panel.getByRole('region', { name: title });
    for (const row of rows) {
      const latest = row.history.at(-1)!;
      await expect(section.getByText(latest.content)).toBeVisible();
      if (row.history.length > 1) {
        const item = section.getByRole('listitem').filter({ hasText: latest.content });
        await item.getByText('变更记录').click();
        await expect(item.getByText(row.history[0].content)).toBeVisible();
      }
    }
  }
  for (const label of ['已兑现', '重新约定', '进行中', '受阻']) await expect(panel.getByText(label, { exact: true })).toBeVisible();
  const family = panel.getByRole('region', { name: '子女与家庭' });
  await expect(family).toContainText('收养子女 · 7 岁');
  await expect(panel).not.toContainText('夏星');
  await expect(panel).not.toContainText('未公开的亲属记录');
  const child = family.getByRole('button', { name: '林禾' });
  await child.scrollIntoViewIfNeeded();
  await child.focus();
  const y = await child.evaluate(el => el.getBoundingClientRect().top);
  await child.press('Enter');
  const profile = page.getByRole('dialog', { name: 'NPC 人物档案', exact: true });
  await expect(profile.getByRole('heading', { name: '林禾', exact: true })).toBeVisible();
  await profile.getByRole('button', { name: isMobile ? '← 返回伴侣档案' : '关闭人物档案并返回伴侣档案', exact: true }).click();
  await expect(child).toBeFocused();
  expect(Math.abs((await child.evaluate(el => el.getBoundingClientRect().top)) - y)).toBeLessThan(5);
  await expect(timeline.getByRole('button', { name: '最早在前' })).toBeVisible();
  await archiveFits(page);
  const updated = await page.evaluate(async id => {
    const path = '/src/services/storage/saveRepository.ts';
    const { SaveRepository } = await import(path), repo = await SaveRepository.open();
    try { return await repo.load(id); }
    finally { repo.close(); }
  }, state.saveId);
  expect(updated.items).toEqual(state.items);
  expect(updated.pureLove).toEqual(state.pureLove);
  expect(posts).toEqual([]);
});
