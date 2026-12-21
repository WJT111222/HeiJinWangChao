import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './helpers/test';

async function gameSnapshot(page: Page) {
  return page.evaluate(async () => {
    const { SaveRepository } = await import('/src/services/storage/saveRepository.ts' as string);
    const repo = await SaveRepository.open();
    try {
      return await repo.loadGame('phone-fixture');
    } finally {
      repo.close();
    }
  });
}

for (const appearance of ['night', 'day'] as const) {
  test('只读手机与档案、提醒、草稿隔离 · ' + appearance, async ({ page, context }, info) => {
    const posts: string[] = [];
    await context.route('**/*', (route) => {
      if (route.request().method() === 'POST') {
        posts.push(route.request().url());
        return route.abort();
      }
      return route.continue();
    });
    await page.goto('/');
    await page.evaluate(async (mode) => {
      const paths = [
        '/src/services/storage/saveRepository.ts',
        '/src/tests/fixtures/phone.ts',
        '/src/ui/settings/model.ts',
        '/src/domain/drafts.ts',
      ];
      const [{ SaveRepository }, { phoneGame }, { settingsKey, defaultSettings }, { createTurnDraft }] =
        await Promise.all(paths.map((p) => import(p)));
      const settings = defaultSettings();
      settings.display.appearance = mode;
      for (const s of Object.values(settings.memory.summaries) as { automatic: boolean }[])
        s.automatic = false;
      localStorage.setItem(settingsKey, JSON.stringify(settings));
      const state = phoneGame(),
        draft = createTurnDraft(state.saveId, state.revision, 'next-turn', 'regular', '在江边休息');
      const repo = await SaveRepository.open();
      try {
        await repo.importBackup({ state, draft }, (await repo.compareBackup({ state, draft })).confirmation);
      } finally {
        repo.close();
      }
    }, appearance);
    await page.goto('/#game/phone-fixture');
    await page.reload();
    const entry = page.locator('[data-phone-entry]:visible'),
      phone = page.getByRole('dialog', { name: '林舟的手机 · 游戏内' });
    const capture = async (screen: string) => {
      const directory = process.env.PHONE_SCREENSHOTS;
      if (directory)
        await page.screenshot({
          path: join(directory, info.project.name + '-' + appearance + '-' + screen + '.jpg'),
          quality: 84,
          animations: 'disabled',
        });
    };
    await expect(entry).toBeVisible();
    const initial = await gameSnapshot(page);
    expect(initial.draft?.userInput).toBe('在江边休息');
    await expect(entry).toContainText('1');
    await entry.click();
    const mobile = info.project.name === 'mobile';
    await expect(phone).toBeVisible();
    expect(await phone.evaluate((el) => el.matches(':modal'))).toBe(mobile);
    if (mobile) {
      await expect(phone.getByRole('button', { name: '返回游戏' })).toBeVisible();
      expect((await phone.boundingBox())!.width).toBe(page.viewportSize()!.width);
    } else {
      expect((await phone.boundingBox())!.width).toBeLessThan(400);
      await expect(page.getByTestId('story-reader')).toBeVisible();
    }
    await expect(phone.getByRole('heading', { name: '21:40' })).toBeVisible();
    await expect(phone.getByRole('button', { name: /3 天后到期/ })).toBeVisible();
    await capture('lock');
    await phone.getByRole('button', { name: '点按进入' }).click();
    await expect(phone.getByRole('button', { name: '小黑书' })).toBeEnabled();
    await expect(phone.getByRole('button', { name: '日程' })).toBeDisabled();
    await capture('home');
    await phone.getByRole('button', { name: /^通知/ }).click();
    await expect(phone.getByRole('heading', { name: '本回合' })).toBeVisible();
    await capture('notifications');
    const other = appearance === 'day' ? await context.newPage() : undefined;
    if (other) {
      await other.goto('/#game/phone-fixture');
      await expect(other.locator('[data-phone-entry]:visible .ph-badge')).toHaveText('1');
    }
    await phone.getByRole('button', { name: /3 天后到期/ }).click();
    if (other) {
      await expect(other.locator('[data-phone-entry]:visible .ph-badge')).toHaveCount(0);
      await other.close();
      await page.bringToFront();
    }
    await expect(phone.locator('[data-highlighted]')).toContainText('城市银行');
    await expect(phone.getByRole('heading', { level: 4 })).toHaveText([
      '存款',
      '贷款',
      '房产',
      '车辆',
      '其他资产',
      '待收收入',
    ]);
    await expect(phone.getByText('¥86,420.35')).toBeVisible();
    await capture('assets');
    await phone.getByRole('button', { name: /查看房贷/ }).click();
    await expect(phone.locator('[data-highlighted]')).toBeFocused();
    await phone.getByRole('button', { name: '回到行动框' }).click();
    await expect(page.locator('#player-input')).toBeFocused();
    await expect(entry.locator('.ph-badge')).toHaveCount(0);
    await entry.click();
    await expect(phone.getByRole('heading', { name: '手机主屏' })).toBeAttached();
    if (mobile) await phone.getByRole('button', { name: '返回游戏' }).click();
    else await page.keyboard.press('Escape');
    await expect(entry).toBeFocused();
    await entry.click();
    await phone.getByRole('button', { name: '信息' }).click();
    await expect(phone.locator('.ph-chat-row .ph-chat-body > b')).toHaveText(['程望', '方宁', '顾远', '林安', '许舟']);
    await expect(phone.getByText('联系方式失效')).toBeVisible();
    await expect(phone.getByRole('button', { name: /查看.*档案|删除联系人|通讯录|聊天|朋友圈|小黑书/ })).toHaveCount(0);
    await capture('contacts');
    await phone.getByRole('button', { name: '打开与顾远的会话' }).click();
    await expect(phone.getByRole('heading', { name: /^顾远/ })).toBeVisible();
    await expect(phone.getByRole('region', { name: '会话记录' })).toContainText('暂无消息');
    await expect(phone.getByRole('button', { name: '更多操作' })).toBeVisible();
    expect(await gameSnapshot(page)).toEqual(initial);
    expect(posts).toEqual([]);
  });
}

test('信息页先按时间合并待结算私聊、私聊和群聊，再按姓名列出联系人', async ({ page, context }) => {
  const posts: string[] = [];
  await context.route('**/*', route => {
    if (route.request().method() !== 'POST') return route.continue();
    posts.push(route.request().url());
    return route.abort();
  });
  await page.goto('/');
  await page.evaluate(async () => {
    const [{ SaveRepository }, { phoneGame }, { createTurnDraft }, { recordPhone }, { appendGroup }] =
      await Promise.all([
        '/src/services/storage/saveRepository.ts', '/src/tests/fixtures/phone.ts', '/src/domain/drafts.ts',
        '/src/domain/phone.ts', '/src/domain/phoneGroup.ts',
      ].map(path => import(path)));
    const state = phoneGame();
    recordPhone(state, 'colleague', { messageId: 'old-chat', sender: 'npc', medium: 'text',
      at: '2026-10-18T21:22:00+08:00', text: '旧约定' }, 'evening', false);
    recordPhone(state, 'hidden', { messageId: 'new-chat', sender: 'npc', medium: 'text',
      at: '2026-10-18T21:38:00+08:00', text: '我到了' }, 'evening', false);
    const groupId = crypto.randomUUID();
    appendGroup(state.phone.groups ??= {}, {
      id: groupId, kind: 'group', groupId, at: '2026-10-18T21:30:00+08:00', baseTurnId: 'evening',
      action: { type: 'create', name: '江边工作群', category: '工作', invitees: ['partner', 'colleague'] },
      audience: ['partner', 'colleague'], outcomes: [
        { npcId: 'partner', status: 'joined' }, { npcId: 'colleague', status: 'joined' },
      ],
    }, 'evening', state.npc);
    const draft = createTurnDraft(state.saveId, state.revision, 'phone-list', 'regular', '');
    const repo = await SaveRepository.open();
    try {
      await repo.importBackup({ state, draft }, (await repo.compareBackup({ state, draft })).confirmation);
      const live = await repo.loadGame(state.saveId);
      await repo.appendPhoneExchange(live.state, live.draft, live.instance ?? null, {
        id: crypto.randomUUID(), baseTurnId: 'evening', at: state.worldClock, text: '待结算消息',
        reply: { npcId: 'partner', status: 'unread' },
      }, new AbortController().signal);
    } finally {
      repo.close();
    }
  });
  await page.goto('/#game/phone-fixture');
  await page.reload();
  const before = await gameSnapshot(page);
  const phone = page.getByRole('dialog', { name: '林舟的手机 · 游戏内' });
  await page.locator('[data-phone-entry]:visible').click();
  await phone.getByRole('button', { name: '点按进入' }).click();
  await phone.getByRole('button', { name: /^信息/ }).click();
  await expect(phone.locator('.ph-pending-banner + .ph-chats')).toBeVisible();
  await expect(phone.locator('.ph-chat-row .ph-chat-body > b')).toHaveText([
    '方宁', '程望', '江边工作群', '许舟', '顾远', '林安',
  ]);
  await expect(phone.locator('.ph-chat-row .ph-preview')).toHaveText([
    '[待结算] 待结算消息', '我到了', '建立了「江边工作群」', '旧约定', '联系方式失效', '已添加联系人',
  ]);
  const newest = phone.getByRole('button', { name: /程望.*我到了/ });
  await expect(newest.locator('.ph-dot')).toBeVisible();
  await expect(phone.locator('.ph-dot')).toHaveCount(2);
  await newest.click();
  const back = phone.getByRole('button', { name: '返回上一页' });
  await back.click();
  await expect(newest.locator('.ph-dot')).toHaveCount(0);
  await expect(phone.locator('.ph-dot')).toHaveCount(1);
  await phone.getByRole('button', { name: /江边工作群/ }).click();
  await expect(phone.getByRole('heading', { name: /^江边工作群/ })).toBeVisible();
  await back.click();
  await phone.getByRole('button', { name: '打开与林安的会话' }).click();
  await expect(phone.getByRole('region', { name: '会话记录' })).toContainText('暂无消息');
  expect(await gameSnapshot(page)).toEqual(before);
  expect(posts).toEqual([]);
});
