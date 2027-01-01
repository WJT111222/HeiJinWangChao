// 此文件故意不用 helpers/test：从未阅读公告的真实首次访问开始。
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import releaseNotice from '../announcements/current.json' with { type: 'json' };
import { readClosing } from './noticeReadability';

const key = 'heijin.notices.hidden-on.v1';
const disclaimerTitle = '黑金王朝 · 游玩须知与免责声明';
const disclaimer = (page: Page) => page.getByRole('dialog', { name: disclaimerTitle, exact: true });
const announcement = (page: Page) => page.getByRole('dialog', { name: releaseNotice.title, exact: true });
const day = new Date('2026-11-07T04:00:00Z');
const approvedDisclaimer = readFileSync(new URL('../src/tests/fixtures/disclaimer-v1.md', import.meta.url), 'utf8')
  .trim().split('\n\n');

test.use({ timezoneId: 'Asia/Shanghai' });
test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(day);
  // 即使发生回归也不允许测试调用外部模型。
  await page.route('https://**/*', route => route.fulfill({ status: 503, body: 'offline mock' }));
});

async function finishNotices(page: Page, inGame = false) {
  await disclaimer(page).getByRole('button', { name: '关闭免责声明' }).click();
  await expect(announcement(page)).toBeVisible();
  await announcement(page).getByRole('button', { name: '关闭王朝公告' }).click();
  await expect(announcement(page)).toHaveCount(0);
  await expect(disclaimer(page)).toHaveCount(0);
  if (inGame) await page.getByRole('textbox', { name: '你的行动' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

test('完整定稿实际分段渲染：开头、架空社会声明与开发者落款', async ({ page }) => {
  await page.goto('/');
  const modal = disclaimer(page);
  await expect(modal).toBeVisible();
  const content = modal.getByLabel('免责声明内容');
  const expected = approvedDisclaimer.filter(block => !/^#{1,2} /.test(block) && block !== '---')
    .map(block => block.replace(/^### /, '').replaceAll('**', ''));
  expect(await content.locator('p, h3, .notice-age-block').allTextContents()).toEqual(expected);
  expect(await content.locator('.notice-age-block, strong:not(.notice-age-block strong)').allTextContents()).toEqual(
    approvedDisclaimer.filter(block => block.startsWith('**')).map(block => block.replaceAll('**', '')),
  );
  await expect(content.getByText('欢迎来到《黑金王朝》。', { exact: true })).toBeInViewport();
  const worldStatement = content.getByText('《黑金王朝》采用「真实地理，架空社会」的世界观设定。', { exact: true });
  await worldStatement.scrollIntoViewIfNeeded();
  await expect(worldStatement).toBeInViewport();
  const noImputation = content.getByText('本作品无意影射、评价或指控任何现实中的特定人物、政治组织、政府机构、企业或社会团体。', { exact: true });
  await noImputation.scrollIntoViewIfNeeded();
  await expect(noImputation).toBeInViewport();
  for (const text of ['感谢你阅读以上说明。', '世间万般人生，何必只有一种活法。有人志在青云，有人归于市井；有人穷尽一生追逐繁华，有人只愿守得一方灯火。', '愿你在这方虚构天地中，得见众生百态，历经人间悲欢，亦能循心而行，书写一段真正属于自己的人生。']) {
    const paragraph = content.getByText(text, { exact: true });
    await paragraph.scrollIntoViewIfNeeded();
    await expect(paragraph).toBeInViewport();
  }
  await content.evaluate(node => { node.scrollTop = node.scrollHeight; });
  await expect(content.getByText('《黑金王朝》开发者', { exact: true })).toBeInViewport();
  await expect(modal.locator('.notice-footer').getByRole('checkbox', { name: '今日不再弹出', exact: true })).toBeVisible();
  await finishNotices(page);
});

test('授权说明可读，下载的协议、第三方声明和曲目署名与发行原文一致', async ({ page }) => {
  await page.goto('/');
  const modal = disclaimer(page);
  const heading = modal.getByRole('heading', { name: '七、版权与授权' });
  await heading.scrollIntoViewIfNeeded();
  await expect(heading).toBeInViewport();
  await expect(modal.getByText(/源码公开、限制授权/)).toBeInViewport();
  await expect(modal.getByText(/仅适用于王朝有权独立授权的原创内容/)).toBeInViewport();
  await expect(modal.getByText(/向官方提交 PR 时可以做必要修改/)).toBeVisible();
  await expect(modal.getByText(/仅可免费、非商业地转载你有权分发的未修改原版/)).toBeVisible();
  await expect(modal.getByText(/法律及 GPL 等许可已授予的权利不受影响/)).toBeVisible();
  await expect(modal.getByText(/GPL 实际覆盖的全部内容均不受自定义协议限制/)).toBeVisible();
  const links = modal.getByRole('group', { name: '下载授权文件' });
  for (const [label, file] of [
    ['下载完整协议', 'LICENSE.md'],
    ['第三方声明', 'THIRD_PARTY_NOTICES.md'],
    ['音乐署名', 'docs/background-music.md'],
  ]) {
    const link = links.getByRole('link', { name: label });
    await link.scrollIntoViewIfNeeded();
    await expect(link).toBeInViewport({ ratio: 1 });
    const downloaded = page.waitForEvent('download');
    await link.click();
    const download = await downloaded;
    expect(download.suggestedFilename()).toBe(file.split('/').pop());
    expect(readFileSync(await download.path())).toEqual(readFileSync(new URL('../' + file, import.meta.url)));
  }
  await finishNotices(page);
});

async function checkClosing(page: Page, text: string, mobile: boolean) {
  const notice = announcement(page);
  const content = notice.getByLabel('公告内容');
  const message = content.locator('.notice-message');
  await expect(message).toHaveJSProperty('textContent', text);
  await expect(notice.getByRole('button', { name: '关闭王朝公告' })).toBeEnabled();
  if (await content.evaluate(node => node.scrollHeight > node.clientHeight)) {
    await content.press('End');
    await expect.poll(() => content.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
    await expect.poll(() => content.evaluate(node =>
      Math.abs(node.scrollHeight - node.clientHeight - node.scrollTop))).toBeLessThanOrEqual(1);
  }
  if (mobile) await expect(content.locator('.notice-sign .notice-stamp')).toBeInViewport({ ratio: 1 });
  const result = await message.evaluate(readClosing);
  expect(result.endVisible, '滚到底时应看见结语末行').toBe(true);
  expect(result.missing, '结语中未完整显示的行').toEqual([]);
  if (result.fits) await expect(message).toBeInViewport({ ratio: 1 });
}

test('首次访问按序展示完整内容；关闭后导航不重播，未勾选刷新会恢复', async ({ page, isMobile }) => {
  const externalRequests: string[] = [];
  page.on('request', request => { if (request.url().startsWith('https://')) externalRequests.push(request.url()); });
  await page.route('**/api/announcement', route => route.fulfill({ status: 503 }));
  await page.goto('/');
  await expect(disclaimer(page)).toBeVisible();
  await expect(disclaimer(page).getByText('18+', { exact: true })).toBeVisible();
  await expect(disclaimer(page).getByRole('heading', { level: 3 })).toHaveCount(7);
  await expect(disclaimer(page).locator('label')).toHaveText('今日不再弹出');
  await expect(announcement(page)).toHaveCount(0);
  await disclaimer(page).getByRole('button', { name: '关闭免责声明' }).click();
  const notice = announcement(page);
  await expect(notice.getByRole('heading', { name: releaseNotice.theme, exact: true })).toBeVisible();
  const content = notice.getByLabel('公告内容');
  const paragraphs = content.locator('ul > li, ol > li > p');
  await expect(paragraphs).toHaveCount(releaseNotice.updates.length);
  expect(await paragraphs.allTextContents()).toEqual(releaseNotice.updates);
  await expect(paragraphs.first()).toBeInViewport();
  await checkClosing(page, releaseNotice.message, isMobile);
  await announcement(page).getByRole('button', { name: '关闭王朝公告' }).click();
  await page.getByRole('button', { name: /开始新游戏/ }).click();
  await expect(page.getByRole('heading', { name: '玩法', level: 2 })).toBeVisible();
  await page.getByRole('button', { name: /^(返回首页|‹ 首页)$/ }).click();
  await expect(page.locator('.home-experience, .mobile-home')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(externalRequests).toEqual([]);
  await page.reload();
  await expect(disclaimer(page)).toBeVisible();
});

test('第一步勾选仍显示第二步；共享勾选可撤销且保留其他本地配置', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.setItem('unrelated.preference', 'keep'));
  await disclaimer(page).getByRole('checkbox', { name: '今日不再弹出' }).check();
  await expect(disclaimer(page)).toBeVisible();
  expect(await page.evaluate(k => localStorage.getItem(k), key)).toBe('2026-11-07');
  await disclaimer(page).getByRole('button', { name: '关闭免责声明' }).click();
  await expect(announcement(page).getByRole('checkbox')).toBeChecked();
  await announcement(page).getByRole('checkbox').uncheck();
  await announcement(page).getByRole('button', { name: '关闭王朝公告' }).click();
  expect(await page.evaluate(k => localStorage.getItem(k), key)).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem('unrelated.preference'))).toBe('keep');
  await page.reload();
  await expect(disclaimer(page)).toBeVisible();
});

test('第二步勾选当天刷新和新页面均免打扰，次日本地日期恢复', async ({ page, context }) => {
  await page.goto('/');
  await disclaimer(page).getByRole('button', { name: '关闭免责声明' }).click();
  await announcement(page).getByRole('checkbox').check();
  await announcement(page).getByRole('button', { name: '关闭王朝公告' }).click();
  await page.reload();
  await expect(page.getByRole('button', { name: /开始新游戏/ })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const secondPage = await context.newPage();
  await secondPage.clock.setFixedTime(day);
  await secondPage.goto('/');
  await expect(secondPage.getByRole('button', { name: /开始新游戏/ })).toBeVisible();
  await expect(secondPage.getByRole('dialog')).toHaveCount(0);
  await secondPage.close();
  await page.clock.setFixedTime(new Date('2026-11-07T16:00:00Z')); // 上海已是次日，UTC 仍同日
  await page.reload();
  await expect(disclaimer(page)).toBeVisible();
  await expect(disclaimer(page).getByRole('checkbox')).not.toBeChecked();
});

test('首页与设置手动查看只开指定公告；返回保留设置内容和焦点', async ({ page }) => {
  await page.goto('/');
  await finishNotices(page);
  for (const label of ['王朝公告', '游玩须知与免责声明']) {
    const trigger = page.getByRole('group', { name: '游玩信息' }).getByRole('button', { name: label, exact: true });
    await trigger.click();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(trigger).toBeFocused();
  }
  await page.getByRole('button', { name: '设置', exact: true }).click();
  const settings = page.getByRole('dialog', { name: '设置', exact: true });
  await settings.getByRole('button', { name: '正文与风格', exact: true }).click();
  const length = settings.getByLabel('正文最低字数');
  await length.fill('2222');
  for (const label of ['游玩须知与免责声明', '王朝公告']) {
    const back = settings.getByRole('button', { name: '返回设置', exact: true });
    if (await back.isVisible()) await back.click();
    const trigger = settings.getByRole('group', { name: '游玩信息' }).getByRole('button', { name: label, exact: true });
    await trigger.click();
    const modal = label === '王朝公告' ? announcement(page) : disclaimer(page);
    await expect(modal).toBeVisible();
    await modal.getByRole('button', { name: label === '王朝公告' ? '关闭王朝公告' : '关闭免责声明', exact: true }).click();
    await expect(settings).toBeVisible();
    await expect(trigger).toBeFocused();
    expect(await page.evaluate(() => document.body.style.overflow)).toBe('hidden');
    const writing = settings.getByRole('button', { name: '正文与风格', exact: true });
    if (await back.isHidden() && await writing.getAttribute('aria-pressed') !== 'true') await writing.click();
    await expect(length).toBeVisible();
    await expect(length).toHaveValue('2222');
  }
  const readSettings = () => page.evaluate(() => localStorage.getItem('heijin.settings.v1'));
  const saved = await readSettings();
  const close = settings.getByRole('button', { name: '关闭资料界面' });
  const confirmation = page.getByRole('dialog', { name: '本地偏好尚未保存' });
  await close.click();
  await expect(confirmation).toBeVisible();
  await confirmation.getByRole('button', { name: '继续编辑' }).click();
  await expect(length).toHaveValue('2222');
  expect(await readSettings()).toBe(saved);
  await close.click();
  await confirmation.getByRole('button', { name: '放弃本次修改' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await readSettings()).toBe(saved);
  expect(await page.evaluate(() => document.body.style.overflow)).not.toBe('hidden');
});

test('手动查看可以取消已保存免打扰，不自动串联另一个弹窗', async ({ page }) => {
  await page.goto('/');
  await disclaimer(page).getByRole('checkbox').check();
  await finishNotices(page);
  await page.reload();
  await page.getByRole('button', { name: '王朝公告', exact: true }).click();
  await expect(announcement(page).getByRole('checkbox')).toBeChecked();
  await announcement(page).getByRole('checkbox').uncheck();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.reload();
  await expect(disclaimer(page)).toBeVisible();
});

test('直接打开存档仍显示两步公告，关闭与从游戏设置查看不改存档、不调用模型', async ({ page }) => {
  const externalRequests: string[] = [];
  page.on('request', request => { if (request.url().startsWith('https://')) externalRequests.push(request.url()); });
  await page.goto('/');
  const before = await page.evaluate(async () => {
    const repoPath = '/src/services/storage/saveRepository.ts', fixturePath = '/src/tests/fixtures/world.ts';
    const { SaveRepository } = await import(repoPath), { worldState } = await import(fixturePath);
    const repo = await SaveRepository.open();
    try { return await repo.create(worldState()); } finally { repo.close(); }
  });
  await page.goto(`/#game/${before.saveId}`);
  await page.reload();
  await expect(disclaimer(page)).toBeVisible();
  await expect(page.getByTestId('story-reader')).toBeVisible();
  await finishNotices(page, true);
  await page.getByRole('button', { name: '设置', exact: true }).click();
  const settings = page.getByRole('dialog', { name: '设置', exact: true });
  await settings.getByRole('button', { name: '王朝公告', exact: true }).click();
  await announcement(page).getByRole('button', { name: '关闭王朝公告' }).click();
  await expect(announcement(page)).toHaveCount(0);
  const closeSettings = settings.getByRole('button', { name: '关闭资料界面' });
  await closeSettings.focus();
  await closeSettings.press('Enter');
  await expect(settings).toHaveCount(0);
  // Returning focus to the game can open its nonmodal weather details.
  await page.getByRole('textbox', { name: '你的行动' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const after = await page.evaluate(async (saveId) => {
    const path = '/src/services/storage/saveRepository.ts', { SaveRepository } = await import(path);
    const repo = await SaveRepository.open();
    try { return await repo.load(saveId); } finally { repo.close(); }
  }, before.saveId);
  expect(after).toEqual(before);
  expect(externalRequests).toEqual([]);
});

test('键盘焦点局限于当前弹窗，Escape 按顺序关闭', async ({ page, isMobile }) => {
  await page.goto('/');
  const modal = disclaimer(page), close = modal.getByRole('button', { name: '关闭免责声明' });
  if (isMobile) {
    await expect(modal).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(close).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(modal.getByRole('navigation', { name: '须知章节' }).getByRole('button').first()).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(close).toBeFocused();
  } else {
    await expect(close).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(modal.getByRole('checkbox')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(close).toBeFocused();
  }
  await page.keyboard.press('Escape');
  await expect(announcement(page)).toBeVisible();
  await expect(announcement(page).getByRole('button', { name: '关闭王朝公告' })).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('localStorage 不可访问时仍能完成顺序并使用首页', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('denied', 'SecurityError'); } });
  });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await test.step('在无法访问本地存储时关闭两份公告并进入可操作的首页', async () => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    const checkbox = disclaimer(page).getByRole('checkbox');
    await checkbox.check();
    await expect(checkbox).toBeChecked();
    const warning = page.locator('.app-error[role="alert"]');
    await expect(warning).toHaveCount(0);
    await finishNotices(page);
    await expect(page.getByRole('button', { name: /开始新游戏/ })).toBeEnabled();
    await expect(warning).toContainText('本地设置无法读取');
    await expect(warning).toBeVisible();
    expect(errors).toEqual([]);
  });
  await test.step('刷新后未持久化的免责声明重新显示', async () => {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(disclaimer(page)).toBeVisible();
  });
});

for (const method of ['setItem', 'removeItem'] as const) {
  test(`localStorage ${method} 失败时当前复选框与关闭仍可操作`, async ({ page }) => {
    await page.goto('/');
    await page.evaluate(({ key, method }) => {
      const original = Storage.prototype[method];
      Storage.prototype[method] = function(k: string, value?: string) {
        if (k === key) throw new DOMException('blocked', 'QuotaExceededError');
        return original.call(this, k, value ?? '');
      };
    }, { key, method });
    await disclaimer(page).getByRole('checkbox').check();
    await disclaimer(page).getByRole('button', { name: '关闭免责声明' }).click();
    await expect(announcement(page).getByRole('checkbox')).toBeChecked();
    await announcement(page).getByRole('checkbox').uncheck();
    await expect(announcement(page).getByRole('checkbox')).not.toBeChecked();
    await announcement(page).getByRole('button', { name: '关闭王朝公告' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
}

test('长内容内部滚动，窄屏关闭和复选框可触达；截图', async ({ page }, info) => {
  await page.goto('/');
  await expect(disclaimer(page)).toBeVisible();
  expect(await disclaimer(page).locator('.notice-footer label').evaluate(node => getComputedStyle(node).flexDirection)).toBe('row');
  await page.screenshot({ path: info.outputPath('disclaimer.png') });
  await page.setViewportSize({ width: 320, height: 568 });
  // The desktop dialog is replaced on resize. Scope scrolling to the mounted mobile dialog.
  const narrow = disclaimer(page).and(page.locator('.mobile-notice-document'));
  await expect(narrow).toBeVisible();
  const content = narrow.getByLabel('免责声明内容');
  await expect.poll(() => content.evaluate(node => node.scrollHeight > node.clientHeight)).toBe(true);
  for (const name of ['六、虚构与现实的边界', '七、版权与授权']) {
    const section = narrow.getByRole('heading', { name });
    await section.scrollIntoViewIfNeeded();
    await expect(section).toBeInViewport();
  }
  const agreement = narrow.getByRole('link', { name: '下载完整协议' });
  await agreement.scrollIntoViewIfNeeded();
  await expect(agreement).toBeInViewport({ ratio: 1 });
  await content.evaluate(node => { node.scrollTop = node.scrollHeight; });
  await expect(disclaimer(page).getByText('《黑金王朝》开发者', { exact: true })).toBeInViewport();
  await expect(disclaimer(page).getByRole('checkbox')).toBeInViewport();
  await expect(disclaimer(page).getByRole('button', { name: '关闭免责声明' })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await disclaimer(page).getByRole('button', { name: '关闭免责声明' }).click();
  expect(await announcement(page).getByLabel('公告内容').evaluate(node => node.scrollTop)).toBe(0);
  await page.screenshot({ path: info.outputPath('announcement-narrow.png') });
  await announcement(page).getByRole('button', { name: '关闭王朝公告' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test.describe('西半球本地日历与 UTC 不同', () => {
  test.use({ timezoneId: 'America/Los_Angeles' });
  test('按设备当日保存，跨 UTC 日但本地仍同一天时继续免打扰', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-11-07T07:30:00Z')); // 当地 11 月 6 日 23:30
    await page.goto('/');
    await disclaimer(page).getByRole('checkbox').check();
    expect(await page.evaluate(k => localStorage.getItem(k), key)).toBe('2026-11-06');
    await finishNotices(page);
    await page.reload();
    await expect(page.getByRole('button', { name: /开始新游戏/ })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.clock.setFixedTime(new Date('2026-11-07T08:01:00Z'));
    await page.reload();
    await expect(disclaimer(page)).toBeVisible();
  });
});

test.describe('同一天发布新公告', () => {
  type Reply = { status?: number; source?: 'kv' | 'builtin'; body: string } | 'hang' | undefined;
  const remote = (version: string) => JSON.stringify({ version, title: releaseNotice.title, theme: `《黑金王朝》测试公告 ${version}`,
    updates: [`这是 ${version} 的更新。`], message: '测试寄语。' });
  const kv = (version: string): Reply => ({ source: 'kv', body: remote(version) });
  // 显式返回 X-Announcement-Source：只有 kv 才代表 KV 中的新公告。
  async function serve(page: Page, reply: () => Reply) {
    await page.route('**/api/announcement', route => {
      const value = reply();
      if (value === 'hang') return new Promise<void>(() => undefined);
      if (!value) return route.fulfill({ status: 503, body: 'down' });
      return route.fulfill({ status: value.status ?? 200, contentType: 'application/json', body: value.body,
        headers: value.source ? { 'X-Announcement-Source': value.source } : {} });
    });
  }
  async function mutedOn(page: Page, version: string) {
    await page.addInitScript(([date, muted]) => {
      if (!sessionStorage.getItem('seeded')) {
        localStorage.setItem('heijin.notices.hidden-on.v1', date); localStorage.setItem('heijin.notices.hidden-version.v1', muted);
        sessionStorage.setItem('seeded', '1');
      }
    }, ['2026-11-07', version]);
  }
  async function noPopup(page: Page) {
    await expect(page.getByRole('button', { name: /开始新游戏/ })).toBeVisible();
    await page.waitForTimeout(800);
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  const mutedVersion = (page: Page) => page.evaluate(() => localStorage.getItem('heijin.notices.hidden-version.v1'));

  test('最长公告的结语逐屏完整可读', async ({ page, isMobile }) => {
    const message = '长公告逐行阅读验证。'.repeat(200);
    await serve(page, () => ({ source: 'kv', body: JSON.stringify({ ...releaseNotice, version: '长公告', message }) }));
    await page.goto('/');
    await disclaimer(page).getByRole('button', { name: '关闭免责声明' }).click();
    await checkClosing(page, message, isMobile);
  });

  test('KV 新版本：只弹新公告不弹须知；勾选后刷新不再弹；次日照常', async ({ page }) => {
    let current: Reply = kv('甲');
    await serve(page, () => current);
    await page.goto('/');
    await disclaimer(page).getByRole('button', { name: '关闭免责声明' }).click();
    await expect(announcement(page)).toContainText('测试公告 甲');
    await announcement(page).getByRole('checkbox').check();
    await announcement(page).getByRole('button', { name: '关闭王朝公告' }).click();
    expect(await mutedVersion(page)).toBe('甲');
    await page.reload();
    await noPopup(page);

    current = kv('乙');
    await page.reload();
    await expect(announcement(page)).toContainText('测试公告 乙');
    await expect(disclaimer(page)).toHaveCount(0);
    await expect(announcement(page).getByRole('checkbox')).not.toBeChecked();
    await announcement(page).getByRole('checkbox').check();
    await announcement(page).getByRole('button', { name: '关闭王朝公告' }).click();
    expect(await mutedVersion(page)).toBe('乙');
    await page.reload();
    await noPopup(page);

    await page.clock.setFixedTime(new Date('2026-11-07T16:00:00Z')); // 上海次日
    await page.reload();
    await expect(disclaimer(page)).toBeVisible();
  });

  for (const muted of ['builtin-1.0-beta', '甲']) {
    test(`线上 Worker 返回旧版内置公告（builtin-0.9，来源 builtin）：已对 ${muted} 免打扰时不弹、不改记录`, async ({ page }) => {
      await mutedOn(page, muted);
      await serve(page, () => ({ source: 'builtin', body: JSON.stringify({ version: 'builtin-0.9', title: '王朝公告',
        theme: '《黑金王朝》0.9 开发里程碑 · 世界事件与历史更新', updates: ['旧版内置公告。'], message: '旧寄语。' }) }));
      await page.goto('/');
      await noPopup(page);
      expect(await mutedVersion(page)).toBe(muted);
    });
  }

  const failures: Array<[string, Reply]> = [
    ['HTTP 503', undefined],
    ['非法 JSON（即使标为 kv）', { source: 'kv', body: '{broken' }],
    ['未标明来源', { body: remote('丁') }],
    ['请求超时', 'hang'],
  ];
  for (const [label, reply] of failures) {
    test(`${label}：已对旧版免打扰时不弹`, async ({ page }) => {
      await mutedOn(page, '甲');
      await serve(page, () => reply);
      await page.goto('/');
      await noPopup(page);
      if (reply === 'hang') { await page.waitForTimeout(3200); await expect(page.getByRole('dialog')).toHaveCount(0); }
      expect(await mutedVersion(page)).toBe('甲');
    });
  }

  test('只有日期的旧记录：当天对所有版本免打扰，KV 新版本也不弹', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('heijin.notices.hidden-on.v1', '2026-11-07'));
    await serve(page, () => kv('戊'));
    await page.goto('/');
    await noPopup(page);
  });

  test('公告加载前在须知页勾选，免打扰绑定到随后加载出的 KV 版本', async ({ page }) => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/announcement', async route => {
      await gate;
      await route.fulfill({ status: 200, contentType: 'application/json', body: remote('丙'), headers: { 'X-Announcement-Source': 'kv' } });
    });
    await page.goto('/');
    await disclaimer(page).getByRole('checkbox', { name: '今日不再弹出' }).check();
    release();
    await disclaimer(page).getByRole('button', { name: '关闭免责声明' }).click();
    await expect(announcement(page)).toContainText('测试公告 丙');
    await expect.poll(() => mutedVersion(page)).toBe('丙');
  });
});
