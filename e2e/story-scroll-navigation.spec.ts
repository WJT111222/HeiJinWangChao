import { createServer, type ServerResponse } from 'node:http';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { createTurnDraft } from '../src/domain/drafts';
import { historyState } from '../src/tests/fixtures/history';
import { variableReply } from '../src/tests/fixtures/variableReply';
import { settingsCategory } from './helpers/aiSettings';
import { openSettings, openStoryJump, openTurnTools, waitForCommittedTurn } from './helpers/gameLayout';
import { replyToModelProbe } from './helpers/modelProbe';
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
const jump = (page: Page) => button(page, '跳转');

async function useJump(page: Page, name: string) {
  await openStoryJump(page);
  await nav(page, name).click();
  if (await jump(page).isVisible()) await expect(jump(page)).toHaveAttribute('aria-expanded', 'false');
}

async function seed(page: Page, count: number, baseUrl?: string, allStages = false) {
  const state = historyState(count);
  state.title = '江岸旧影';
  state.journal.forEach((entry, index) => { entry.story.narrative = index === count - 1 ? shortStory : longStory; });
  const other = historyState(1);
  other.saveId = 'save-b';
  other.title = '另一卷';
  other.journal[0].turnId = 'other-opening';
  const entry = { state, draft: createTurnDraft(state.saveId, state.revision, 'next-story', count ? 'regular' : 'opening', '', true, allStages, allStages) };
  await page.goto('/prompts/manifest.json');
  await page.evaluate(async ({ entry, other, baseUrl, allStages }) => {
    const paths = ['/src/services/storage/saveRepository.ts', '/src/ui/settings/model.ts', '/src/services/ai/configuration.ts', '/src/services/ai/credentials.ts'];
    const [{ SaveRepository }, { defaultSettings, settingsKey }, { defaultAiConfig, newChannel, saveAiConfig }, { CredentialVault }] =
      await Promise.all(paths.map(path => import(path)));
    const settings = defaultSettings();
    settings.display.appearance = 'day';
    settings.runtime.useEntityStage = allStages;
    settings.runtime.useWorldStage = allStages;
    settings.prompts.minNarrativeChars = 1;
    settings.prompts.actionOptions = false;
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    if (baseUrl) {
      const config = defaultAiConfig(), channel = newChannel();
      channel.baseUrl = baseUrl;
      config.channels = [channel];
      config.routes.story = { channelId: channel.id, modelId: 'story' };
      config.routes.variables = { mode: 'independent', channelId: channel.id, modelId: 'variables' };
      if (allStages) {
        config.routes.entities = { mode: 'independent', channelId: channel.id, modelId: 'entities' };
        config.routes.world = { mode: 'independent', channelId: channel.id, modelId: 'world' };
      }
      saveAiConfig(localStorage, config);
      new CredentialVault(sessionStorage, localStorage).set(channel.id, 'story-navigation-mock');
    }
    const repo = await SaveRepository.open();
    try {
      await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation);
      const alternate = { state: other };
      await repo.importBackup(alternate, (await repo.compareBackup(alternate)).confirmation);
    } finally { repo.close(); }
  }, { entry, other, baseUrl, allStages });
  await page.goto('/#game/save-a');
  await reader(page).waitFor({ state: 'visible' });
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

async function checkGeometry(page: Page, compact: boolean, keyboard = false) {
  const text = (await reader(page).locator('.story-narration').first().boundingBox())!;
  const padding = await reader(page).evaluate(el => {
    const style = getComputedStyle(el);
    return [style.paddingLeft, style.paddingRight];
  });
  if (compact) {
    expect(padding[0]).toBe(padding[1]);
    await expect(rail(page)).toBeHidden();
  } else {
    const end = await page.evaluate(() => matchMedia('(pointer: coarse)').matches ? 64 : 56);
    expect(parseFloat(padding[1])).toBe(Math.max(parseFloat(padding[0]), end));
    await expect(jump(page)).toHaveCount(0);
    await expect(page.locator('.story-reader-frame').getByRole('navigation', { name: '正文快捷导航' })).toBeVisible();
  }
  await openStoryJump(page);
  const box = (await rail(page).boundingBox())!;
  const composer = (await page.locator('.composer').boundingBox())!;
  if (compact) {
    const tools = (await page.locator('.composer-tools').boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(composer.x);
    expect(box.x + box.width).toBeLessThanOrEqual(composer.x + composer.width);
    expect(box.y + box.height).toBeLessThanOrEqual(tools.y);
    if (keyboard) expect(composer.y + composer.height).toBeLessThan((await page.locator('.mobile-game-nav').boundingBox())!.y);
  } else {
    expect(box.x - (text.x + text.width)).toBeGreaterThanOrEqual(4);
    expect(box.y + box.height).toBeLessThanOrEqual(composer.y);
  }
  await expect(input(page)).toBeInViewport();
  const choices = await rail(page).getByRole('button').all();
  expect(choices).toHaveLength(3);
  for (const choice of choices) {
    await expect(choice).toBeInViewport({ ratio: 1 });
    const bounds = (await choice.boundingBox())!;
    expect(bounds.height).toBeGreaterThanOrEqual(compact ? 44 : 36);
    expect(bounds.width).toBeGreaterThanOrEqual(compact ? 44 : 36);
  }
  if (compact) {
    const rows = await rail(page).getByRole('button').evaluateAll(items => items.map(item => item.getBoundingClientRect().top));
    expect(new Set(rows).size).toBe(1);
    await jump(page).click();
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
  if (isMobile) await useJump(page, '最新回合开头');
  else {
    const latest = nav(page, '最新回合开头');
    await latest.focus();
    await latest.press('Enter');
    await expect(latest).toBeFocused();
  }
  await aligned(page, 'history-4');
  if (isMobile) {
    await useJump(page, '上一回合开头');
    await aligned(page, 'history-3');
    await useJump(page, '上一回合开头');
  } else await nav(page, '上一回合开头').evaluate((el: HTMLButtonElement) => { el.click(); el.click(); });
  await aligned(page, 'history-2');
  await useJump(page, '上一回合开头');
  await aligned(page, 'history-1');
  await openStoryJump(page);
  await expect(nav(page, '上一回合开头')).toBeDisabled();
  if (isMobile) {
    await page.keyboard.press('Escape');
    await expect(jump(page)).toBeFocused();
    await expect(rail(page)).toBeHidden();
  }
  await reader(page).press('End');
  await atEnd(page);
  await useJump(page, '上一回合开头');
  await aligned(page, 'history-3');
  await useJump(page, '最新回合开头');
  await aligned(page, 'history-4');
  await useJump(page, '上一回合开头');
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
      if (isMobile && theme === 'day') {
        await openStoryJump(page);
        await page.screenshot({ path: join(destination, 'mobile-day-jump.png'), animations: 'disabled' });
        await jump(page).click();
      }
    }
  }
  await useJump(page, '回到底部');
  await atEnd(page);
  await expect(input(page)).toHaveValue('先核对旧照片。');
  await expect(input(page)).toBeInViewport();
  expect(await stored(page)).toEqual(before);
  await page.reload();
  await useJump(page, '最新回合开头');
  await aligned(page, 'history-4');
  await page.goto('/#game/save-b');
  await expect(reader(page).locator('[data-reading-turn]')).toHaveAttribute('data-reading-turn', 'other-opening');
  await openStoryJump(page);
  await expect(nav(page, '上一回合开头')).toBeDisabled();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await useJump(page, '最新回合开头');
  await aligned(page, 'other-opening');
  await useJump(page, '回到底部');
  await atEnd(page);
  expect(posts).toEqual([]);
});

test('空白与单回合的边界，窄屏、安全区和软键盘保留输入空间', async ({ page, context, isMobile }) => {
  await seed(page, 0);
  await openStoryJump(page);
  await expect(rail(page).getByRole('button', { disabled: true })).toHaveCount(3);
  await page.goto('/#game/save-b');
  await openStoryJump(page);
  await expect(nav(page, '最新回合开头')).toBeEnabled();
  await expect(nav(page, '上一回合开头')).toBeDisabled();
  if (isMobile) {
    const client = await context.newCDPSession(page);
    await client.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 22, bottom: 18, left: 8, right: 8 } });
    await page.setViewportSize({ width: 320, height: 568 });
    await expect(nav(page, '最新回合开头')).toBeInViewport({ ratio: 1 });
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
  await useJump(page, '回到底部');
  await atEnd(page);
  await expect(input(page)).toHaveValue('输入框仍可编辑。');
  await expect(button(page, '发送')).toBeInViewport();
});

test('窄屏和平板进度与跳转不挤正文，输入增高时居中，沉浸阅读独立跳转', { tag: '@ui-webkit' }, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seed(page, 4);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const shell = page.locator('.app-shell-game');
  for (const [width, height] of [[320,640],[375,812],[390,844],[430,932],[768,900],[740,360]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => shell.evaluate(el => el.getBoundingClientRect().height)).toBe(height);
    const send = button(page, '发送');
    const progress = page.locator('.mobile-turn-progress');
    const toolbar = page.locator('.mobile-turn-toolbar');
    await expect(progress.getByRole('status')).toHaveText('四阶段 · 本回合已结算 · 等待行动');
    await expect(progress.getByRole('img')).toHaveCount(4);
    await expect(page.locator('#action-send-shortcut')).toHaveCount(0);
    const geometry = await toolbar.evaluate(el => {
      const bounds = (element: Element) => element.getBoundingClientRect().toJSON();
      return {
        bar: bounds(el),
        meter: bounds(el.querySelector('.mobile-turn-progress')!),
        tools: [...el.querySelectorAll('.mobile-turn-tools > button, .story-jump-trigger')].map(bounds),
        composer: bounds(el.closest('.composer')!),
        tabs: document.querySelectorAll('.mobile-game-nav > button').length,
      };
    });
    const { bar, meter, tools, composer, tabs } = geometry;
    expect(tabs).toBe(6);
    expect(bar.height).toBeLessThanOrEqual(44);
    expect(composer.height).toBeLessThanOrEqual(133.3); // 4d072013 手机待行动状态实测
    expect(tools).toHaveLength(3);
    let last = meter.right;
    for (const tool of tools) {
      expect(tool.left).toBeGreaterThanOrEqual(last);
      expect(tool.right).toBeLessThanOrEqual(width);
      expect(tool.top).toBeGreaterThanOrEqual(0);
      expect(tool.bottom).toBeLessThanOrEqual(height);
      expect(tool.width).toBeGreaterThanOrEqual(44);
      expect(tool.height).toBeGreaterThanOrEqual(44);
      expect(tool.y + tool.height / 2).toBeCloseTo(meter.y + meter.height / 2, 0);
      last = tool.right;
    }
    if (width === 320 || width === 740) {
      await checkGeometry(page, true);
      expect((await page.locator('.composer').boundingBox())!.height).toBe(composer.height);
    }
    const single = (await input(page).boundingBox())!.height;
    await input(page).fill('雨天出门。\n去车站。\n沿着长街走回家。');
    const multi = (await input(page).boundingBox())!;
    expect(multi.height).toBeGreaterThan(single);
    const sendBox = (await send.boundingBox())!;
    expect(sendBox.y + sendBox.height / 2).toBeCloseTo(multi.y + multi.height / 2, 0);
    await expect(send).toBeInViewport({ ratio: 1 });
    await input(page).fill('');
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await openStoryJump(page);
  await reader(page).click({ position: { x: 25, y: 140 } });
  await expect(rail(page)).toBeHidden();
  await button(page, '四阶段工作流详情').click();
  await expect(page.getByRole('dialog', { name: '四阶段工作流', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: '四阶段工作流', exact: true })).toBeHidden();
  await button(page, '长期指令').click();
  await expect(page.getByRole('textbox', { name: '长期指令内容' })).toBeVisible();
  await button(page, '关闭玩家长期指令').click();

  await button(page, '打开游戏菜单').click();
  await button(page, '沉浸阅读').click();
  await expect(input(page)).toBeHidden();
  await expect(jump(page)).toHaveCount(1);
  await expect(rail(page)).toBeHidden();
  await useJump(page, '最新回合开头');
  await aligned(page, 'history-4');
  await useJump(page, '上一回合开头');
  await aligned(page, 'history-3');
  await useJump(page, '回到底部');
  await atEnd(page);
  await button(page, '退出沉浸阅读').click();
  await expect(input(page)).toBeVisible();
});

test('手机四段颜色与状态对应真实请求，场外失败后原位恢复', { tag: '@ui-webkit' }, async ({ page }) => {
  const endpoint = 'https://reading-progress.mock.invalid';
  const stages = [['story', '正文'], ['entities', '人物与实体'], ['variables', '主角与现场'], ['world', '场外与网络']] as const;
  type Stage = typeof stages[number][0];
  const calls: Stage[] = [];
  const gates = new Map<Stage, () => void>();
  const responses: Record<Stage, string> = {
    story: '<正文>' + shortStory + '</正文><短期记忆>回到江边。</短期记忆><变量规划>[]</变量规划>',
    entities: '<接触者>[]</接触者>' + variableReply({ commands: [] }),
    variables: variableReply({ commands: [{
      type: 'SetWorldClock', commandId: 'clock', worldClock: '2026-10-18T08:01:00+08:00', evidence: shortStory,
    }] }),
    world: JSON.stringify({ worldCommands: [], taskCommands: [], eventCommands: [], visibleHooks: [], unresolved: [] }),
  };
  await page.route(endpoint + '/**', async route => {
    if (await replyToModelProbe(route)) return;
    const { model, stream } = route.request().postDataJSON() as { model: Stage; stream: boolean };
    calls.push(model);
    if (calls.length <= 4) await new Promise<void>(release => gates.set(model, release));
    if (model === 'world' && calls.length === 4) {
      await route.fulfill({ status: 401, json: { error: { message: '模拟场外授权失败' } } });
    } else if (stream) {
      await route.fulfill({ contentType: 'text/event-stream',
        body: `data: ${JSON.stringify({ choices: [{ delta: { content: responses[model] } }] })}\n\ndata: [DONE]\n\n` });
    } else {
      await route.fulfill({ json: { choices: [{ message: { content: responses[model] }, finish_reason: 'stop' }] } });
    }
  });
  await page.setViewportSize({ width: 320, height: 640 });
  await seed(page, 1, endpoint + '/v1', true);
  await input(page).fill('去渡口。');
  await button(page, '发送').click();
  const status = page.locator('.mobile-turn-progress').getByRole('status');
  const segments = page.getByRole('group', { name: '四阶段进度' }).getByRole('img');
  for (const [index, [stage, label]] of stages.entries()) {
    await expect.poll(() => gates.has(stage)).toBe(true);
    await expect(status).toContainText(`${label}生成中 · ${index + 1}/4`);
    await expect(segments.nth(index)).toHaveAttribute('data-s', 'run');
    for (let prior = 0; prior < index; prior++) await expect(segments.nth(prior)).toHaveAttribute('data-s', 'done');
    await expect(jump(page)).toBeInViewport({ ratio: 1 });
    gates.get(stage)!();
  }
  await expect(status).toContainText('场外与网络生成失败 · 查看详情');
  await expect(segments.nth(3)).toHaveAttribute('data-s', 'fail');
  await expect(segments.nth(3)).toHaveAccessibleName('场外与网络 · 失败 · 可重试');
  const problem = page.getByRole('dialog', { name: '重试与变更详情', exact: true });
  await expect(problem).toBeVisible();
  await problem.getByRole('button', { name: '关闭资料界面', exact: true }).click();
  await button(page, '继续生成场外与网络').click();
  await waitForCommittedTurn(page, 2);
  await expect(status).toContainText('本回合已结算 · 等待行动');
  for (const segment of await segments.all()) await expect(segment).toHaveAttribute('data-s', 'done');
  expect(calls).toEqual(['story', 'entities', 'variables', 'world', 'world']);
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
    await useJump(page, '上一回合开头');
    await aligned(page, 'history-2');
    stream!.write(frame('\n\n' + paragraphs[1] + '灯还亮着。'));
    await expect(preview).toContainText('灯还亮着');
    await aligned(page, 'history-2');
    await useJump(page, '最新回合开头');
    const id = (await reader(page).locator('[aria-busy="true"][data-reading-turn]').getAttribute('data-reading-turn'))!;
    await aligned(page, id);
    stream!.write(frame('\n\n' + paragraphs[2] + '远处响起了铃声。'));
    await expect(preview).toContainText('响起了铃声');
    await aligned(page, id);
    await useJump(page, '回到底部');
    await atEnd(page);
    stream!.write(frame('\n\n' + longStory + '渡船离岸了。'));
    await expect(preview).toContainText('渡船离岸了');
    await atEnd(page);
    endStory();
    await waitForCommittedTurn(page, 3);
    await useJump(page, '最新回合开头');
    await aligned(page, id);
    await openTurnTools(page);
    await button(page, '撤回（1）').click();
    await button(page, '确认撤回').click();
    await expect(reader(page).locator('[data-reading-turn]')).toHaveCount(2);
    await useJump(page, '最新回合开头');
    await aligned(page, 'history-2');
    await expect(input(page)).toHaveValue('到江边看看。');
    await button(page, '发送').click();
    await expect(preview).toBeVisible();
    const replacement = (await reader(page).locator('[aria-busy="true"][data-reading-turn]').getAttribute('data-reading-turn'))!;
    await useJump(page, '最新回合开头');
    await aligned(page, replacement);
    await useJump(page, '上一回合开头');
    await aligned(page, 'history-2');
    endStory();
    await waitForCommittedTurn(page, 3);
    const regenerated = (await stored(page)).state.journal.at(-1).turnId;
    await page.reload();
    await useJump(page, '最新回合开头');
    await aligned(page, regenerated);
    expect(calls).toEqual(['story', 'variables', 'story', 'variables']);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
