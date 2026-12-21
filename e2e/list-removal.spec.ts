import type { Locator, Page } from '@playwright/test';
import { expect, test } from './helpers/test';
import { openWorldArchive } from './helpers/gameLayout';
import { closeNpcRoster, openNpcRoster } from './helpers/npcRoster';
import { replyToModelProbe } from './helpers/modelProbe';

test.use({ reducedMotion: 'reduce' });

const gameUrl = '/#game/phone-fixture';
async function seed(page: Page, appearance: 'day' | 'night', mode?: 'timeline' | 'npc-timeline' | 'pending') {
  await page.goto('/');
  await page.evaluate(async ({ appearance, mode }) => {
    const [{ SaveRepository }, { listRemovalGame, commitListRemovalTurn }, { createTurnDraft }, { defaultSettings, settingsKey }] =
      await Promise.all([
        import('/src/services/storage/saveRepository.ts' as string),
        import('/src/tests/fixtures/listRemoval.ts' as string),
        import('/src/domain/drafts.ts' as string),
        import('/src/ui/settings/model.ts' as string),
      ]);
    const settings = defaultSettings();
    settings.display.appearance = appearance;
    for (const summary of Object.values(settings.memory.summaries) as { automatic: boolean }[]) summary.automatic = false;
    if (mode === 'timeline' || mode === 'npc-timeline') {
      Object.assign(settings.runtime, { useEntityStage: false, useVariableStage: false, useWorldStage: false });
      settings.prompts.minNarrativeChars = 5;
      settings.prompts.actionOptions = false;
      const [{ defaultAiConfig, newChannel, saveAiConfig }, { CredentialVault }] = await Promise.all([
        import('/src/services/ai/configuration.ts' as string), import('/src/services/ai/credentials.ts' as string),
      ]);
      const config = defaultAiConfig(), channel = newChannel();
      channel.baseUrl = 'https://list-undo.mock.invalid/v1';
      config.channels = [channel];
      config.routes.story = { channelId: channel.id, modelId: 'story' };
      saveAiConfig(localStorage, config);
      new CredentialVault(sessionStorage, localStorage).set(channel.id, 'mock-story-key');
    }
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    const state = listRemovalGame(mode !== 'npc-timeline');
    if (mode === 'npc-timeline') state.npc.hidden.onScene = false;
    if (mode === 'timeline' || mode === 'npc-timeline') state.saveId = 'save-a';
    const draft = createTurnDraft(state.saveId, state.revision, 'await-list-removal', 'regular', '');
    const repo = await SaveRepository.open();
    try {
      await repo.importBackup({ state, draft }, (await repo.compareBackup({ state, draft })).confirmation);
      if (mode === 'timeline' || mode === 'npc-timeline') await commitListRemovalTurn(repo);
      if (mode === 'pending') {
        const live = await repo.loadGame(state.saveId);
        await repo.appendPhoneExchange(live.state, live.draft, live.instance ?? null, {
          id: crypto.randomUUID(), baseTurnId: 'evening', at: live.state.worldClock, text: '待结算消息',
          reply: { npcId: 'colleague', status: 'unread' },
        }, new AbortController().signal);
      }
    } finally { repo.close(); }
  }, { appearance, mode });
  await page.goto(mode === 'timeline' || mode === 'npc-timeline' ? '/#game/save-a' : gameUrl);
  await page.reload();
}
async function saved(page: Page, saveId = 'phone-fixture') {
  return page.evaluate(async saveId => {
    const { SaveRepository } = await import('/src/services/storage/saveRepository.ts' as string);
    const repo = await SaveRepository.open();
    try { return await repo.loadGame(saveId); } finally { repo.close(); }
  }, saveId);
}
async function inventory(page: Page) {
  await expect(page.locator('.game-layout')).toBeVisible();
  await openWorldArchive(page);
  await page.getByRole('navigation', { name: '世界资料分类', exact: true })
    .getByRole('button', { name: '物品栏', exact: true }).click();
  return page.getByRole('dialog', { name: '物品栏', exact: true });
}
async function openMessages(page: Page) {
  const phone = page.getByRole('dialog', { name: '林舟的手机 · 游戏内' });
  await page.locator('[data-phone-entry]:visible').click();
  await expect(phone).toBeVisible();
  const unlock = phone.getByRole('button', { name: '点按进入' });
  if (await unlock.isVisible()) await unlock.click();
  await phone.getByRole('button', { name: /^信息(?: \d+ 条未读)?$/ }).click();
  return phone;
}
function contactRow(phone: Locator, name: string) {
  return phone.locator('.ph-chat-row').filter({ has: phone.page().getByText(name, { exact: true }) });
}
async function contactRemoval(phone: Locator, name: string, mobile: boolean) {
  await press(contactRow(phone, name), mobile);
  await press(phone.getByRole('button', { name: '更多操作', exact: true }), mobile);
  return phone.getByRole('button', { name: '删除联系人', exact: true });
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
    expect(final.state.items).not.toHaveProperty('stock-16');
    expect(final.state.economy).toEqual(original.state.economy);
    expect(final.state.journal).toEqual(original.state.journal);
    expect(posts).toEqual([]);
  });

  test('从会话删除联系人、会话及排期，保留列表滚动位置和人物档案 · ' + appearance, async ({ page, isMobile }) => {
    await seed(page, appearance);
    const posts = await blockPosts(page);
    const original = await saved(page);
    const phone = await openMessages(page);
    const back = phone.getByRole('button', { name: '返回上一页', exact: true });
    const more = phone.getByRole('button', { name: '更多操作', exact: true });
    for (const name of ['顾远', '沈言', '方宁']) {
      const target = await contactRemoval(phone, name, isMobile);
      await expect(target).toBeDisabled();
      await expect(target).toHaveAccessibleDescription('重要联系人，不可删除');
      await page.keyboard.press('Escape');
      await expect(target).toHaveCount(0);
      await expect(more).toBeFocused();
      await back.click();
    }
    const contact = contactRow(phone, '测试联系人 12');
    const contactScroll = phone.locator('.ph-scroll');
    const contactTop = await scrollAtTarget(contact, contactScroll);
    const contactButton = await contactRemoval(phone, '测试联系人 12', isMobile);
    await expectTouchTarget(more);
    await expectTouchTarget(contactButton);
    await phone.getByRole('heading', { name: /^测试联系人 12/ }).click();
    await expect(contactButton).toHaveCount(0);
    await expect(more).toBeFocused();
    await press(more, isMobile);
    await press(contactButton, isMobile);
    const confirmation = page.getByRole('dialog', { name: '删除「测试联系人 12」？', exact: true });
    await expect(confirmation).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(confirmation).toBeHidden();
    await expect(more).toBeFocused();
    expect((await saved(page)).state.phone).toEqual(original.state.phone);
    await press(more, isMobile);
    await press(contactButton, isMobile);
    await press(confirmation.getByRole('button', { name: '确认删除', exact: true }), isMobile);
    await expect(confirmation).toBeHidden();
    await expect(contact).toHaveCount(0);
    await expect(phone.getByRole('heading', { name: '信息', exact: true })).toBeVisible();
    expect(await contactScroll.evaluate(el => el.scrollTop)).toBe(contactTop);
    await expect(phone.getByRole('region', { name: '会话记录' })).toHaveCount(0);
    await expect(page.getByRole('dialog', { name: 'NPC', exact: true })).toHaveCount(0);

    const conversation = contactRow(phone, '许舟');
    await press(conversation, isMobile);
    await expect(phone.getByRole('region', { name: '会话记录' })).toContainText('历史消息：上衣已送到');
    await phone.getByRole('textbox', { name: '私聊消息' }).fill('请清除这条未发送内容');
    await press(more, isMobile);
    await press(phone.getByRole('button', { name: '删除联系人', exact: true }), isMobile);
    const confirmWithHistory = page.getByRole('dialog', { name: '删除「许舟」？', exact: true });
    await press(confirmWithHistory.getByRole('button', { name: '确认删除', exact: true }), isMobile);
    await expect(confirmWithHistory).toBeHidden();
    await expect(conversation).toHaveCount(0);
    await expect(phone.getByRole('heading', { name: '信息', exact: true })).toBeVisible();
    await expect(phone.locator('.ph-chat-row .ph-preview')).not.toContainText(['历史消息：上衣已送到']);
    await phone.getByRole('button', { name: '新建群聊', exact: true }).click();
    const group = phone.getByRole('dialog', { name: '新建群聊', exact: true });
    await expect(group.getByRole('checkbox', { name: '许舟', exact: true })).toHaveCount(0);
    await expect(group.getByRole('checkbox', { name: '方宁', exact: true })).toBeEnabled();
    await group.getByRole('button', { name: '关闭群聊邀请' }).click();

    const final = await saved(page);
    const expectedNpc = structuredClone(original.state.npc);
    delete expectedNpc.colleague.phoneContact;
    delete expectedNpc['peer-12'].phoneContact;
    expect(final.state.npc).toEqual(expectedNpc);
    expect(final.state.journal).toEqual(original.state.journal);
    expect(final.state.phone.threads).toEqual({});
    expect(final.state.phone.scheduled).toEqual([]);
    expect(final.state.contactNpcIds).not.toContain('colleague');

    // Reacquire a number without remounting the UI so an unsent-text leak is observable.
    await page.evaluate(async () => {
      const { SaveRepository } = await import('/src/services/storage/saveRepository.ts' as string);
      const repo = await SaveRepository.open();
      try {
        const current = await repo.loadVariableSnapshot('phone-fixture');
        const state = structuredClone(current.state);
        state.npc.colleague.phoneContact = { status: 'known', note: '重新取得号码' };
        await repo.savePlayerVariables(current, state);
      } finally { repo.close(); }
      window.dispatchEvent(new Event('focus'));
    });
    await press(conversation, isMobile);
    await expect(phone.getByRole('textbox', { name: '私聊消息' })).toHaveValue('');
    await expect(phone.getByRole('region', { name: '会话记录' })).toContainText('暂无消息');
    await page.reload();
    const reopened = await openMessages(page);
    await expect(reopened.getByRole('button', { name: '打开与许舟的会话', exact: true })).toBeVisible();
    await expect(contactRow(reopened, '许舟')).toContainText('已添加联系人');
    await expect(reopened.getByRole('button', { name: /许舟.*历史消息/ })).toHaveCount(0);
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

test('待结算私聊阻止联系人删除，提示先处理待结算操作', async ({ page, isMobile }) => {
  await seed(page, 'night', 'pending');
  const before = await saved(page);
  const phone = await openMessages(page);
  const target = await contactRemoval(phone, '许舟', isMobile);
  await expect(target).toBeDisabled();
  await expect(target).toHaveAccessibleDescription('该联系人有待结算聊天，请先完成或取消相关操作。');
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  if (isMobile) await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  else await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(target.getByText('该联系人有待结算聊天，请先完成或取消相关操作。')).toBeVisible();
  expect(await saved(page)).toEqual(before);
});

test('从私聊菜单查看人物档案并恢复焦点，待结算操作原样保留', { tag: '@core' }, async ({ page, isMobile }) => {
  await seed(page, 'night', 'pending');
  const posts = await blockPosts(page);
  const before = await saved(page);
  const phone = await openMessages(page);
  const entry = page.locator('[data-phone-entry]:visible');
  const more = phone.getByRole('button', { name: '更多操作', exact: true });
  const profile = phone.getByRole('button', { name: '查看人物档案', exact: true });
  const remove = await contactRemoval(phone, '许舟', isMobile);
  await expect(profile).toBeFocused();
  await expectTouchTarget(profile);
  await expect(remove).toBeDisabled();
  await expect(remove).toHaveAccessibleDescription('该联系人有待结算聊天，请先完成或取消相关操作。');
  await page.keyboard.press('Escape');
  await expect(profile).toHaveCount(0);
  await expect(more).toBeFocused();

  await press(more, isMobile);
  await expect(profile).toBeFocused();
  if (isMobile) await profile.tap();
  else await page.keyboard.press('Enter');
  await expect(phone).toBeHidden();
  const archive = page.getByRole('dialog', { name: 'NPC', exact: true });
  const detail = archive.getByRole('region', { name: '人物详情', exact: true });
  await expect(detail.getByRole('heading', { name: '许舟', exact: true })).toBeVisible();
  await closeNpcRoster(page);
  await expect(archive).toBeHidden();
  await expect(entry).toBeFocused();
  await openMessages(page);
  await press(contactRow(phone, '许舟'), isMobile);
  await expect(phone.getByRole('region', { name: '会话记录' })).toContainText('待结算消息');
  await press(phone.getByRole('button', { name: '返回上一页', exact: true }), isMobile);
  await expect(phone.getByRole('heading', { name: '信息', exact: true })).toBeVisible();
  expect(await saved(page)).toEqual(before);
  expect(posts).toEqual([]);
});

test('连续删除、多次撤回、刷新及重新生成读取目标回合的快照', async ({ page, isMobile }) => {
  await seed(page, 'night', 'timeline');
  const before = (await saved(page, 'save-a')).state;
  const posts = await blockPosts(page);
  async function remove(button: Locator, name: string) {
    await press(button, isMobile);
    const dialog = page.getByRole('dialog', { name: '删除「' + name + '」？', exact: true });
    await press(dialog.getByRole('button', { name: '确认删除', exact: true }), isMobile);
    await expect(dialog).toBeHidden();
  }

  const panel = await inventory(page);
  await remove(removeItem(panel, 'spare'), '上衣');
  await remove(removeItem(panel, 'stock-0'), '备用上衣 0');
  await panel.getByRole('button', { name: '关闭资料界面' }).click();
  const phone = await openMessages(page);
  await remove(await contactRemoval(phone, '许舟', isMobile), '许舟');
  await remove(await contactRemoval(phone, '测试联系人 0', isMobile), '测试联系人 0');
  const removed = (await saved(page, 'save-a')).state;
  expect(removed.items).not.toHaveProperty('spare');
  expect(removed.items).not.toHaveProperty('stock-0');
  expect(removed.npc.colleague.phoneContact).toBeUndefined();
  expect(removed.npc['peer-0'].phoneContact).toBeUndefined();
  expect(removed.phone.threads.colleague).toBeUndefined();
  expect(removed.phone.scheduled).toEqual([]);

  await page.evaluate(async () => {
    const [{ SaveRepository }, { commitListRemovalTurn }] = await Promise.all([
      import('/src/services/storage/saveRepository.ts' as string), import('/src/tests/fixtures/listRemoval.ts' as string),
    ]);
    const repo = await SaveRepository.open();
    try { await commitListRemovalTurn(repo); await commitListRemovalTurn(repo); }
    finally { repo.close(); }
  });
  await page.reload();

  for (const [count, expected] of [[3, removed], [2, removed], [1, before]] as const) {
    await page.getByRole('button', { name: `撤回（${count}）`, exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '撤回上一回合', exact: true });
    await dialog.getByRole('button', { name: '确认撤回', exact: true }).click();
    await expect(dialog).toBeHidden();
    await page.reload();
    const actual = (await saved(page, 'save-a')).state;
    expect(actual.items).toEqual(expected.items);
    expect(actual.contactNpcIds).toEqual(expected.contactNpcIds);
    expect(actual.npc).toEqual(expected.npc);
    expect(actual.phone).toEqual(expected.phone);
  }
  expect(posts).toEqual([]);

  const storyContexts: Record<string, unknown>[] = [];
  await page.route('https://list-undo.mock.invalid/**', async route => {
    if (await replyToModelProbe(route)) return;
    const request = route.request().postDataJSON();
    for (const { content } of request.messages) {
      const blocks = typeof content === 'string' ? content.matchAll(/<[A-Z_]+>\n(\{[^\n]+\})\n<\/[A-Z_]+>/g) : [];
      for (const block of blocks) storyContexts.push(JSON.parse(block[1]));
    }
    const text = '<thinking>继续日常。</thinking><正文>【旁白】林舟与许舟商量备用上衣，随后照常回家。</正文><短期记忆>讨论备用上衣。</短期记忆><变量规划>[]</变量规划>';
    await route.fulfill({ contentType: 'text/event-stream',
      body: `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n` });
  });
  await page.getByRole('textbox', { name: '你的行动', exact: true }).fill('与许舟商量备用上衣');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await expect.poll(() => storyContexts.find(block => block.SAVE_STATE)).toMatchObject({
    SAVE_STATE: {
      items: { spare: before.items.spare, 'stock-0': before.items['stock-0'] },
      npc: { colleague: { phoneContact: before.npc.colleague.phoneContact } },
    },
    PHONE_STORY: { threads: [{ npcId: 'colleague', recent: [{ id: 'old-message' }] }] },
  });
  await expect.poll(async () => (await saved(page, 'save-a')).state.turnNumber).toBe(2);
  const regenerated = (await saved(page, 'save-a')).state;
  expect(regenerated.items).toEqual(before.items);
  expect(regenerated.phone).toEqual(before.phone);
  expect(posts).toEqual([]);
});

test('另一标签删除联系人后，已打开的旧会话失去发送入口', async ({ page, context }) => {
  await seed(page, 'night');
  const posts = await blockPosts(page);
  const firstPhone = await openMessages(page);
  await contactRow(firstPhone, '许舟').click();
  await firstPhone.getByRole('textbox', { name: '私聊消息' }).fill('另一标签有一条未发送内容');
  const other = await context.newPage();
  await other.goto(gameUrl);
  const otherPhone = await openMessages(other);
  await (await contactRemoval(otherPhone, '许舟', false)).click();
  const dialog = other.getByRole('dialog', { name: '删除「许舟」？', exact: true });
  await dialog.getByRole('button', { name: '确认删除', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(firstPhone.getByText('未添加联系人，不能发送', { exact: true })).toBeVisible();
  await expect(firstPhone.getByRole('textbox', { name: '私聊消息' })).toHaveCount(0);
  await expect(firstPhone.getByRole('button', { name: '更多操作' })).toHaveCount(0);
  await expect(firstPhone.getByRole('region', { name: '会话记录' })).toContainText('暂无消息');
  expect((await saved(page)).state.phone.threads.colleague).toBeUndefined();
  expect(posts).toEqual([]);
});

test('人物名录保护在场、创角同伴、系统绑定及待结算人物，撤回恢复已删除档案', { tag: '@core' }, async ({ page, isMobile }) => {
  await page.goto('/');
  const undoTarget = await page.evaluate(async () => {
    const [
      { SaveRepository }, { npcRemovalGame }, { commitListRemovalTurn }, { createTurnDraft },
      { createSystemConfig, initializeSystem },
    ] = await Promise.all([
      import('/src/services/storage/saveRepository.ts' as string), import('/src/tests/fixtures/npcRemoval.ts' as string),
      import('/src/tests/fixtures/listRemoval.ts' as string), import('/src/domain/drafts.ts' as string),
      import('/src/domain/systemFlow/templates.ts' as string),
    ]);
    const state = npcRemovalGame();
    state.npc.hidden.onScene = false;
    state.npc.partner.onScene = false;
    state.system = initializeSystem(createSystemConfig('doll'));
    state.system.specialFeatures.doll.npcId = 'hidden';
    const draft = createTurnDraft(state.saveId, state.revision, 'npc-directory-start', 'regular', '');
    const repo = await SaveRepository.open();
    try {
      const backup = { state, draft };
      await repo.importBackup(backup, (await repo.compareBackup(backup)).confirmation);
      await commitListRemovalTurn(repo);
      const live = await repo.loadGame(state.saveId);
      await repo.appendPhoneExchange(live.state, live.draft, live.instance ?? null, {
        id: crypto.randomUUID(), baseTurnId: live.state.journal.at(-1).turnId, at: live.state.worldClock, text: '待结算消息',
        reply: { npcId: 'partner', status: 'unread' },
      }, new AbortController().signal);
      return state;
    } finally { repo.close(); }
  });
  await page.goto('/#game/save-a');
  const posts: string[] = [];
  page.on('request', request => { if (request.method() === 'POST') posts.push(request.url()); });
  const before = await saved(page, 'save-a');
  const panel = await openNpcRoster(page);
  const directory = panel.getByRole('list', { name: '人物名录' });
  const remove = (name: string) => directory.getByRole('button', { name: '删除人物：' + name, exact: true });
  for (const [name, reason] of [
    ['沈言', '人物当前在场，离场后才能删除。'], ['顾远', '创角同伴不可删除。'],
    ['程望', '系统绑定人物不可删除。'], ['方宁', '此人物涉及待结算操作，请先完成或取消相关操作。'],
  ]) {
    await expect(remove(name)).toBeDisabled();
    await expect(remove(name)).toHaveAccessibleDescription(reason);
  }

  const button = remove('许舟');
  await expectTouchTarget(button);
  const confirmation = page.getByRole('dialog', { name: '删除「许舟」？', exact: true });
  await press(button, isMobile);
  await press(confirmation.getByRole('button', { name: '取消', exact: true }), isMobile);
  expect(await saved(page, 'save-a')).toEqual(before);
  await press(button, isMobile);
  await press(confirmation.getByRole('button', { name: '确认删除', exact: true }), isMobile);
  await expect(confirmation).toBeHidden();
  await expect(panel).toBeVisible();
  await expect(button).toHaveCount(0);
  await expect(directory.getByRole('button', { name: '查看人物：方宁', exact: true })).toBeVisible();
  const after = await saved(page, 'save-a');
  expect(after.state.npc.colleague).toBeUndefined();
  expect(after.state.tasks.delivery.actorRef).toBeUndefined();
  expect(after.state.events.handoff.actorRefs).toEqual([]);
  expect(after.state.phone.threads.colleague).toBeUndefined();
  expect(after.state.memories.formerNpcMemories).toMatchObject([{ name: '许舟' }]);
  expect(after.draft.phonePending).toEqual(before.draft.phonePending);

  await page.reload();
  await openNpcRoster(page);
  await expect(button).toHaveCount(0);
  await closeNpcRoster(page);
  await page.getByRole('button', { name: '撤回（1）', exact: true }).click();
  const undo = page.getByRole('dialog', { name: '撤回上一回合', exact: true });
  await press(undo.getByRole('button', { name: '确认撤回', exact: true }), isMobile);
  await expect(undo).toBeHidden();
  const restored = (await saved(page, 'save-a')).state;
  await openNpcRoster(page);
  await expect(button).toBeEnabled();
  for (const key of ['npc', 'phone', 'memories', 'tasks', 'events', 'organizations'] as const)
    expect(restored[key], key).toEqual(undoTarget[key]);
  expect(posts).toEqual([]);
});

test('地图删除地点、显示子地点变动并撤回恢复所有引用', { tag: '@core' }, async ({ page, isMobile }) => {
  await page.goto('/');
  const undoTarget = await page.evaluate(async () => {
    const [
      { SaveRepository }, { locationRemovalGame }, { commitListRemovalTurn }, { createTurnDraft },
    ] = await Promise.all([
      import('/src/services/storage/saveRepository.ts' as string), import('/src/tests/fixtures/locationRemoval.ts' as string),
      import('/src/tests/fixtures/listRemoval.ts' as string), import('/src/domain/drafts.ts' as string),
    ]);
    const state = locationRemovalGame();
    const draft = createTurnDraft(state.saveId, state.revision, 'map-removal-start', 'regular', '');
    const repo = await SaveRepository.open();
    try {
      const backup = { state, draft };
      await repo.importBackup(backup, (await repo.compareBackup(backup)).confirmation);
      await commitListRemovalTurn(repo);
      return state;
    } finally { repo.close(); }
  });
  const posts = await blockPosts(page);
  await page.goto('/#game/save-a');
  const before = await saved(page, 'save-a');
  const map = page.getByRole('dialog', { name: '地图', exact: true });
  async function openMap() {
    await expect(page.locator('.game-layout')).toBeVisible();
    await openWorldArchive(page);
    await page.getByRole('complementary', { name: '世界资料' }).getByRole('button', { name: '地图', exact: true }).click();
    await expect(map).toBeVisible();
  }
  const search = map.getByRole('textbox', { name: '搜索地点' });
  const remove = (name: string) => map.getByRole('button', { name: '删除地点：' + name, exact: true });
  await openMap();
  for (const [name, reason] of [
    ['书房', '主角当前所在地点不可删除。'], ['重庆', '主角所在地点的上级地点不可删除。'],
    ['签到大厅', '此地点涉及待结算操作，请先完成或取消相关操作。'],
  ]) {
    await search.fill(name);
    await expect(remove(name)).toBeDisabled();
    await expect(remove(name)).toHaveAccessibleDescription(reason);
  }

  const detail = map.getByRole('region', { name: '地点详情', exact: true });
  for (const [name, child, moveMessage] of [
    ['废弃车站', '', ''],
    ['旧院', '院内小屋', '以下直接下级将移至「重庆」：'],
    ['旧村', '村口房屋', '以下直接下级将成为顶层地点：'],
  ]) {
    await search.fill(name);
    const button = remove(name);
    await expectTouchTarget(button);
    const dialog = page.getByRole('dialog', { name: '删除「' + name + '」？', exact: true });
    await press(button, isMobile);
    await expect(dialog).toBeVisible();
    if (child) {
      await expect(dialog.getByRole('list', { name: '受影响的下级地点' })).toHaveText(child);
      await expect(dialog.getByText(moveMessage, { exact: true })).toBeVisible();
    } else {
      await press(dialog.getByRole('button', { name: '取消', exact: true }), isMobile);
      expect(await saved(page, 'save-a')).toEqual(before);
      await press(button, isMobile);
    }
    await press(dialog.getByRole('button', { name: '确认删除', exact: true }), isMobile);
    await expect(dialog).toBeHidden();
    await expect(remove(name)).toHaveCount(0);
    await expect(detail.getByRole('heading', { name: '书房', exact: true })).toBeVisible();
  }
  const after = await saved(page, 'save-a');
  expect(after.state.locations['yard-room'].parentId).toBe('chongqing');
  expect(after.state.locations['village-room'].parentId).toBeUndefined();
  expect(after.state.npc.colleague.locationId).toBeUndefined();
  expect(after.state.npc.colleague.onScene).toBe(false);
  expect(after.state.events.visit).toMatchObject({ locationText: '郊外（旧村）' });
  expect(after.state.events.visit.locationId).toBeUndefined();
  await page.reload();
  await openMap();
  expect(await saved(page, 'save-a')).toEqual(after);
  await search.fill('旧村');
  await expect(remove('旧村')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(map).toBeHidden();
  await page.evaluate(async () => {
    const [{ SaveRepository }, { commitListRemovalTurn }] = await Promise.all([
      import('/src/services/storage/saveRepository.ts' as string), import('/src/tests/fixtures/listRemoval.ts' as string),
    ]);
    const repo = await SaveRepository.open();
    try { await commitListRemovalTurn(repo); } finally { repo.close(); }
  });
  await page.reload();
  expect((await saved(page, 'save-a')).state.turnNumber).toBe(after.state.turnNumber + 1);
  for (const count of [2, 1]) {
    await page.getByRole('button', { name: `撤回（${count}）`, exact: true }).click();
    const undo = page.getByRole('dialog', { name: '撤回上一回合', exact: true });
    await press(undo.getByRole('button', { name: '确认撤回', exact: true }), isMobile);
    await expect(undo).toBeHidden();
    if (count === 2) expect((await saved(page, 'save-a')).state.locations).toEqual(after.state.locations);
  }
  const restored = (await saved(page, 'save-a')).state;
  for (const key of ['locations', 'npc', 'items', 'economy', 'organizations', 'events', 'retiredEvents',
    'tasks', 'timeline', 'journal', 'system'] as const) expect(restored[key], key).toEqual(undoTarget[key]);
  await openMap();
  await search.fill('旧村');
  await expect(remove('旧村')).toBeEnabled();
  expect(posts).toEqual([]);
});

test('连续删除两名 NPC 后刷新并撤回两次，重新生成读取恢复的人物', { tag: '@core' }, async ({ page, isMobile }) => {
  await seed(page, 'night', 'npc-timeline');
  const requests: string[] = [];
  page.on('request', request => { if (request.method() === 'POST') requests.push(request.url()); });
  const before = (await saved(page, 'save-a')).state;
  const panel = await openNpcRoster(page);
  const directory = panel.getByRole('list', { name: '人物名录' });
  for (const name of ['许舟', '程望']) {
    const button = directory.getByRole('button', { name: '删除人物：' + name, exact: true });
    await press(button, isMobile);
    const dialog = page.getByRole('dialog', { name: '删除「' + name + '」？', exact: true });
    await press(dialog.getByRole('button', { name: '确认删除', exact: true }), isMobile);
    await expect(button).toHaveCount(0);
  }
  const removed = (await saved(page, 'save-a')).state;
  expect(removed.npc.colleague).toBeUndefined();
  expect(removed.npc.hidden).toBeUndefined();
  expect(removed.tasks.delivery).toMatchObject({ status: 'cancelled', linkedEventId: 'handoff' });

  await page.evaluate(async () => {
    const [{ SaveRepository }, { commitListRemovalTurn }] = await Promise.all([
      import('/src/services/storage/saveRepository.ts' as string), import('/src/tests/fixtures/listRemoval.ts' as string),
    ]);
    const repo = await SaveRepository.open();
    try { await commitListRemovalTurn(repo); } finally { repo.close(); }
  });
  await page.reload();
  expect((await saved(page, 'save-a')).state.npc).toEqual(removed.npc);

  for (const [count, expected] of [[2, removed], [1, before]] as const) {
    await page.getByRole('button', { name: `撤回（${count}）`, exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '撤回上一回合', exact: true });
    await press(dialog.getByRole('button', { name: '确认撤回', exact: true }), isMobile);
    await expect(dialog).toBeHidden();
    const actual = (await saved(page, 'save-a')).state;
    for (const key of ['npc', 'phone', 'tasks', 'events', 'organizations'] as const)
      expect(actual[key], key).toEqual(expected[key]);
  }
  expect(requests).toEqual([]);

  const contexts: Record<string, unknown>[] = [];
  await page.route('https://list-undo.mock.invalid/**', async route => {
    if (await replyToModelProbe(route)) return;
    for (const { content } of route.request().postDataJSON().messages) {
      const blocks = typeof content === 'string' ? content.matchAll(/<[A-Z_]+>\n(\{[^\n]+\})\n<\/[A-Z_]+>/g) : [];
      for (const block of blocks) contexts.push(JSON.parse(block[1]));
    }
    const text = '<thinking>继续日常。</thinking><正文>【旁白】林舟与许舟、程望再次核对交接事项。</正文><短期记忆>已确认交接安排。</短期记忆><变量规划>[]</变量规划>';
    await route.fulfill({ contentType: 'text/event-stream',
      body: `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n` });
  });
  await page.getByRole('textbox', { name: '你的行动', exact: true }).fill('与许舟和程望核对交接事项');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await expect.poll(() => contexts.find(block => block.SAVE_STATE)).toMatchObject({
    SAVE_STATE: { npc: { colleague: { id: 'colleague' }, hidden: { id: 'hidden' } } },
  });
  await expect.poll(async () => (await saved(page, 'save-a')).state.turnNumber).toBe(2);
  expect(requests).toHaveLength(1);
});
