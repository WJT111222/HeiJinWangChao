import { createServer, type ServerResponse } from 'node:http';
import { closeWorkflowSheet, openGameTools, openSettings, openStoryJump } from './helpers/gameLayout';
import { expect, test } from './helpers/test';
import type { Page } from '@playwright/test';
import { seed, stored } from './helpers/storyReading';
import { settingsCategory } from './helpers/aiSettings';

const longText = '【旁白】' + '雨点敲打着窗沿，江边的灯火一盏盏亮了起来。'.repeat(85) +
  '渡船鸣笛。' + '石阶上的水迹渐渐干了，远处飘来茶香。'.repeat(85) + '\n【吴杰】到岸了。';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const reader = (page: Page) => page.getByTestId('story-reader');
const menu = (page: Page) => button(page, '打开游戏菜单').click();

async function enter(page: Page) {
  await menu(page);
  await button(page, '沉浸阅读').click();
  await expect(button(page, '退出沉浸阅读')).toBeInViewport({ ratio: 1 });
}

async function marker(page: Page, align = false) {
  return reader(page).evaluate((el, align) => {
    const text = el.querySelector('.story-narration, [data-testid=stream-narrative]')!.firstChild as Text;
    const index = text.data.indexOf('渡船鸣笛');
    const range = document.createRange();
    range.setStart(text, index);
    range.setEnd(text, index + 1);
    const offset = () => range.getBoundingClientRect().top - el.getBoundingClientRect().top - parseFloat(getComputedStyle(el).paddingTop);
    if (align) el.scrollTop += offset() - 18;
    return offset();
  }, align);
}

test('手机沉浸阅读保留历史段落、台词、文学草稿和未发行动，桌面沿用原界面', { tag: ['@core', '@ui-webkit'] },
  async ({ page, isMobile }) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    const calls: string[] = [];
    page.on('request', req => { if (req.method() === 'POST') calls.push(req.url()); });
    await seed(page, { history: longText, draft: '【旁白】码头到了。\n【吴杰】谢谢。',
      writing: { source: 'preset', id: 'peinture-1124', version: '1124', configurationVersion: 4, configuration: 'a'.repeat(64) } });
    const before = await stored(page);
    const input = page.getByLabel('你的行动', { exact: true });
    const action = '  走向江边\n收起雨伞。';
    await input.fill(action);
    await input.blur();
    if (!isMobile) {
      await expect(button(page, '打开游戏菜单')).toBeHidden();
      await expect(page.locator('.player-status')).toBeVisible();
      await expect(input).toBeVisible();
      await expect(reader(page).locator('.story-reading')).toHaveCount(2);
      await expect(reader(page).locator('.story-dialogue-hero')).toHaveCount(2);
      await expect(input).toHaveValue(action);
      expect(await stored(page)).toEqual(before);
      return;
    }
    // Filling two lines resizes the composer. Let the reader finish restoring its
    // initial bottom anchor for that resize before scrolling to the history marker.
    const height = await reader(page).evaluate(async el => {
      await document.fonts.ready;
      return new Promise<number>(resolve => {
        const observer = new ResizeObserver(() => {
          observer.disconnect();
          requestAnimationFrame(() => resolve(el.clientHeight));
        });
        observer.observe(el);
      });
    });
    const original = await marker(page, true);
    expect(Math.abs(original - 18)).toBeLessThan(1);
    const content = await reader(page).innerText();
    await enter(page);
    await expect(input).toBeHidden();
    await expect(page.locator('.mobile-city-top')).toBeHidden();
    await expect(page.locator('.mobile-game-nav')).toBeHidden();
    expect(await reader(page).evaluate(el => el.clientHeight)).toBeGreaterThan(height + 120);
    await expect(reader(page).locator('.story-dialogue-hero')).toHaveText([/到岸了/, /谢谢/]);
    await expect(reader(page).locator('.player-action-text')).toHaveText('看窗外');
    await expect.poll(async () => Math.abs(await marker(page) - original)).toBeLessThan(36);
    for (const [width, height] of [[844, 390], [932, 430], [320, 568], [390, 844]]) {
      await page.setViewportSize({ width, height });
      await expect.poll(async () => Math.abs(await marker(page) - original)).toBeLessThan(40);
      const exit = button(page, '退出沉浸阅读');
      await expect(exit).toBeInViewport({ ratio: 1 });
      const box = (await exit.boundingBox())!;
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
      const viewport = (await reader(page).boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual(viewport.y + 1);
      const padding = await reader(page).evaluate(el => [getComputedStyle(el).paddingLeft, getComputedStyle(el).paddingRight]);
      expect(padding[0]).toBe(padding[1]);
      expect(await reader(page).evaluate(el => el.scrollWidth <= el.clientWidth && document.documentElement.scrollHeight <= innerHeight)).toBe(true);
    }
    await button(page, '退出沉浸阅读').click();
    await expect(input).toHaveValue(action);
    await expect(button(page, '打开游戏菜单')).toBeFocused();
    await expect(page.locator('.mobile-game-nav')).toBeVisible();
    await expect.poll(async () => Math.abs(await marker(page) - original)).toBeLessThan(40);
    expect(await reader(page).innerText()).toBe(content);
    // Wide phones can cross the desktop breakpoint before the player taps exit.
    await enter(page);
    await page.setViewportSize({ width: 932, height: 430 });
    await expect.poll(async () => Math.abs(await marker(page) - original)).toBeLessThan(40);
    await button(page, '退出沉浸阅读').click();
    await expect(input).toBeVisible();
    await expect.poll(async () => Math.abs(await marker(page) - original)).toBeLessThan(40);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator('.mobile-game-nav')).toBeVisible();
    await expect.poll(async () => Math.abs(await marker(page) - original)).toBeLessThan(40);
    await reader(page).evaluate(el => { el.scrollTop = el.scrollHeight; });
    await enter(page);
    await expect(reader(page).locator('.story-bubble').last()).toBeInViewport();
    await button(page, '退出沉浸阅读').click();
    await expect(reader(page).locator('.story-bubble').last()).toBeInViewport();
    expect(await stored(page)).toEqual(before);
    expect(calls).toEqual([]);
    expect(errors).toEqual([]);
  });

test('全屏由浏览器决定，退出全屏不结束沉浸阅读，退出阅读也保留全屏', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seed(page, { history: longText });
  const fullscreen = () => page.evaluate(() => document.fullscreenElement === document.documentElement);
  expect(await fullscreen()).toBe(false);
  await menu(page);
  await button(page, '全屏模式').click();
  await expect.poll(fullscreen).toBe(true);
  await expect(page.locator('.composer')).toBeVisible();
  await enter(page);
  expect(await fullscreen()).toBe(true);
  await page.evaluate(() => document.exitFullscreen());
  await expect(button(page, '退出沉浸阅读')).toBeVisible();
  await button(page, '退出沉浸阅读').click();
  await menu(page);
  await button(page, '全屏模式').click();
  await enter(page);
  await button(page, '退出沉浸阅读').click();
  await menu(page);
  await button(page, '退出全屏').click();
  await expect.poll(fullscreen).toBe(false);
  await page.evaluate(() => { document.documentElement.requestFullscreen = () => Promise.reject(new TypeError('denied')); });
  await menu(page);
  await button(page, '全屏模式').click();
  await expect(page.getByRole('alert')).toContainText('未允许全屏');
  expect(await fullscreen()).toBe(false);
});

test('不支持全屏时独立阅读，安装前提示备份，原生安装必须由玩家主动触发', { tag: '@ui-webkit' }, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => Object.defineProperty(document, 'fullscreenEnabled', { value: false }));
  await seed(page, { history: longText });
  await menu(page);
  await expect(button(page, '全屏模式')).toHaveCount(0);
  await expect(page.getByText(/此浏览器不支持全屏/)).toBeVisible();
  await button(page, '添加到主屏幕').click();
  await expect(page.locator('.install-guide')).toContainText('导出备份');
  if (await page.evaluate(() => /iPhone/.test(navigator.userAgent))) await expect(page.locator('.install-guide')).toContainText('分享');
  await page.evaluate(() => {
    const event = new Event('beforeinstallprompt', { cancelable: true });
    Object.assign(event, { prompt: async () => { document.body.dataset.prompted = 'yes'; } });
    window.dispatchEvent(event);
  });
  await expect(button(page, '安装黑金王朝')).toBeVisible();
  expect(await page.locator('body').getAttribute('data-prompted')).toBeNull();
  await button(page, '安装黑金王朝').click();
  await expect(page.locator('body')).toHaveAttribute('data-prompted', 'yes');
  await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
  await expect(button(page, '添加到主屏幕')).toHaveCount(0);
  await button(page, '沉浸阅读').click();
  await button(page, '退出沉浸阅读').click();
});

test('阅读设置在日夜主题即时预览并跨刷新生效，仅修改手机正文', { tag: '@ui-webkit' }, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seed(page, { history: longText });
  const text = reader(page).locator('.story-narration').first();
  const size = await text.evaluate(el => parseFloat(getComputedStyle(el).fontSize));
  const before = await stored(page);
  await openSettings(page);
  await settingsCategory(page, '外观与提示音');
  const settings = page.getByRole('dialog', { name: '设置', exact: true });
  await settings.getByRole('radio', { name: /日间|日景|白天/ }).check();
  await expect(page.locator('html')).toHaveAttribute('data-appearance', 'day');
  for (const [name, choice] of [['正文字号', '大'], ['正文行距', '宽松'], ['左右留白', '宽']]) {
    await settings.getByRole('group', { name }).getByRole('button', { name: choice, exact: true }).click();
  }
  const sample = settings.locator('.reading-sample');
  const font = await sample.evaluate(el => getComputedStyle(el).fontSize);
  expect(parseFloat(font)).toBeGreaterThan(size);
  await expect(sample).toHaveCSS('padding-left', '32px');
  const spacing = await sample.evaluate(el => getComputedStyle(el).lineHeight);
  await settings.getByRole('button', { name: '关闭资料界面', exact: true }).click();
  await page.reload();
  await expect(text).toHaveCSS('font-size', font);
  await expect(text).toHaveCSS('line-height', spacing);
  await expect(reader(page)).toHaveCSS('padding-left', '32px');
  await enter(page);
  await expect(text).toHaveCSS('font-size', font);
  await expect(text).toHaveCSS('line-height', spacing);
  await expect(reader(page)).toHaveCSS('padding-left', '32px');
  await button(page, '退出沉浸阅读').click();
  await expect(page.locator('#player-input')).toHaveCSS('font-size', '16px');
  expect(await stored(page)).toEqual(before);
});

test('清单、图标、启动路径和独立窗口状态', { tag: '@ui-webkit' }, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    const media = window.matchMedia.bind(window);
    window.matchMedia = query => query === '(display-mode: standalone)' ? media('all') : media(query);
  });
  await seed(page, { history: longText });
  const audit = await page.evaluate(async () => {
    const url = document.querySelector<HTMLLinkElement>('link[rel=manifest]')!.href;
    const response = await fetch(url);
    const data = await response.json();
    const icons = [...data.icons, document.querySelector<HTMLLinkElement>('link[rel=apple-touch-icon]')!];
    const sizes = await Promise.all(icons.map(async icon => {
      const image = new Image();
      image.src = new URL(icon.src ?? icon.href, url).href;
      await image.decode();
      return [String(icon.sizes), image.naturalWidth, image.naturalHeight];
    }));
    return { display: data.display, name: data.name, short: data.short_name, sizes,
      start: new URL(data.start_url, url).href, scope: new URL(data.scope, url).href,
      registrations: await navigator.serviceWorker?.getRegistrations().then(items => items.length) ?? 0 };
  });
  const root = new URL('/', page.url()).href;
  expect(audit).toEqual({ display: 'standalone', name: '黑金王朝', short: '黑金王朝',
    start: root, scope: root, registrations: 0,
    sizes: [['192x192', 192, 192], ['512x512', 512, 512], ['180x180', 180, 180]] });
  await menu(page);
  await expect(button(page, '添加到主屏幕')).toHaveCount(0);
  await expect(button(page, '沉浸阅读')).toBeVisible();
});

test('独立窗口标记不会搬运存档或凭证，同源新窗口与隔离存储分别核对', async ({ page, context, browser }) => {
  await seed(page, { history: longText, draft: '【旁白】在码头等船。', baseUrl: 'https://reading.invalid/v1' });
  await page.evaluate(async () => {
    const paths = ['/src/services/storage/saveRepository.ts', '/src/services/storage/worldbookLibrary.ts',
      '/src/services/ai/credentials.ts', '/src/presets/settings.ts', '/src/services/images/model.ts'];
    const [{ SaveRepository }, { WorldbookLibrary }, { CredentialVault }, { savePresetSettings }, { targetFor }] =
      await Promise.all(paths.map(path => import(path)));
    const repo = await SaveRepository.open();
    const { library } = await WorldbookLibrary.open();
    try {
      await repo.history.create('save-a', '江边收藏');
      await library.createBook('江畔风物');
      const { state, instance } = await repo.loadGame('save-a');
      const bytes = new Uint8Array(await (await fetch('/icons/hj-icon-192.png')).arrayBuffer());
      await repo.images.save({ saveId: state.saveId, createdAt: state.createdAt, instance },
        targetFor(state, 'player', state.protagonist.id), 'avatar', bytes);
      new CredentialVault(sessionStorage, localStorage).set('remembered', 'mock-persistent', true);
      savePresetSettings({ enabled: true, selected: 'peinture-1124', packages: {} });
    } finally { repo.close(); library.close(); }
  });
  const snapshot = (tab: Page) => tab.evaluate(async () => {
    const paths = ['/src/services/storage/saveRepository.ts', '/src/services/storage/worldbookLibrary.ts',
      '/src/services/ai/credentials.ts', '/src/services/ai/configuration.ts', '/src/presets/settings.ts', '/src/ui/settings/model.ts'];
    const [{ SaveRepository }, { WorldbookLibrary }, { CredentialVault }, { readAiConfig }, { readPresetSettings }, { settingsKey }] =
      await Promise.all(paths.map(path => import(path)));
    const repo = await SaveRepository.open();
    const { library } = await WorldbookLibrary.open();
    const vault = new CredentialVault(sessionStorage, localStorage);
    try {
      const config = readAiConfig(localStorage);
      return { backup: await repo.exportBackup(['save-a']), history: await repo.history.list('save-a'),
        channels: config.channels, settings: localStorage.getItem(settingsKey), presets: readPresetSettings(),
        worldbooks: (await library.listBooks()).books, remembered: vault.get('remembered') === 'mock-persistent',
        session: vault.get(config.channels[0].id) === 'mock-reading-key' };
    } finally { repo.close(); library.close(); }
  });
  const before = await snapshot(page);
  expect(before.history.nodes).toContainEqual(expect.objectContaining({ kind: 'manual' }));
  expect(before.backup[0].images.files).toHaveLength(1);
  expect(before.backup[0].draft.story.narrative).toContain('在码头等船');
  expect(before.presets.selected).toBe('peinture-1124');
  expect(before.worldbooks).toContainEqual(expect.objectContaining({ title: '江畔风物' }));
  expect(before.remembered && before.session).toBe(true);
  const standalone = await context.newPage();
  await standalone.setViewportSize({ width: 390, height: 844 });
  await standalone.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
  await standalone.goto(page.url());
  await menu(standalone);
  await expect(button(standalone, '添加到主屏幕')).toHaveCount(0);
  expect(await snapshot(standalone)).toEqual({ ...before, session: false });
  await standalone.close();
  const isolated = await browser.newPage();
  try {
    await isolated.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
    await isolated.goto(new URL('/', page.url()).href);
    expect(await isolated.evaluate(async () => {
      const path = '/src/services/storage/saveRepository.ts';
      const { SaveRepository } = await import(path);
      const repo = await SaveRepository.open();
      try {
        return { saves: await repo.list(), draft: await repo.loadDraft('save-a'),
          local: Object.keys(localStorage).filter(key => /settings|credential|story-presets|ai-config/.test(key)) };
      } finally { repo.close(); }
    })).toEqual({ saves: [], draft: undefined, local: [] });
  } finally { await isolated.close(); }
  expect(await snapshot(page)).toEqual(before);
});

test('模拟安全区和软键盘改变可视高度，正文和退出键都可用', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seed(page, { history: longText });
  const client = await context.newCDPSession(page);
  await client.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 47, bottom: 34, left: 12, right: 12 } });
  await enter(page);
  for (const height of [470, 768, 844]) {
    await page.evaluate(height => {
      Object.defineProperty(visualViewport, 'height', { value: height, configurable: true });
      visualViewport!.dispatchEvent(new Event('resize'));
    }, height);
    const controls = await page.locator('.reading-controls').boundingBox();
    expect(controls!.height).toBeLessThanOrEqual(46);
    await expect.poll(async () => (await reader(page).boundingBox())!.height).toBe(height - 81 - controls!.height);
    const exit = (await button(page, '退出沉浸阅读').boundingBox())!;
    expect(exit.y).toBeGreaterThanOrEqual(47);
    expect(exit.x + exit.width).toBeLessThanOrEqual(378);
    expect(await reader(page).evaluate(el => el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(height - 34);
  }
  await button(page, '退出沉浸阅读').click();
  await expect(page.locator('#player-input')).toBeInViewport();
});

async function runReadingTurn(page: Page, narrative: string, check: {
  preset?: string;
  captureAnchor?: boolean;
  stream: (append: (text: string) => void) => Promise<void>;
  draft: (stage: string) => Promise<void>;
  history: () => Promise<void>;
}) {
  await page.setViewportSize({ width: 390, height: 844 });
  const requests: string[] = [];
  const pending = new Map<string, ServerResponse>();
  const [planning, body, summary] = check.preset === 'creation-corridor-086' ? ['draft', 'now_plot', 'summary']
    : check.preset === 'peinture-1203' ? ['wave_plan', 'content', 'wave_summary'] : ['thinking', '正文', '短期记忆'];
  const frame = (content: string) => 'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n';
  const server = createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'content-type,authorization');
    if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }
    let data = '';
    for await (const chunk of req) data += String(chunk);
    const { model } = JSON.parse(data);
    requests.push(model);
    pending.set(model, res);
    if (model === 'story') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(frame(`<${planning}>承接场景。</${planning}><${body}>` + narrative));
    }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw Error('mock port missing');
    await seed(page, { baseUrl: `http://127.0.0.1:${address.port}/v1`, preset: check.preset });
    await expect(page).toHaveURL(/#game\/save-a$/);
    const navigations: string[] = [];
    page.on('framenavigated', frame => { if (frame === page.mainFrame()) navigations.push(frame.url()); });
    await openGameTools(page);
    // 抽屉测量输入栏并定位后才接收焦点。390px 的桌面项目也使用该抽屉。
    const drawer = page.getByRole('dialog', { name: '四阶段工作流', exact: true });
    await expect(drawer).toBeFocused();
    const start = drawer.getByRole('button', { name: '自动生成开局', exact: true });
    await expect(start).toBeInViewport({ ratio: 1 });
    await expect(start).toBeEnabled();
    if (check.captureAnchor) await page.screenshot({ path: test.info().outputPath('anchor-opening.png'), scale: 'css' });
    if (test.info().project.use.hasTouch) await start.tap();
    else await start.click();
    await closeWorkflowSheet(page);
    await expect(drawer).toBeHidden();
    await expect(page.getByTestId('stream-narrative')).toContainText('到岸了');
    const story = pending.get('story')!;
    await check.stream(text => story.write(frame(text)));
    story.write(frame(`</${body}><${summary}>抵达码头。</${summary}><变量规划>[]</变量规划>`));
    if (check.preset) story.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + '\n\n');
    story.end('data: [DONE]\n\n');
    for (const stage of ['variables', 'world']) {
      await expect.poll(() => pending.has(stage)).toBe(true);
      await check.draft(stage);
      const content = stage === 'variables' ? '<thinking>没有变化。</thinking><说明>抵达码头。</说明><命令></命令>'
        : JSON.stringify({ worldCommands: [], taskCommands: [], eventCommands: [], visibleHooks: [], unresolved: [] });
      pending.get(stage)!.writeHead(200, { 'Content-Type': 'application/json' })
        .end(JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] }));
    }
    await expect.poll(async () => (await stored(page)).state.turnNumber).toBe(1);
    await expect(reader(page).locator('.settled-story-content')).toBeVisible();
    await check.history();
    if (check.captureAnchor) await page.screenshot({ path: test.info().outputPath('anchor-history.png'), scale: 'css' });
    expect(navigations).toEqual([]);
    expect(requests).toEqual(['story', 'variables', 'world']);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}

test('真实流式传输、变量和场外阶段都能切换，读历史时继续追加，不刷新或重发', async ({ page }) => {
  let original = 0;
  await runReadingTurn(page, longText, {
    async stream(append) {
      const stream = page.getByTestId('stream-narrative');
      original = await marker(page, true);
      await enter(page);
      await expect.poll(async () => Math.abs(await marker(page) - original)).toBeLessThan(40);
      append('\n【旁白】靠岸的缆绳系好了。');
      await expect(stream).toContainText('缆绳');
      expect(Math.abs(await marker(page) - original)).toBeLessThan(40);
      await page.evaluate(() => {
        window.dispatchEvent(new Event('appinstalled'));
        navigator.serviceWorker?.dispatchEvent(new Event('controllerchange'));
      });
      await button(page, '退出沉浸阅读').click();
      await openStoryJump(page);
      await button(page, '回到底部').click();
      const distanceFromEnd = () => reader(page).evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop);
      await expect.poll(distanceFromEnd).toBeLessThan(2);
      await enter(page);
      await expect.poll(distanceFromEnd).toBeLessThan(2);
      await marker(page, true);
      await button(page, '退出沉浸阅读').click();
      await expect.poll(async () => Math.abs(await marker(page) - original)).toBeLessThan(40);
    },
    async draft() {
      await enter(page);
      await expect(reader(page).locator('.story-reading')).toContainText('缆绳');
      await button(page, '退出沉浸阅读').click();
    },
    async history() {
      await expect(reader(page).locator('.story-reading')).toContainText('缆绳');
      await expect.poll(async () => Math.abs(await marker(page) - original)).toBeLessThan(40);
    },
  });
});

// Measure the chosen occurrence itself, even when all paragraphs have identical text.
async function characterPosition(page: Page, phrase: string, occurrence: number, character: number | 'align') {
  return reader(page).evaluate((el, { phrase, occurrence, character }) => {
    const top = el.getBoundingClientRect().top + parseFloat(getComputedStyle(el).paddingTop);
    let seen = 0;
    for (const block of el.querySelectorAll('[data-testid=stream-narrative], .story-reading .prose')) {
      const node = block.firstChild as Text;
      for (let at = node.data.indexOf(phrase); at >= 0; at = node.data.indexOf(phrase, at + phrase.length)) {
        if (++seen !== occurrence) continue;
        const range = document.createRange();
        const measure = (index: number) => {
          range.setStart(node, at + index);
          range.setEnd(node, at + index + 1);
          return range.getBoundingClientRect();
        };
        // Remember the exact first character of the visible line. Other characters
        // on that line can legitimately wrap to the next one after rotation.
        let index = character === 'align' ? phrase.indexOf('木门') : character;
        if (character === 'align') {
          const line = measure(index).top;
          while (index > 0 && measure(index - 1).top === line) index--;
          el.scrollTop += line - top - 18;
        }
        const rect = measure(index);
        return { index, offset: rect.top - top, visible: rect.width > 0 && rect.top >= top && rect.bottom <= el.getBoundingClientRect().bottom };
      }
    }
    throw new Error(`找不到第 ${occurrence} 处「${phrase}」`);
  }, { phrase, occurrence, character });
}

const refrain = '天已经黑了，末班渡船还没有来。路灯一盏接一盏地亮起来，江面上只剩几只水鸟。' +
  '木门轻轻响了两声，隔着一层雨雾，我看见对岸的灯还亮着。等下一班船吧。';

const anchorCases: { kind: string; preset?: string; narrative: string }[] = [
  { kind: '同段重复文字', narrative: '【旁白】' + refrain.repeat(24) },
  { kind: '跨段相同台词', narrative: ('【旁白】雨还在下。\n【吴杰】  ' + refrain + '\n').repeat(24) },
  { kind: '呼噜呼噜状态与番外', preset: 'huluhulu-120', narrative: '【旁白】' + refrain.repeat(22) +
    '到岸了。<scene_status>渡口</scene_status><mini_theater>候船室</mini_theater>' + refrain.repeat(12) },
  { kind: '浪潮心声', preset: 'peinture-1203', narrative: '【旁白】' + refrain.repeat(6) +
    '<wave_mind>她想起了昨日的约定。</wave_mind>' + refrain.repeat(18) },
  { kind: '回廊正则', preset: 'creation-corridor-086', narrative: '【旁白】' + ('极其安静的夜里，一丝风也没有。' + refrain).repeat(24) },
];

for (const { kind, preset, narrative } of anchorCases) {
  test(`阅读锚点保留${kind}的后一次出现，流式转草稿再转历史`, { tag: '@ui-webkit' }, async ({ page }) => {
    const started = Date.now();
    let occurrence = 15;
    let index: number;
    const align = async () => {
      index = (await characterPosition(page, refrain, occurrence, 'align')).index;
    };
    const checkPosition = async () => {
      await expect.poll(async () => {
        const { offset, visible } = await characterPosition(page, refrain, occurrence, index);
        return visible ? Math.abs(offset - 18) : Infinity;
      }).toBeLessThan(2);
    };
    const checkReflow = async (width: number, height: number) => {
      await checkPosition();
      await enter(page);
      await checkPosition();
      await page.setViewportSize({ width, height });
      await checkPosition();
      await button(page, '退出沉浸阅读').click();
      await checkPosition();
    };
    const checkDisplay = async () => {
      const reading = reader(page).locator('.story-reading');
      if (preset === 'huluhulu-120') {
        await expect(reading.locator('.hulu-scene-status')).toContainText('渡口');
        await expect(reading.locator('.hulu-mini-theater')).toContainText('候船室');
      } else if (preset === 'peinture-1203') {
        await expect(reading.locator('.wave1203-appendix')).toContainText('昨日的约定');
      } else if (preset === 'creation-corridor-086') {
        await expect(reading).toContainText('安静的夜里，风也没有。');
        await expect(reading).not.toContainText('极其');
      }
    };
    await runReadingTurn(page, narrative + '\n【吴杰】到岸了。', {
      preset,
      captureAnchor: kind === '跨段相同台词',
      async stream() {
        if (preset === 'peinture-1203') await expect(page.getByTestId('stream-narrative')).toContainText('昨日的约定');
        if (preset === 'creation-corridor-086') await expect(page.getByTestId('stream-narrative')).toContainText('极其');
        await align();
        await openStoryJump(page);
        await expect(button(page, '回到底部')).toBeEnabled();
        await button(page, '跳转').click();
        await checkPosition();
      },
      async draft(stage) {
        if (stage === 'variables') {
          if (preset) expect((await stored(page)).draft.storyWriting.id).toBe(preset);
          await checkDisplay();
          await checkReflow(660, 390);
          // Move in the formatted draft so the history transition has its own anchor.
          occurrence = preset === 'huluhulu-120' ? 27 : 18;
          await align();
        }
        await checkPosition();
      },
      async history() {
        if (preset) expect((await stored(page)).state.journal.at(-1).storyPresetId).toBe(preset);
        await checkDisplay();
        await checkReflow(375, 740);
        await openSettings(page);
        await settingsCategory(page, '外观与提示音');
        const settings = page.getByRole('dialog', { name: '设置', exact: true });
        await settings.getByRole('group', { name: '正文字号' }).getByRole('button', { name: '大', exact: true }).click();
        await settings.getByRole('button', { name: '关闭资料界面', exact: true }).click();
        await checkPosition();
      },
    });
    if (kind === '跨段相同台词') console.log('reading-anchor', test.info().project.name, Date.now() - started, 'ms');
  });
}

test('阅读锚点在主动跟随时让位于最新字符，草稿和历史都保持文末可见', { tag: '@ui-webkit' }, async ({ page }) => {
  const atEnd = async () => {
    await expect.poll(async () => (await characterPosition(page, '到岸了', 1, 2)).visible).toBe(true);
  };
  await runReadingTurn(page, longText, {
    async stream() {
      await marker(page, true);
      await openStoryJump(page);
      await button(page, '回到底部').click();
      await atEnd();
      await enter(page);
      await atEnd();
    },
    draft: atEnd,
    async history() {
      await atEnd();
      await button(page, '退出沉浸阅读').click();
      await atEnd();
    },
  });
});

test('生成失败时显示恢复操作，保留已存草稿和预设专属段落', { tag: '@ui-webkit' }, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seed(page, { history: longText, draft: '【旁白】江面雾起。\n<scene_status>码头 · 傍晚</scene_status>\n<mini_theater>小船已经靠岸。</mini_theater>',
    writing: { source: 'preset', id: 'huluhulu-120', version: '1.2.0-heijin.1', configurationVersion: 4, configuration: 'a'.repeat(64) } });
  await page.evaluate(async () => {
    const paths = ['/src/services/storage/saveRepository.ts', '/src/domain/drafts.ts'];
    const [{ SaveRepository }, { startStageAttempt, TurnDraftSchema }] = await Promise.all(paths.map(path => import(path)));
    const repo = await SaveRepository.open();
    try {
      const draft = await repo.loadDraft('save-a');
      const attempt = await repo.saveDraft(startStageAttempt(draft, ['variables'], {
        useEntityStage: false, useVariableStage: true, useWorldStage: true,
      }), draft.draftRevision);
      await repo.saveDraft(TurnDraftSchema.parse({ ...attempt, draftRevision: attempt.draftRevision + 1,
        stageStatus: { ...attempt.stageStatus, variables: 'failed' },
        failures: [{ stage: 'variables', attempt: 1, storyRevision: attempt.storyRevision, errorCode: 'invalid_json', retryable: true }] }),
      attempt.draftRevision);
    } finally { repo.close(); }
  });
  await page.reload();
  const before = await stored(page);
  await enter(page);
  await expect(page.locator('.hulu-scene-status')).toContainText('码头 · 傍晚');
  const special = page.locator('.hulu-mini-theater');
  await special.locator('summary').click();
  await expect(special.locator('div')).toHaveText('小船已经靠岸。');
  const resume = page.getByRole('button', { name: /失败.*恢复操作/ });
  await expect(resume).toBeInViewport();
  await resume.click();
  await expect(button(page, '四阶段工作流详情')).toBeVisible();
  await expect(special.locator('div')).toBeVisible();
  expect(await stored(page)).toEqual(before);
});
