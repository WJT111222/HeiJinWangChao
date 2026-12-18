import { createServer, type ServerResponse } from 'node:http';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { createTurnDraft } from '../src/domain/drafts';
import { historyState } from '../src/tests/fixtures/history';
import { settingsCategory } from './helpers/aiSettings';
import { openSettings, openTurnTools, waitForCommittedTurn } from './helpers/gameLayout';
import { stored } from './helpers/storyReading';
import { expect, test } from './helpers/test';

const paragraphs = [
  '渡船贴着江岸缓缓靠拢。码头的灯已经亮了，雨珠沿着雨棚一滴一滴落在石阶上。林舟把夹在臂弯里的旧相册换到另一只手，等收班的船员解开缆绳。',
  '茶馆还没有打烊。窗边那桌摆着两只白瓷杯，老板拿湿布擦过桌沿，说昨天下雨时也有个客人来问老街的名字。林舟翻开相册，把十年前的渡口照片递过去。',
  '风穿过门口的竹帘，把账本掀开一页。老板摸出一副眼镜，顺着照片里模糊的台阶向下指认。他说趸船以前停在河心，放学的孩子常靠着栏杆等最后一班船。',
];
const longStory = Array.from({ length: 24 }, (_, index) => paragraphs[index % paragraphs.length]).join('\n\n');
const shortStory = '林舟收好相册，沿着江边慢慢往回走。';
const reader = (page: Page) => page.getByTestId('story-reader');
const rail = (page: Page) => page.getByRole('navigation', { name: '正文快捷导航' });
const nav = (page: Page, name: string) => rail(page).getByRole('button', { name, exact: true });
const input = (page: Page) => page.getByRole('textbox', { name: '你的行动' });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function seed(page: Page, count: number, baseUrl?: string) {
  const state = historyState(count);
  state.title = '江岸旧影';
  state.journal.forEach((entry, index) => { entry.story.narrative = index === count - 1 ? shortStory : longStory; });
  const other = historyState(1);
  other.saveId = 'save-b';
  other.title = '另一卷';
  other.journal[0].turnId = 'other-opening';
  const entry = { state, draft: createTurnDraft(state.saveId, state.revision, 'next-story', count ? 'regular' : 'opening', '', true, false, false) };
  await page.goto('/prompts/manifest.json');
  await page.evaluate(async ({ entry, other, baseUrl }) => {
    const paths = ['/src/services/storage/saveRepository.ts', '/src/ui/settings/model.ts', '/src/services/ai/configuration.ts', '/src/services/ai/credentials.ts'];
    const [{ SaveRepository }, { defaultSettings, settingsKey }, { defaultAiConfig, newChannel, saveAiConfig }, { CredentialVault }] =
      await Promise.all(paths.map(path => import(path)));
    const settings = defaultSettings();
    settings.display.appearance = 'day';
    settings.runtime.useEntityStage = false;
    settings.runtime.useWorldStage = false;
    settings.prompts.minNarrativeChars = 1;
    settings.prompts.actionOptions = false;
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    if (baseUrl) {
      const config = defaultAiConfig(), channel = newChannel();
      channel.baseUrl = baseUrl;
      config.channels = [channel];
      config.routes.story = { channelId: channel.id, modelId: 'story' };
      config.routes.variables = { mode: 'independent', channelId: channel.id, modelId: 'variables' };
      saveAiConfig(localStorage, config);
      new CredentialVault(sessionStorage, localStorage).set(channel.id, 'story-navigation-mock');
    }
    const repo = await SaveRepository.open();
    try {
      await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation);
      const alternate = { state: other };
      await repo.importBackup(alternate, (await repo.compareBackup(alternate)).confirmation);
    } finally { repo.close(); }
  }, { entry, other, baseUrl });
  await page.goto('/#game/save-a');
  await expect(reader(page)).toBeVisible();
}

function aligned(page: Page, id: string) {
  return expect.poll(() => reader(page).evaluate((el, id) => {
    const article = el.querySelector(`[data-reading-turn="${CSS.escape(id)}"]`);
    if (!article) return Infinity;
    const css = getComputedStyle(el);
    const inset = Math.max(parseFloat(css.paddingTop), parseFloat(css.scrollPaddingTop) || 0);
    return Math.abs(article.getBoundingClientRect().top - el.getBoundingClientRect().top - inset);
  }, id)).toBeLessThan(2);
}

async function checkGeometry(page: Page, touch: boolean, keyboard = false) {
  const box = (await rail(page).boundingBox())!;
  const text = (await reader(page).locator('.story-narration').first().boundingBox())!;
  const composer = (await page.locator('.composer').boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(text.x + text.width);
  if (keyboard) {
    const controls = (await page.locator('.composer-action-row').boundingBox())!;
    const tools = (await page.locator('.composer-tools').boundingBox())!;
    const tabs = (await page.locator('.mobile-game-nav').boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(Math.max(controls.x + controls.width, tools.x + tools.width));
    expect(box.y + box.height).toBeLessThanOrEqual(tabs.y);
  } else expect(box.y + box.height).toBeLessThanOrEqual(composer.y + 1);
  await expect(input(page)).toBeInViewport();
  for (const name of ['上一回合开头', '最新回合开头', '回到底部']) {
    const item = nav(page, name);
    await expect(item).toBeInViewport({ ratio: 1 });
    if (touch) expect((await item.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  expect(await reader(page).evaluate(el => el.scrollWidth <= el.clientWidth && scrollY === 0)).toBe(true);
}

const atEnd = (page: Page) => expect.poll(() => reader(page).evaluate(el =>
  el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThan(2);

test('长篇和短篇按正文回合定位，双端日夜留白、刷新及存档切换', { tag: '@core' }, async ({ page, isMobile }, info) => {
  const posts: string[] = [];
  page.on('request', request => { if (request.method() === 'POST') posts.push(request.url()); });
  await seed(page, 4);
  const before = await stored(page);
  await input(page).fill('先核对旧照片。');
  await nav(page, '最新回合开头').click();
  await aligned(page, 'history-4');
  await nav(page, '上一回合开头').evaluate((el: HTMLButtonElement) => { el.click(); el.click(); });
  await aligned(page, 'history-2');
  await nav(page, '上一回合开头').click();
  await aligned(page, 'history-1');
  await expect(nav(page, '上一回合开头')).toBeDisabled();
  await reader(page).press('End');
  await atEnd(page);
  await nav(page, '上一回合开头').click();
  await aligned(page, 'history-3');
  await nav(page, '最新回合开头').click();
  await aligned(page, 'history-4');
  await nav(page, '上一回合开头').click();
  await aligned(page, 'history-3');
  const destination = process.env.STORY_NAV_SCREENSHOTS;
  for (const theme of ['day', 'night']) {
    if (theme === 'night') {
      await openSettings(page);
      await settingsCategory(page, '外观与提示音');
      await page.getByRole('radio', { name: /夜间/ }).check();
      const panel = page.getByRole('dialog', { name: '设置', exact: true });
      await panel.getByRole('button', { name: '关闭资料界面', exact: true }).click();
      await expect(panel).toBeHidden();
    }
    await expect(page.locator('html')).toHaveAttribute('data-appearance', theme);
    await aligned(page, 'history-3');
    await checkGeometry(page, isMobile);
    if (destination) {
      await mkdir(destination, { recursive: true });
      await page.evaluate(() => document.fonts.ready);
      await page.mouse.move(2, 2);
      await page.screenshot({ path: join(destination, `${info.project.name}-${theme}.png`), animations: 'disabled' });
    }
  }
  await nav(page, '回到底部').click();
  await atEnd(page);
  await expect(input(page)).toHaveValue('先核对旧照片。');
  await expect(input(page)).toBeInViewport();
  expect(await stored(page)).toEqual(before);
  await page.reload();
  await nav(page, '最新回合开头').click();
  await aligned(page, 'history-4');
  await page.goto('/#game/save-b');
  await expect(reader(page).locator('[data-reading-turn]')).toHaveAttribute('data-reading-turn', 'other-opening');
  await expect(nav(page, '上一回合开头')).toBeDisabled();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await nav(page, '最新回合开头').click();
  await aligned(page, 'other-opening');
  await nav(page, '回到底部').click();
  await atEnd(page);
  expect(posts).toEqual([]);
});

test('空白与单回合的边界，窄屏、安全区和软键盘保留输入空间', async ({ page, context, isMobile }) => {
  await seed(page, 0);
  await expect(rail(page).getByRole('button', { disabled: true })).toHaveCount(3);
  await page.goto('/#game/save-b');
  await expect(nav(page, '最新回合开头')).toBeEnabled();
  await expect(nav(page, '上一回合开头')).toBeDisabled();
  if (isMobile) {
    const client = await context.newCDPSession(page);
    await client.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 22, bottom: 18, left: 8, right: 8 } });
    await page.setViewportSize({ width: 320, height: 568 });
    await nav(page, '最新回合开头').tap();
    await aligned(page, 'other-opening');
    await checkGeometry(page, true);
    await input(page).focus();
    await page.evaluate(() => {
      const viewport = window.visualViewport!;
      Object.defineProperty(viewport, 'height', { configurable: true, value: 370 });
      viewport.dispatchEvent(new Event('resize'));
    });
    await expect.poll(async () => (await page.locator('.app-shell-game').boundingBox())?.height).toBe(370);
  } else await page.setViewportSize({ width: 920, height: 540 });
  await input(page).fill('输入框仍可编辑。');
  await checkGeometry(page, isMobile, isMobile);
  await nav(page, '回到底部').click();
  await atEnd(page);
  await expect(input(page)).toHaveValue('输入框仍可编辑。');
  await expect(button(page, '发送')).toBeInViewport();
});

test('真实 SSE 继续追加时保持历史定位，回到底部恢复跟随，撤回后可重新生成', async ({ page }) => {
  const frame = (text: string) => `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`;
  const calls: string[] = [];
  let stream: ServerResponse | undefined;
  const server = createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'content-type,authorization');
    if (req.method === 'OPTIONS' || req.method === 'GET') { res.writeHead(204).end(); return; }
    let data = '';
    for await (const chunk of req) data += String(chunk);
    const { model } = JSON.parse(data);
    calls.push(model);
    if (model === 'story') {
      stream = res;
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(frame('<正文>' + longStory));
    } else {
      const content = '<说明>沿江走了一分钟。</说明><命令>\nset worldClock = "2026-10-18T08:01:00+08:00"\n</命令>';
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ choices: [{ message: { content } }] }));
    }
  });
  const endStory = () => {
    stream!.write(frame('</正文><短期记忆>回到江边。</短期记忆><变量规划>[]</变量规划>'));
    stream!.end('data: [DONE]\n\n');
  };
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('缺少模拟接口端口');
    await seed(page, 2, `http://127.0.0.1:${address.port}/v1`);
    await input(page).fill('到江边看看。');
    await button(page, '发送').click();
    const preview = page.getByTestId('stream-narrative');
    await expect(preview).toBeVisible();
    await atEnd(page);
    await nav(page, '上一回合开头').click();
    await aligned(page, 'history-2');
    stream!.write(frame('\n\n' + paragraphs[1] + '灯还亮着。'));
    await expect(preview).toContainText('灯还亮着');
    await aligned(page, 'history-2');
    await nav(page, '最新回合开头').click();
    const id = (await reader(page).locator('[aria-busy="true"][data-reading-turn]').getAttribute('data-reading-turn'))!;
    await aligned(page, id);
    stream!.write(frame('\n\n' + paragraphs[2] + '远处响起了铃声。'));
    await expect(preview).toContainText('响起了铃声');
    await aligned(page, id);
    await nav(page, '回到底部').click();
    await atEnd(page);
    stream!.write(frame('\n\n' + longStory + '渡船离岸了。'));
    await expect(preview).toContainText('渡船离岸了');
    await atEnd(page);
    endStory();
    await waitForCommittedTurn(page, 3);
    await nav(page, '最新回合开头').click();
    await aligned(page, id);
    await openTurnTools(page);
    await button(page, '撤回（1）').click();
    await button(page, '确认撤回').click();
    await expect(reader(page).locator('[data-reading-turn]')).toHaveCount(2);
    await nav(page, '最新回合开头').click();
    await aligned(page, 'history-2');
    await expect(input(page)).toHaveValue('到江边看看。');
    await button(page, '发送').click();
    await expect(preview).toBeVisible();
    const replacement = (await reader(page).locator('[aria-busy="true"][data-reading-turn]').getAttribute('data-reading-turn'))!;
    await nav(page, '最新回合开头').click();
    await aligned(page, replacement);
    await nav(page, '上一回合开头').click();
    await aligned(page, 'history-2');
    endStory();
    await waitForCommittedTurn(page, 3);
    const regenerated = (await stored(page)).state.journal.at(-1).turnId;
    await page.reload();
    await nav(page, '最新回合开头').click();
    await aligned(page, regenerated);
    expect(calls).toEqual(['story', 'variables', 'story', 'variables']);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
