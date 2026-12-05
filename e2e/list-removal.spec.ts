import type { Locator, Page } from '@playwright/test';
import { expect, test } from './helpers/test';
import { openWorldArchive } from './helpers/gameLayout';

test.use({ reducedMotion: 'reduce' });

const gameUrl = '/#game/phone-fixture';
async function seed(page: Page, appearance: 'day' | 'night') {
  await page.goto('/');
  await page.evaluate(async appearance => {
    const [{ SaveRepository }, { listRemovalGame }, { createTurnDraft }, { defaultSettings, settingsKey }] =
      await Promise.all([
        import('/src/services/storage/saveRepository.ts' as string),
        import('/src/tests/fixtures/listRemoval.ts' as string),
        import('/src/domain/drafts.ts' as string),
        import('/src/ui/settings/model.ts' as string),
      ]);
    const settings = defaultSettings();
    settings.display.appearance = appearance;
    for (const summary of Object.values(settings.memory.summaries) as { automatic: boolean }[]) summary.automatic = false;
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    const state = listRemovalGame(true);
    const draft = createTurnDraft(state.saveId, state.revision, 'await-list-removal', 'regular', '');
    const repo = await SaveRepository.open();
    try { await repo.importBackup({ state, draft }, (await repo.compareBackup({ state, draft })).confirmation); }
    finally { repo.close(); }
  }, appearance);
  await page.goto(gameUrl);
  await page.reload();
}
async function saved(page: Page) {
  return page.evaluate(async () => {
    const { SaveRepository } = await import('/src/services/storage/saveRepository.ts' as string);
    const repo = await SaveRepository.open();
    try { return await repo.loadGame('phone-fixture'); } finally { repo.close(); }
  });
}
async function inventory(page: Page) {
  await expect(page.locator('.game-layout')).toBeVisible();
  await openWorldArchive(page);
  await page.getByRole('navigation', { name: '世界资料分类', exact: true })
    .getByRole('button', { name: '物品栏', exact: true }).click();
  return page.getByRole('dialog', { name: '物品栏', exact: true });
}
async function contacts(page: Page) {
  const phone = page.getByRole('dialog', { name: '林舟的手机 · 游戏内' });
  await page.locator('[data-phone-entry]:visible').click();
  await expect(phone).toBeVisible();
  const unlock = phone.getByRole('button', { name: '点按进入' });
  if (await unlock.isVisible()) await unlock.click();
  await phone.getByRole('button', { name: /^信息(?: \d+ 条未读)?$/ }).click();
  await phone.getByRole('button', { name: '通讯录', exact: true }).click();
  return phone;
}
function removeItem(panel: Locator, id: string) {
  return panel.locator(`li:has([data-item-id="${id}"]) .list-removal-button`);
}
async function press(button: Locator, mobile: boolean) {
  if (mobile) await button.tap();
  else await button.click();
}
async function scrollAtTarget(target: Locator, scroller: Locator) {
  await target.scrollIntoViewIfNeeded();
  const top = await scroller.evaluate(el => el.scrollTop);
  expect(top).toBeGreaterThan(0);
  return top;
}
async function blockPosts(page: Page) {
  const posts: string[] = [];
  await page.context().route('**/*', route => {
    if (route.request().method() !== 'POST') return route.continue();
    posts.push(route.request().url());
    return route.abort();
  });
  return posts;
}
async function expectTouchTarget(button: Locator) {
  const bounds = await button.boundingBox();
  expect(bounds?.width).toBeGreaterThanOrEqual(44);
  expect(bounds?.height).toBeGreaterThanOrEqual(44);
}

for (const appearance of ['night', 'day'] as const) {
  test('从物品栏删除并保留分类、滚动位置和存档 · ' + appearance, async ({ page, isMobile }) => {
    await seed(page, appearance);
    const posts = await blockPosts(page);
    const original = await saved(page);
    const panel = await inventory(page);
    const protectedItem = removeItem(panel, 'shirt');
    await expect(protectedItem).toBeVisible();
    await expect(protectedItem).toBeDisabled();
    await expect(protectedItem).toHaveAccessibleDescription('请先卸下该物品');
    if (isMobile) {
      const box = (await protectedItem.boundingBox())!;
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      await expect(protectedItem.getByText('请先卸下该物品')).toBeVisible();
    }
    await panel.getByRole('button', { name: '衣物穿戴，50种物品', exact: true }).click();
    const itemButton = removeItem(panel, 'stock-16');
    const itemScroll = panel.locator(isMobile ? '.modal-body' : '.inv-mid');
    const itemTop = await scrollAtTarget(itemButton, itemScroll);
    await expectTouchTarget(itemButton);
    await press(itemButton, isMobile);
    const confirmation = page.getByRole('dialog', { name: '删除「备用上衣 16」？', exact: true });
    await expect(confirmation).toBeVisible();
    await expect(panel.locator('[data-item-id="stock-16"]')).toHaveAttribute('aria-pressed', 'false');
    await press(confirmation.getByRole('button', { name: '取消', exact: true }), isMobile);
    expect(await saved(page)).toEqual(original);
    expect(await itemScroll.evaluate(el => el.scrollTop)).toBe(itemTop);
    await press(itemButton, isMobile);
    await press(confirmation.getByRole('button', { name: '确认删除', exact: true }), isMobile);
    await expect(confirmation).toBeHidden();
    await expect(removeItem(panel, 'stock-16')).toHaveCount(0);
    await expect(panel.getByRole('button', { name: '衣物穿戴，49种物品', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(panel.getByRole('button', { name: '全部，49种物品', exact: true })).toBeVisible();
    expect(await itemScroll.evaluate(el => el.scrollTop)).toBe(itemTop);
    await page.reload();
    const reopened = await inventory(page);
    await expect(reopened.getByRole('button', { name: '全部，49种物品', exact: true })).toBeVisible();
    const final = await saved(page);
    expect(final.state.items['stock-16'].ownerRef).toBeUndefined();
    expect(final.state.economy).toEqual(original.state.economy);
    expect(final.state.journal).toEqual(original.state.journal);
    expect(posts).toEqual([]);
  });

  test('从通讯录删除并保留滚动位置、聊天历史和存档 · ' + appearance, async ({ page, isMobile }) => {
    await seed(page, appearance);
    const posts = await blockPosts(page);
    const original = await saved(page);
    const phone = await contacts(page);
    for (const name of ['顾远', '沈言', '方宁']) {
      const target = phone.getByRole('button', { name: '删除联系人：' + name, exact: true });
      await expect(target).toBeDisabled();
      await expect(target).toHaveAccessibleDescription('重要联系人，不可删除');
    }
    const contactButton = phone.getByRole('button', { name: '删除联系人：测试联系人 12', exact: true });
    const contactScroll = phone.locator('.ph-scroll');
    const contactTop = await scrollAtTarget(contactButton, contactScroll);
    await expectTouchTarget(contactButton);
    await press(contactButton, isMobile);
    const confirmation = page.getByRole('dialog', { name: '删除「测试联系人 12」？', exact: true });
    await expect(confirmation).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(confirmation).toBeHidden();
    await expect(phone.getByRole('button', { name: '通讯录', exact: true })).toHaveAttribute('aria-pressed', 'true');
    expect((await saved(page)).state.phone).toEqual(original.state.phone);
    await press(contactButton, isMobile);
    await press(confirmation.getByRole('button', { name: '确认删除', exact: true }), isMobile);
    await expect(confirmation).toBeHidden();
    await expect(contactButton).toHaveCount(0);
    await expect(phone.getByRole('button', { name: '通讯录', exact: true })).toHaveAttribute('aria-pressed', 'true');
    expect(await contactScroll.evaluate(el => el.scrollTop)).toBe(contactTop);
    await expect(phone.getByRole('region', { name: '会话记录' })).toHaveCount(0);
    await expect(page.getByRole('dialog', { name: 'NPC', exact: true })).toHaveCount(0);

    const withHistory = phone.getByRole('button', { name: '删除联系人：许舟', exact: true });
    await press(withHistory, isMobile);
    const confirmWithHistory = page.getByRole('dialog', { name: '删除「许舟」？', exact: true });
    await press(confirmWithHistory.getByRole('button', { name: '确认删除', exact: true }), isMobile);
    await expect(confirmWithHistory).toBeHidden();
    await expect(withHistory).toHaveCount(0);
    await page.reload();
    const reopenedPhone = await contacts(page);
    await expect(reopenedPhone.getByRole('button', { name: '删除联系人：许舟', exact: true })).toHaveCount(0);
    await reopenedPhone.getByRole('button', { name: '聊天', exact: true }).click();
    await reopenedPhone.getByRole('button', { name: /许舟.*历史消息/ }).click();
    await expect(reopenedPhone.getByRole('region', { name: '会话记录' })).toContainText('历史消息：上衣已送到');
    const final = await saved(page);
    expect(final.state.npc).toEqual(original.state.npc);
    expect(final.state.journal).toEqual(original.state.journal);
    expect(final.state.phone.threads).toEqual(original.state.phone.threads);
    expect(posts).toEqual([]);
  });
}

test('跨标签工作流锁与过期确认均拒绝写入', async ({ page, context }) => {
  await seed(page, 'night');
  const other = await context.newPage();
  await other.goto(gameUrl);
  const panel = await inventory(page);
  const button = removeItem(panel, 'spare');
  const before = await saved(page);
  await other.evaluate(() => new Promise<void>(resolve => {
    void navigator.locks.request('heijin.turn:phone-fixture', async () => {
      await new Promise<void>(release => {
        window.addEventListener('release-test-stage', () => release(), { once: true });
        resolve();
      });
    });
  }));
  await button.click();
  const confirm = page.getByRole('dialog', { name: '删除「上衣」？', exact: true });
  await confirm.getByRole('button', { name: '确认删除', exact: true }).click();
  await expect(confirm.getByRole('alert')).toContainText('其他标签正在执行');
  expect(await saved(page)).toEqual(before);
  await confirm.getByRole('button', { name: '取消', exact: true }).click();
  await other.evaluate(() => window.dispatchEvent(new Event('release-test-stage')));
  await other.evaluate(() => navigator.locks.request('heijin.turn:phone-fixture', () => {}));

  await button.click();
  const otherPanel = await inventory(other);
  await removeItem(otherPanel, 'spare').click();
  await other.getByRole('dialog', { name: '删除「上衣」？', exact: true })
    .getByRole('button', { name: '确认删除', exact: true }).click();
  await expect(removeItem(otherPanel, 'spare')).toHaveCount(0);
  const committed = await saved(other);
  await confirm.getByRole('button', { name: '确认删除', exact: true }).click();
  await expect(confirm.getByRole('alert')).toContainText('存档已变化');
  expect(await saved(page)).toEqual(committed);
  await confirm.getByRole('button', { name: '取消', exact: true }).click();
  await expect(removeItem(panel, 'spare')).toHaveCount(0);
});
