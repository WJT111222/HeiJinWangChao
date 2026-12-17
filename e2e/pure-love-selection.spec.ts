import type { Page } from '@playwright/test';
import { expect, test } from './helpers/test';
import { openWorldArchive } from './helpers/gameLayout';
import { archiveFits } from './helpers/mobileArchives';
import { seedPartnerAlbum } from './helpers/partnerAlbum';
import { state } from './helpers/systemFlow';

async function openPartner(page: Page) {
  await openWorldArchive(page);
  const directory = page.getByRole('complementary', { name: '世界资料' });
  await expect(directory.getByRole('button', { name: '后宫', exact: true })).toHaveCount(0);
  await expect(directory.getByRole('button', { name: '伴侣日记', exact: true })).toHaveCount(0);
  await directory.getByRole('button', { name: '伴侣', exact: true }).click();
  const panel = page.getByRole('dialog', { name: '伴侣档案', exact: true });
  await expect(panel).toBeVisible();
  return panel;
}

test('从联系人指定、换人和解除只改变档案，完整保留原有 NPC 且无额外请求', { tag: '@core' }, async ({ page, isMobile }, info) => {
  const posts: string[] = [];
  page.on('request', request => { if (request.method() === 'POST') posts.push(request.url()); });
  const before = await seedPartnerAlbum(page, { theme: isMobile ? 'day' : 'night', empty: true });
  const panel = await openPartner(page);
  const opener = panel.getByRole('button', { name: '指定伴侣', exact: true });
  await expect(opener).toBeEnabled();
  await page.screenshot({ path: info.outputPath('empty.png'), animations: 'disabled' });
  await opener.click();
  const contacts = panel.getByRole('list', { name: '可选联系人' });
  await expect(contacts.getByRole('listitem')).toHaveCount(3);
  await expect(contacts).not.toContainText('林禾');
  const xu = contacts.getByRole('button', { name: '选择联系人：许晴' });
  await expect(xu).toContainText('好感度 尚未确认');
  await panel.getByRole('button', { name: '← 返回人物近况' }).click();
  await expect(opener).toBeFocused();
  await opener.click();
  await archiveFits(page);
  await page.screenshot({ path: info.outputPath('contacts.png'), animations: 'disabled' });
  await panel.getByLabel('搜索联系人').fill('沈知');
  await expect(contacts.getByRole('listitem')).toHaveCount(1);
  for (const value of ['31 岁', '江北档案馆古籍修复师', '好感度 42', before.npc.partner.relationshipText])
    await expect(contacts).toContainText(value);
  await contacts.getByRole('button', { name: '选择联系人：沈知微' }).click();
  expect((await state(page)).pureLove).toEqual(before.pureLove);
  await panel.getByRole('button', { name: '确认指定' }).click();
  await expect(panel.getByRole('button', { name: '查看沈知微的人物档案' })).toBeVisible();
  await expect(panel.getByText('尚未确立', { exact: true })).toBeVisible();
  const chosen = await state(page);
  expect(chosen.npc).toEqual(before.npc);
  const first = chosen.pureLove!.activeSegmentId!;
  expect(chosen.pureLove!.segments[first]).toMatchObject({ npcId: 'partner', status: 'unconfirmed', origin: 'manual' });

  await panel.getByRole('button', { name: '更换伴侣' }).click();
  await expect(contacts).not.toContainText('沈知微');
  await contacts.getByRole('button', { name: '选择联系人：周闻' }).click();
  await panel.getByRole('button', { name: '确认更换' }).click();
  await expect(panel.getByRole('button', { name: '查看周闻的人物档案' })).toBeVisible();
  const unbind = panel.getByRole('button', { name: '解除绑定', exact: true });
  await unbind.click();
  await panel.getByRole('button', { name: '取消', exact: true }).click();
  const exchanged = await state(page);
  const second = exchanged.pureLove!.activeSegmentId!;
  expect(exchanged.pureLove!.segments[second]).toMatchObject({ npcId: 'zhou', status: 'unconfirmed' });
  await unbind.click();
  await panel.getByRole('button', { name: '确认解除' }).click();
  await expect(opener).toBeEnabled();
  const result = await state(page);
  expect(result.npc).toEqual(before.npc);
  expect(result.items).toEqual(before.items);
  expect(result.pureLove!.activeSegmentId).toBeUndefined();
  expect(result.pureLove!.segments[first].history.at(-1)?.endedBy).toBe('replaced');
  expect(result.pureLove!.segments[second].history.at(-1)?.endedBy).toBe('unbound');
  expect(posts).toEqual([]);
});

test('当前伴侣关系已确立时没有换人或解除入口', async ({ page }) => {
  const before = await seedPartnerAlbum(page);
  const panel = await openPartner(page);
  await expect(panel).toContainText('关系结束前');
  await expect(panel.getByRole('button', { name: /更换伴侣|解除绑定|指定伴侣/ })).toHaveCount(0);
  expect((await state(page)).pureLove).toEqual(before.pureLove);
});

test('同一存档导入覆盖后，原页面提交的联系人选择不能写入新实例', async ({ page }) => {
  const before = await seedPartnerAlbum(page, { empty: true, long: true });
  const panel = await openPartner(page);
  await panel.getByRole('button', { name: '指定伴侣' }).click();
  await panel.getByRole('button', { name: '选择联系人：' + before.npc.partner.name }).click();
  await archiveFits(page);
  await expect(panel.getByText(before.npc.partner.identity!, { exact: false })).toBeVisible();
  await page.evaluate(async saveId => {
    const path = '/src/services/storage/saveRepository.ts';
    const { SaveRepository } = await import(path), repo = await SaveRepository.open();
    try {
      const { state, draft } = await repo.loadGame(saveId);
      const entry = { state, draft };
      await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation, { overwrite: true });
    } finally { repo.close(); }
  }, before.saveId);
  await panel.getByRole('button', { name: '确认指定' }).click();
  await expect(panel.getByRole('alert')).toContainText('本次修改未保存');
  const saved = await state(page);
  expect(saved.pureLove).toEqual(before.pureLove);
  expect(saved.npc).toEqual(before.npc);
});

test('联系人选择期间另一处绑定行动，旧提交被拒绝，刷新后等回合结算', async ({ page }) => {
  const before = await seedPartnerAlbum(page, { empty: true });
  const panel = await openPartner(page);
  await panel.getByRole('button', { name: '指定伴侣' }).click();
  await panel.getByRole('button', { name: '选择联系人：许晴' }).click();
  await page.evaluate(async saveId => {
    const path = '/src/services/storage/saveRepository.ts';
    const { SaveRepository } = await import(path), repo = await SaveRepository.open();
    try {
      const { draft, instance } = await repo.loadGame(saveId);
      await repo.bindTurnAction(draft, '去图书馆还书。', true, true, true, instance);
    } finally { repo.close(); }
  }, before.saveId);
  await panel.getByRole('button', { name: '确认指定' }).click();
  await expect(panel.getByRole('alert')).toContainText('本次修改未保存');
  await page.reload();
  await expect(page.getByTestId('story-reader')).toBeVisible();
  const reopened = await openPartner(page);
  await expect(reopened.getByRole('button', { name: '指定伴侣' })).toBeDisabled();
  await expect(reopened.getByRole('status')).toContainText('回合结算后');
  const after = await state(page);
  expect(after.pureLove).toEqual(before.pureLove);
  expect(after.npc).toEqual(before.npc);
});
