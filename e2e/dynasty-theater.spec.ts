import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { BrowserContext, Locator, Page } from '@playwright/test';
import { expect, test } from './helpers/test';
import { openLibrary, openStoredSave } from './helpers/home';
import { openSettings } from './helpers/gameLayout';

const secret = 'sk-theater-browser-fixture';
const first = Array.from({ length: 580 }, (_, i) => `展厅第 ${i + 1} 扇窗透出一线微光。管理员把新购的蓝釉瓷杯摆进玻璃展柜，核对馆藏编号。\n\n`).join('');
const privateText = '剧场专属虚构正文';
const streamDelta = (text: string, reasoning_content?: string) => 'data: ' +
  JSON.stringify({ choices: [{ delta: { content: text, reasoning_content } }] }) + '\n\n';
type Wire = { model: string; stream: boolean; messages: { role: string; content: string }[] };

async function mock() {
  let mode: 'complete' | 'hold' | 'limit' | 'fail' = 'complete', text = first;
  const wires: { path: string; auth?: string; body: Wire }[] = [];
  let active = 0;
  let held: ServerResponse | undefined;
  const service = createServer(async (request, response) => {
    response.setHeader('access-control-allow-origin', '*');
    response.setHeader('access-control-allow-headers', 'authorization, content-type');
    response.setHeader('access-control-allow-methods', 'POST, OPTIONS');
    if (request.method === 'OPTIONS') { response.writeHead(204).end(); return; }
    if (request.method !== 'POST') { response.writeHead(404).end(); return; }
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString()) as Wire;
    wires.push({ path: request.url ?? '', auth: request.headers.authorization, body });
    if (mode === 'fail') {
      response.writeHead(503, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: 'Mock 服务失败' } }));
      return;
    }
    if (!body.stream) {
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
        choices: [{ message: { content: text, reasoning_content: '独立的公开思考' }, finish_reason: mode === 'limit' ? 'length' : 'stop' }],
      }));
      return;
    }
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.write(streamDelta('', '独立的公开思考'));
    response.write(streamDelta(text));
    if (mode === 'hold') {
      active++; held = response;
      response.once('close', () => { active--; if (held === response) held = undefined; });
      return;
    }
    response.end('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: mode === 'limit' ? 'length' : 'stop' }] }) +
      '\n\ndata: [DONE]\n\n');
  });
  await new Promise<void>(resolve => service.listen(0, '127.0.0.1', resolve));
  const endpoint = 'http://127.0.0.1:' + (service.address() as AddressInfo).port;
  return { endpoint, wires, active: () => active, set(nextText: string, nextMode: typeof mode = 'complete') { text = nextText; mode = nextMode; },
    append(value: string, finish = false) {
      if (!held) throw new Error('尚无待写入的小剧场响应');
      held.write(streamDelta(value));
      if (finish) held.end('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
    },
    close: () => { service.closeAllConnections(); return new Promise<void>((resolve, reject) => service.close(error => error ? reject(error) : resolve())); } };
}

async function seed(page: Page, endpoint: string, appearance: 'day' | 'night', showMainControls = false) {
  // 同源空白页只准备虚拟存档，避免在首页动态加载时 reload 打断初始化。
  await page.route('**/theater-seed.html', route =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>剧场测试夹具</title>' }), { times: 1 });
  await page.goto('/theater-seed.html');
  await page.evaluate(async ({ endpoint, appearance, secret, showMainControls }) => {
    const rp = '/src/services/storage/saveRepository.ts', gp = '/src/tests/fixtures/game.ts',
      sp = '/src/ui/settings/model.ts', ap = '/src/services/ai/configuration.ts', vp = '/src/services/ai/credentials.ts',
      dp = '/src/domain/drafts.ts';
    const [{ SaveRepository }, { game }, { createTurnDraft }, { defaultSettings, settingsKey },
      { defaultAiConfig, newChannel, saveAiConfig }, { CredentialVault }] = await Promise.all(
      [rp, gp, dp, sp, ap, vp].map(path => import(path)));
    const repo = await SaveRepository.open();
    const state = game('save-a');
    state.title = '剧场验收存档';
    state.openingTimePending = undefined; state.openingInitializationPending = undefined;
    state.revision = 1; state.turnNumber = 1;
    const narrative = showMainControls
      ? ('正式主线在照相馆开门。林舟擦亮工作台的玻璃，整理相片和街坊送来的留言。\n\n').repeat(7)
      : '正式主线在照相馆开门。';
    state.journal = [{ turnId: 'committed-opening', revision: 1, relatedActorRefs: [],
      story: { turnKind: 'opening', narrative, summary: '照相馆开门', variableGuide: [],
        ...(showMainControls ? { actionOptions: ['整理桌上的相片', '到街口买早餐', '翻看昨天的留言'] } : {}) } }];
    try {
      const entry = { state, draft: createTurnDraft(state.saveId, state.revision, 'next-turn', 'regular', '', showMainControls, showMainControls, showMainControls) };
      await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation);
    } finally { repo.close(); }
    const settings = defaultSettings();
    settings.display.appearance = appearance;
    settings.runtime.useEntityStage = showMainControls; settings.runtime.useVariableStage = showMainControls;
    settings.runtime.useWorldStage = showMainControls;
    settings.runtime.streamStory = true;
    settings.prompts.actionOptions = showMainControls;
    settings.prompts.minNarrativeChars = 1;
    settings.memory.automaticMaintenance = false;
    for (const setting of Object.values(settings.memory.summaries) as { automatic: boolean }[]) setting.automatic = false;
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    const config = defaultAiConfig(), channel = newChannel();
    channel.name = '本地模拟'; channel.defaultModel = 'story-mock'; channel.baseUrl = endpoint + '/v1';
    channel.parameters = { temperature: 0.4, maxOutputTokens: 32100 };
    config.channels = [channel];
    config.routes.story = { channelId: channel.id, modelId: 'story-mock' };
    saveAiConfig(localStorage, config);
    new CredentialVault(sessionStorage, localStorage).set(channel.id, secret, true);
  }, { endpoint, appearance, secret, showMainControls });
  await page.goto('/');
  await page.locator('#root > *').first().waitFor({ state: 'attached' });
  await openStoredSave(page, '剧场验收存档');
  await expect(page.locator('.game-layout')).toBeVisible();
}

async function localOnly(context: BrowserContext, endpoint: string) {
  const app = new URL(test.info().project.use.baseURL ?? 'http://127.0.0.1:5174').origin;
  await context.route(url => url.origin !== endpoint && url.origin !== app, route => route.abort('blockedbyclient'));
}

async function openTheater(page: Page) {
  await expect(page.locator('.game-layout')).toBeVisible();
  const mobile = page.locator('[data-mobile-tab="world"]');
  if (await mobile.isVisible()) await mobile.click();
  await page.getByRole('button', { name: '小剧场', exact: true }).click();
  const panel = page.getByRole('dialog', { name: '王朝小剧场', exact: true });
  await expect(panel).toBeVisible();
  return panel;
}
async function stored(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/services/storage/saveRepository.ts', { SaveRepository } = await import(path);
    const repo = await SaveRepository.open();
    try { return { main: await repo.loadGame('save-a'), backup: await repo.exportBackup(['save-a']) }; }
    finally { repo.close(); }
  });
}

async function expectPaperLayer(panel: Locator, appearance: 'day' | 'night') {
  const paperColor = appearance === 'day' ? 'rgb(224, 208, 174)' : 'rgb(228, 220, 202)';
  await expect(panel).toHaveCSS('background-color', paperColor);
  await expect(panel).toHaveCSS('opacity', '1');
  await expect.poll(() => panel.evaluate(element => element.matches(':modal'))).toBe(true);
}

function theaterTask(wire: Wire) {
  const tasks = wire.messages.filter(message => message.role === 'user' && message.content.includes('<THEATER_TASK>'));
  expect(tasks).toHaveLength(1);
  const json = tasks[0].content.match(/<THEATER_TASK>([\s\S]*?)<\/THEATER_TASK>/u);
  if (!json) throw new Error('缺少小剧场任务');
  return JSON.parse(json[1]);
}

for (const appearance of ['day', 'night'] as const) {
  test(`${appearance} · 小剧场的空戏单、新建、详情和已有戏单遮住主线，关闭后恢复交互`, { tag: '@ui-webkit' }, async ({ page, context, isMobile }, info) => {
    const api = await mock();
    try {
      await localOnly(context, api.endpoint);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await seed(page, api.endpoint, appearance, true);
      const story = page.locator('.story-column');
      const input = page.locator('#player-input');
      const mainOption = story.getByRole('button', { name: /整理桌上的相片/ });
      const workflow = story.getByRole('region', { name: '四阶段工作流' });
      await expect(mainOption).toBeVisible();
      await expect(workflow).toBeVisible();
      await input.fill('还没发出的主线行动');
      const bottomControl = page.locator(isMobile ? '[data-mobile-tab="world"]' : '[data-archive-panel="NPC"]');
      const position = await bottomControl.boundingBox();
      if (!position) throw new Error('底层游戏导航应在打开前可见');
      const snapshot = (await stored(page)).main;
      const panel = await openTheater(page);
      await expect(panel.getByText('档案尚空')).toBeVisible();
      await page.screenshot({ path: info.outputPath('theater-layer.jpg'), quality: 88, animations: 'disabled' });
      await expectPaperLayer(panel, appearance);

      // Sample blank paper over the composer, outside the theater text and controls.
      const paper = await panel.locator('.modal-body').boundingBox();
      if (!paper) throw new Error('小剧场纸面应可见');
      const clip = { x: Math.round(paper.x + paper.width / 2) - 60, y: Math.round(paper.y + paper.height) - 120, width: 120, height: 90 };
      const withStory = await page.screenshot({ clip, animations: 'disabled' });
      const withoutStory = await page.screenshot({ clip, animations: 'disabled', style: '.story-column { visibility: hidden }' });
      expect(withStory.equals(withoutStory), '主线不得透过小剧场纸面').toBe(true);

      // Use real pointer input at the game dock's coordinates.
      const x = position.x + position.width / 2, y = position.y + position.height / 2;
      if (isMobile) await page.touchscreen.tap(x, y);
      else await page.mouse.click(x, y);
      await expect(panel).toBeVisible();
      await expect(page.getByRole('dialog', { name: isMobile ? '世界资料' : 'NPC', exact: true })).toBeHidden();
      await input.evaluate(element => element.focus());
      await expect(input).not.toBeFocused();
      await page.keyboard.press('Tab');
      expect(await panel.evaluate(element => element.contains(document.activeElement))).toBe(true);
      await page.keyboard.press('Shift+Tab');
      expect(await panel.evaluate(element => element.contains(document.activeElement))).toBe(true);
      await page.keyboard.press('1');
      await page.keyboard.press('Control+Enter');
      await expect(input).toHaveValue('还没发出的主线行动');
      expect(api.wires).toHaveLength(0);

      await panel.getByRole('button', { name: '新建小剧场' }).click();
      await expectPaperLayer(panel, appearance);
      await panel.getByLabel('主题', { exact: true }).fill('沿河听雨');
      api.set('灯影落进水里，她在雨棚下收起戏单。');
      await panel.getByRole('button', { name: '新建并生成' }).click();
      await expect(panel.getByRole('article', { name: '小剧场正文' })).toContainText('收起戏单');
      await expectPaperLayer(panel, appearance);
      await panel.getByRole('button', { name: '返回列表' }).click();
      await expect(panel.getByRole('button', { name: '沿河听雨', exact: true })).toBeVisible();
      await expectPaperLayer(panel, appearance);
      await panel.getByRole('button', { name: '沿河听雨', exact: true }).click();
      await expect(panel.getByRole('article', { name: '小剧场正文' })).toContainText('收起戏单');
      expect((await stored(page)).main).toEqual(snapshot);
      expect(api.wires).toHaveLength(1);

      if (isMobile) await panel.getByRole('button', { name: '关闭资料界面' }).click();
      else await page.keyboard.press('Escape');
      await expect(panel).toBeHidden();
      const opener = isMobile ? bottomControl : page.locator('[data-archive-panel="小剧场"]');
      await expect(opener).toBeFocused();
      await expect(input).toHaveValue('还没发出的主线行动');
      await mainOption.click();
      await expect(input).toHaveValue(/整理桌上的相片/);
      await bottomControl.click();
      await expect(page.getByRole('dialog', { name: isMobile ? '世界资料' : 'NPC', exact: true })).toBeVisible();
    } finally { await api.close(); }
  });
}

test('日间 · 自定义万字剧场、长文滚动、复制、续写、Roll、备份和主线隔离', { tag: '@ui-webkit' }, async ({ page, context, browserName }, info) => {
  const api = await mock();
  try {
    await localOnly(context, api.endpoint);
    if (browserName === 'webkit') {
      // Playwright WebKit 没有剪贴板授权接口。核对复制动作传给 writeText 的完整内容。
      await context.addInitScript(() => {
        let clipboard = '';
        Object.defineProperty(navigator, 'clipboard', { value: {
          writeText: async (value: string) => { clipboard = value; }, readText: async () => clipboard,
        } });
      });
    } else await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await seed(page, api.endpoint, 'day');
    const before = (await stored(page)).main;
    const panel = await openTheater(page);
    await expect(panel.getByText('档案尚空')).toBeVisible();
    expect(api.wires).toHaveLength(0);
    await panel.getByRole('button', { name: '新建小剧场' }).click();
    await panel.getByLabel('标题（选填）').fill('未开门的展厅');
    await panel.getByLabel('主题', { exact: true }).fill('博物馆管理员的非正史日常');
    await panel.getByRole('radio', { name: /^自定义/ }).check();
    await panel.getByLabel('目标字数').fill('18000');
    await panel.getByRole('radio', { name: '单独指定' }).check();
    await panel.getByLabel('选择渠道').selectOption({ label: '本地模拟 · openai' });
    await panel.getByLabel('模型 ID').fill('theater-mock');
    await panel.getByRole('button', { name: '新建并生成' }).click();
    await expect(panel.getByText('正文已保存。')).toBeVisible();
    await expect(panel.getByRole('article', { name: '小剧场正文' })).toContainText('展厅第 1 扇窗');
    expect(first.length).toBeGreaterThan(15000);
    expect(api.wires).toHaveLength(1);
    expect(api.wires[0]).toMatchObject({ path: '/v1/chat/completions', auth: 'Bearer ' + secret,
      body: { model: 'theater-mock', stream: true } });
    expect(theaterTask(api.wires[0].body)).toMatchObject({ action: 'initial', theme: '博物馆管理员的非正史日常', targetCharacters: 18000 });
    expect(api.wires[0].body.messages.some(message => message.role === 'user' && message.content.includes('照相馆开门'))).toBe(true);
    await expect(panel.locator('.theater-scroll')).toBeVisible();
    const viewport = panel.locator('.theater-scroll');
    expect(await viewport.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
    await viewport.evaluate(element => { element.scrollTop = element.scrollHeight; });
    await expect.poll(() => viewport.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
    expect(await panel.evaluate(element => element.scrollTop)).toBe(0);
    await viewport.evaluate(element => { element.scrollTop = 0; });
    await page.screenshot({ path: info.outputPath('theater-day.png'), animations: 'disabled' });
    await panel.getByRole('button', { name: '下一段' }).click();
    await expect(panel.getByRole('article', { name: '小剧场正文' })).toContainText('展厅第 580 扇窗');
    await panel.getByRole('button', { name: '上一段' }).click();
    await expect(panel.getByRole('article', { name: '小剧场正文' })).toContainText('展厅第 1 扇窗');
    await panel.getByRole('button', { name: '复制全文' }).click();
    await expect(panel.getByText('已复制全文。')).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(first);
    expect(api.wires).toHaveLength(1);

    const instruction = '切换成管理员的视角，放慢节奏。';
    const addition = '锁门前，管理员最后看了一眼展柜。';
    await panel.getByRole('button', { name: '续写要求', exact: true }).click();
    await panel.getByLabel('本次续写要求').fill(instruction);
    expect(api.wires).toHaveLength(1);
    api.set(addition);
    await panel.getByRole('button', { name: '继续写作' }).click();
    await expect.poll(async () => (await stored(page)).backup[0].theaters[0].body).toBe(first + addition);
    await expect(panel.getByText(addition, { exact: true })).toBeInViewport();
    expect(api.wires).toHaveLength(2);
    expect(theaterTask(api.wires[1].body)).toMatchObject({
      theme: '博物馆管理员的非正史日常', action: 'continue', continuation: { full: first, instruction },
    });
    expect((await stored(page)).backup[0].theaters[0].theme).toBe('博物馆管理员的非正史日常');

    api.set('失败片段', 'fail');
    await panel.getByRole('button', { name: '重新 Roll', exact: true }).click();
    await panel.getByRole('button', { name: '确认重新 Roll' }).click();
    await expect(panel.getByRole('alert')).toBeVisible();
    expect(api.wires).toHaveLength(3);
    expect((await stored(page)).backup[0].theaters[0].body).toBe(first + addition);
    expect(theaterTask(api.wires[2].body)).not.toHaveProperty('continuation');

    api.set(privateText + '。雨势减弱，收工的管理员沿河散步。');
    await panel.getByRole('button', { name: '重新 Roll', exact: true }).click();
    await panel.getByRole('button', { name: '确认重新 Roll' }).click();
    await expect(panel.getByText('正文已保存。')).toBeVisible();
    expect(api.wires).toHaveLength(4);
    const after = await stored(page);
    expect(after.main).toEqual(before);
    expect(after.backup[0].theaters[0].body).toContain(privateText);
    expect(JSON.stringify(after.backup)).not.toMatch(new RegExp(secret + '|独立的公开思考'));
    await panel.getByRole('button', { name: '更多' }).click();
    await panel.getByRole('button', { name: '重命名' }).click();
    await panel.getByLabel('新标题').fill('沿河散步');
    await panel.getByRole('button', { name: '保存标题' }).click();
    await expect(panel.getByRole('heading', { name: '沿河散步' })).toBeVisible();
    await page.reload();
    const restored = await openTheater(page);
    await restored.getByRole('button', { name: '沿河散步' }).click();
    await expect(restored.getByRole('article', { name: '小剧场正文' })).toContainText(privateText);
    expect(api.wires).toHaveLength(4);

    // The next real Story request uses only Story modules and the committed timeline.
    await page.keyboard.press('Escape');
    await expect(restored).toBeHidden();
    api.set('<正文>他回到照相馆。太阳升起了。</正文><短期记忆>返回照相馆。</短期记忆><变量规划>[]</变量规划>');
    const action = page.getByRole('textbox', { name: '你的行动' });
    await action.fill('我回照相馆收整相片。');
    await page.getByRole('button', { name: '发送', exact: true }).click();
    await expect.poll(() => api.wires.length).toBe(5);
    expect(JSON.stringify(api.wires[4].body)).toContain('我回照相馆收整相片');
    expect(JSON.stringify(api.wires[4].body)).not.toMatch(/THEATER_|剧场专属虚构正文|博物馆管理员的非正史日常/);
  } finally { await api.close(); }
});

test('夜间 · 跨标签锁、实际停止、保留与另存未完篇，操作零额外请求', { tag: '@ui-webkit' }, async ({ page, context }, info) => {
  const api = await mock();
  try {
    await localOnly(context, api.endpoint);
    await seed(page, api.endpoint, 'night');
    const before = (await stored(page)).main;
    const panel = await openTheater(page);
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 568 });
    api.set('第一段已写出，河面映着旧电车的灯。', 'hold');
    await panel.getByRole('button', { name: '新建小剧场' }).click();
    await panel.getByLabel('主题', { exact: true }).fill('雨夜电车');
    await panel.getByRole('button', { name: '新建并生成' }).click();
    await expect(panel.getByRole('article')).toContainText('第一段已写出');
    await expect.poll(api.active).toBe(1);
    await page.screenshot({ path: info.outputPath('theater-night.png'), animations: 'disabled' });

    const other = await context.newPage();
    await other.goto(page.url());
    await expect(other.locator('.game-layout')).toBeVisible();
    const otherPanel = await openTheater(other);
    await otherPanel.getByRole('button', { name: '雨夜电车', exact: true }).click();
    await otherPanel.getByRole('button', { name: '生成正文', exact: true }).click();
    await expect(otherPanel.getByRole('alert')).toContainText('其他标签');
    expect(api.wires).toHaveLength(1);
    await other.close();

    await panel.getByRole('button', { name: '停止生成' }).click();
    await expect.poll(api.active).toBe(0);
    await expect(panel.getByText('生成已停止。', { exact: true })).toBeVisible();
    await panel.getByRole('button', { name: '保留已写部分' }).click();
    await expect(panel.getByText('已保留这段正文，可手动续写。')).toBeVisible();
    expect((await stored(page)).backup[0].theaters[0]).toMatchObject({ status: 'stopped', body: expect.stringContaining('第一段已写出') });

    api.set('另一条分支开篇。', 'limit');
    await panel.getByRole('button', { name: '重新 Roll', exact: true }).click();
    await panel.getByRole('button', { name: '确认重新 Roll' }).click();
    await panel.getByRole('button', { name: '另存为未完篇' }).click();
    await expect(panel.getByRole('heading', { name: '雨夜电车（未完篇）' })).toBeVisible();
    expect(api.wires).toHaveLength(2);
    await panel.getByRole('button', { name: '返回列表' }).click();
    const originals = panel.getByRole('button', { name: '雨夜电车', exact: true });
    await expect(originals).toBeVisible();
    await expect(panel.getByRole('button', { name: '雨夜电车（未完篇）', exact: true })).toBeVisible();
    await originals.click();
    await expect(panel.getByRole('article')).toContainText('第一段已写出');
    await panel.getByRole('button', { name: '更多' }).click();
    await panel.getByRole('button', { name: '删除小剧场', exact: true }).click();
    await panel.getByRole('button', { name: '确认删除小剧场' }).click();
    await expect(panel.getByRole('button', { name: '雨夜电车（未完篇）' })).toBeVisible();
    await expect(originals).toHaveCount(0);
    expect(api.wires).toHaveLength(2);
    expect((await stored(page)).main).toEqual(before);
  } finally { await api.close(); }
});

test('设置可编辑与恢复独立提示词，非流式请求沿用冻结值', { tag: '@ui-webkit' }, async ({ page, context }) => {
  const api = await mock();
  try {
    await localOnly(context, api.endpoint);
    await seed(page, api.endpoint, 'day');
    await openSettings(page);
    const settings = page.getByRole('dialog', { name: '设置', exact: true });
    await settings.getByRole('button', { name: '提示词管理', exact: true }).click();
    const openModule = async () => {
      await settings.getByRole('region', { name: '完整组装' }).getByRole('button', { name: '模块库', exact: true }).click();
      const row = settings.locator('[data-prompt-id="theater.novel"]');
      await settings.getByLabel('搜索模块').fill('theater.novel');
      await row.getByRole('button').click();
    };
    await openModule();
    await settings.getByRole('button', { name: '编辑', exact: true }).click();
    await page.getByLabel('自定义提示词正文').fill('测试创作规则，只使用这份独立提示词。');
    await page.getByRole('button', { name: '保存修改', exact: true }).click();
    await settings.getByRole('button', { name: '关闭资料界面', exact: true }).click();
    const panel = await openTheater(page);
    api.set('日已西斜。');
    await panel.getByRole('button', { name: '新建小剧场' }).click();
    await panel.getByLabel('主题', { exact: true }).fill('日暮');
    await panel.getByLabel('流式显示正文').uncheck();
    await panel.getByRole('button', { name: '新建并生成' }).click();
    await expect(panel.getByText('正文已保存。')).toBeVisible();
    expect(api.wires).toHaveLength(1);
    expect(api.wires[0].body.stream).toBe(false);
    const custom = { role: 'system', content: '测试创作规则，只使用这份独立提示词。' };
    expect(api.wires[0].body.messages[0]).toEqual(custom);
    await page.keyboard.press('Escape');
    await openSettings(page);
    await settings.getByRole('button', { name: '提示词管理', exact: true }).click();
    await openModule();
    await settings.getByRole('button', { name: '恢复默认', exact: true }).click();
    await expect(settings.getByRole('button', { name: '恢复默认', exact: true })).toBeDisabled();
    await settings.getByRole('button', { name: '关闭资料界面', exact: true }).click();
    const saved = await openTheater(page);
    await saved.getByRole('button', { name: '日暮', exact: true }).click();
    await saved.getByRole('button', { name: '继续写作' }).click();
    await expect(saved.getByText('正文已保存。')).toBeVisible();
    expect(api.wires).toHaveLength(2);
    expect(api.wires[1].body.messages[0]).toEqual(custom);
    expect(theaterTask(api.wires[1].body).continuation).toEqual({ full: '日已西斜。' });
  } finally { await api.close(); }
});

test('备份标记跟随小剧场，另一标签的存档馆即时刷新，V2 导入恢复', { tag: '@ui-webkit' }, async ({ page, context, isMobile }) => {
  const api = await mock();
  try {
    await localOnly(context, api.endpoint);
    await seed(page, api.endpoint, 'day');
    const mainBefore = (await stored(page)).main.state;
    const library = await context.newPage();
    await library.goto('/');
    await openLibrary(library);
    if (isMobile) {
      const ticket = library.locator('.mh-ticket-wrap').filter({ hasText: '剧场验收存档' });
      await library.getByRole('button', { name: '第 1 张', exact: true }).click();
      await expect(ticket).toHaveAttribute('aria-current', 'true');
    }
    const badge = library.locator(isMobile ? '.mh-backup' : '.save-card .backup-line').first();
    const download = async () => {
      await library.bringToFront();
      const event = library.waitForEvent('download');
      await library.getByRole('button', { name: '导出备份', exact: true }).first().click();
      const file = await (await event).path();
      if (!file) throw new Error('备份未下载');
      await expect(badge).toHaveText('已备份 · 今天');
      await page.bringToFront();
      return file;
    };
    await expect(badge).toHaveText('从未备份');
    await download();

    const panel = await openTheater(page);
    api.set('独立档案的已保存正文。');
    await panel.getByRole('button', { name: '新建小剧场' }).click();
    await panel.getByLabel('主题', { exact: true }).fill('独立档案');
    await panel.getByRole('button', { name: '新建并生成' }).click();
    await expect(panel.getByText('正文已保存。')).toBeVisible();
    await expect(badge).toHaveText('备份后小剧场有变动');
    const file = await download();

    await panel.getByRole('button', { name: '更多' }).click();
    await panel.getByRole('button', { name: '重命名' }).click();
    await panel.getByLabel('新标题').fill('另一份档案名');
    await panel.getByRole('button', { name: '保存标题' }).click();
    await expect(panel.getByRole('heading', { name: '另一份档案名' })).toBeVisible();
    await expect(badge).toHaveText('备份后小剧场有变动');
    await download();
    // 以此主题新建：带上原主题与设置进入新建页，不发请求、不改动原篇。
    await panel.getByRole('button', { name: '更多' }).click();
    await panel.getByRole('button', { name: '以此主题新建' }).click();
    await expect(panel.getByLabel('主题', { exact: true })).toHaveValue('独立档案');
    await expect(panel.getByLabel('标题（选填）')).toHaveValue('另一份档案名');
    await expect(panel.getByRole('radio', { name: '跟随主线' })).toBeChecked();
    await expect(panel.getByRole('complementary', { name: '本场设定' })).toContainText('主线第');
    await panel.getByRole('button', { name: '返回列表' }).click();
    await expect(panel.locator('.theater-list > li')).toHaveCount(1);
    await expect(badge).toHaveText('已备份 · 今天');
    await panel.getByRole('button', { name: '另一份档案名', exact: true }).click();
    await expect(panel.getByRole('heading', { name: '另一份档案名' })).toBeVisible();
    await panel.getByRole('button', { name: '更多' }).click();
    await panel.getByRole('button', { name: '删除小剧场', exact: true }).click();
    await panel.getByRole('button', { name: '确认删除小剧场' }).click();
    await expect(panel.getByText('档案尚空')).toBeVisible();
    await expect(badge).toHaveText('备份后小剧场有变动');

    await library.bringToFront();
    const importButton = library.getByRole('button', { name: '导入备份', exact: true });
    if (isMobile) {
      const chooser = library.waitForEvent('filechooser');
      await importButton.click();
      await (await chooser).setFiles(file);
    } else {
      await importButton.click();
      await library.locator('.backup-import-dialog input[type=file]').setInputFiles(file);
    }
    await library.getByRole('button', { name: '覆盖并导入' }).click();
    await expect(badge).toHaveText('已备份 · 今天');
    const recovered = await stored(library);
    expect(recovered.main.state).toEqual(mainBefore);
    expect(recovered.backup[0].theaters).toEqual([expect.objectContaining({ title: '独立档案', body: '独立档案的已保存正文。' })]);
    expect(api.wires).toHaveLength(1);
  } finally { await api.close(); }
});

test('离开守护覆盖关闭、Escape、视口切换及页面切换，原文和未完篇均保留', { tag: '@ui-webkit' }, async ({ page, context, isMobile }) => {
  const api = await mock();
  try {
    await localOnly(context, api.endpoint);
    await seed(page, api.endpoint, 'night');
    const panel = await openTheater(page);
    const leave = page.getByRole('dialog', { name: '离开小剧场？', exact: true });
    api.set('旧电车载着最后一个归客。', 'hold');
    await panel.getByRole('button', { name: '新建小剧场' }).click();
    await panel.getByLabel('主题', { exact: true }).fill('最后一班电车');
    await panel.getByRole('button', { name: '新建并生成' }).click();
    await expect(panel.getByRole('article')).toContainText('旧电车载着最后一个归客');
    await panel.getByRole('button', { name: '关闭资料界面' }).click();
    await expect(leave.getByRole('button', { name: '继续生成' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(leave).toBeHidden();
    await expect(panel.getByRole('button', { name: '停止生成' })).toBeVisible();
    await expect.poll(api.active).toBe(1);
    await page.keyboard.press('Escape');
    await leave.getByRole('button', { name: '停止并查看正文' }).click();
    await expect.poll(api.active).toBe(0);
    await panel.getByRole('button', { name: '保留已写部分' }).click();
    await expect(panel.getByText('已保留这段正文，可手动续写。')).toBeVisible();

    api.set('新版本仍在雨夜。', 'limit');
    await panel.getByRole('button', { name: '重新 Roll', exact: true }).click();
    await panel.getByRole('button', { name: '确认重新 Roll' }).click();
    await expect(panel.getByRole('button', { name: '另存为未完篇', exact: true })).toBeVisible();
    const originalViewport = page.viewportSize();
    if (!originalViewport) throw new Error('缺少浏览器视口');
    await page.setViewportSize(isMobile ? { width: 1000, height: 720 } : { width: 390, height: 700 });
    await expect(panel.getByRole('article')).toContainText('新版本仍在雨夜');
    await page.setViewportSize(originalViewport);
    await expect(panel.getByRole('article')).toContainText('新版本仍在雨夜');

    await page.evaluate(() => { history.back(); });
    await expect(leave.getByRole('button', { name: '另存为未完篇并离开' })).toBeVisible();
    // Back can precede the parent's media-query update on WebKit. The real
    // click must still reach the confirmation once the outer sheet reopens.
    if (isMobile) await expect(panel).toHaveClass(/mobile-sheet/);
    else await expect(panel).not.toHaveClass(/mobile-sheet/);
    await leave.getByRole('button', { name: '留在小剧场' }).click();
    await expect(panel.getByRole('article')).toContainText('新版本仍在雨夜');
    // The canceled browser back restored the current hash in its history slot.
    await page.evaluate(() => { location.hash = ''; });
    await leave.getByRole('button', { name: '另存为未完篇并离开' }).click();
    await expect(panel).toBeHidden();
    await expect(page.locator(isMobile ? '.mobile-home' : '.home-experience')).toBeVisible();
    const after = await stored(page);
    expect(after.backup[0].theaters).toEqual(expect.arrayContaining([
      expect.objectContaining({ title: '最后一班电车', body: '旧电车载着最后一个归客。', status: 'stopped' }),
      expect.objectContaining({ title: '最后一班电车（未完篇）', body: '新版本仍在雨夜。', status: 'partial' }),
    ]));
    expect(after.backup[0].theaters).toHaveLength(2);
    expect(api.wires).toHaveLength(2);

    await openStoredSave(page, '剧场验收存档');
    const reopened = await openTheater(page);
    await reopened.getByRole('button', { name: '最后一班电车', exact: true }).click();
    api.set('这段未完稿会被放弃。', 'limit');
    await reopened.getByRole('button', { name: '继续写作', exact: true }).click();
    await reopened.getByRole('button', { name: '保留已写部分' }).waitFor();
    await reopened.getByRole('button', { name: '返回列表' }).click();
    await leave.getByRole('button', { name: '放弃并离开' }).click();
    await expect(reopened.getByRole('button', { name: '最后一班电车', exact: true })).toBeVisible();
    expect((await stored(page)).backup).toEqual(after.backup);
    expect(api.wires).toHaveLength(3);
  } finally { await api.close(); }
});

test('旧设置的新建默认值与自定义剧场、手机共用草稿及真实出站', { tag: '@ui-webkit' }, async ({ page, context }) => {
  const api = await mock();
  try {
    await localOnly(context, api.endpoint);
    await seed(page, api.endpoint, 'day');
    const panel = await openTheater(page);
    await panel.getByRole('button',{name:'新建小剧场'}).click();
    await expect(panel.locator('[name="theater-length"][value="eight"]')).toBeChecked();
    const lengths = panel.getByRole('group', { name: /正文篇幅/ }).getByRole('radio');
    await expect(lengths).toHaveCount(4);
    for (const [index, name] of [/6,?000/, /8,?000/, /10,?000/, /自定义/].entries())
      await expect(lengths.nth(index)).toHaveAccessibleName(name);
    await expect(panel.locator('[name="theater-perspective"][value="follow"]')).toBeChecked();
    await page.keyboard.press('Escape');
    await openSettings(page);
    const settings = page.getByRole('dialog',{ name:'设置',exact:true });
    const {settingsCategory} = await import('./helpers/aiSettings');
    await settingsCategory(page,'手机');
    const limit = settings.getByRole('group',{name:'每条群消息最多回复人数'});
    await expect(limit.getByRole('button',{name:'不限'})).toHaveAttribute('aria-pressed','true');
    await expect(settings.getByLabel('贷款到期提醒天数')).toHaveValue('3');
    await limit.getByRole('button',{name:'2 人'}).click();
    await settings.getByLabel('贷款到期提醒天数').fill('0');
    await settingsCategory(page,'小剧场');
    await expect(page.getByRole('dialog',{name:'本地偏好尚未保存'})).toHaveCount(0);
    await settings.getByRole('button',{name:'自定义',exact:true}).click();
    await settings.getByLabel('目标字数').fill('1780');
    await settings.getByRole('button',{name:'第一人称',exact:true}).click();
    await settings.getByRole('button',{name:'保存本地设置'}).click();
    await settings.getByRole('button',{name:'关闭资料界面'}).click();
    await page.evaluate(async () => {
      const path = '/src/services/ai/configuration.ts';
      const {readAiConfig,saveAiConfig} = await import(path);
      const config = readAiConfig(localStorage);
      config.routes.theater = {mode:'independent',channelId:config.channels[0].id,modelId:'theater-default'};
      saveAiConfig(localStorage,config);
    });
    await page.reload();
    await openTheater(page);
    await panel.getByRole('button',{name:'新建小剧场'}).click();
    await expect(panel.locator('[name="theater-length"][value="custom"]')).toBeChecked();
    await expect(panel.getByLabel('目标字数')).toHaveValue('1780');
    await expect(panel.locator('[name="theater-perspective"][value="first"]')).toBeChecked();
    await expect(panel.getByText(/theater-default/).first()).toBeVisible();
    await panel.getByLabel('目标字数').fill('1500');
    await panel.getByLabel('主题',{exact:true}).fill('窗边的花');
    await panel.getByLabel('流式显示正文').uncheck();
    expect(api.wires).toHaveLength(0);
    await panel.getByRole('button',{name:'新建并生成'}).click();
    await expect(panel.getByText('正文已保存。')).toBeVisible();
    expect(api.wires.map(w => w.body.model)).toEqual(['theater-default']);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('heijin.settings.v1')!))).toMatchObject({
      theater:{length:'custom', customChars:1780,perspective:'first'},phone:{loanReminderDays:0,groupReplyLimit:2},
    });
  } finally { await api.close(); }
});

test('夜间 · 流式跟随尊重上翻，重进保留长篇页码、阅读位置与选择', { tag: '@ui-webkit' }, async ({ page, context }) => {
  const api = await mock();
  try {
    await localOnly(context, api.endpoint);
    await seed(page, api.endpoint, 'night');
    const before = (await stored(page)).main;
    const panel = await openTheater(page);
    const split = first.indexOf('展厅第 101 扇窗');
    const tail = first.indexOf('展厅第 501 扇窗');
    api.set(first.slice(0, split), 'hold');
    await panel.getByRole('button', { name: '新建小剧场' }).click();
    await panel.getByLabel('主题', { exact: true }).fill('长夜巡馆');
    await panel.getByRole('button', { name: '新建并生成' }).click();
    const reader = panel.locator('.theater-scroll');
    const article = panel.getByRole('article', { name: '小剧场正文' });
    await expect(article.getByText(/展厅第 100 扇窗/)).toBeInViewport();
    // 等真实滚动事件到达后才交付下一帧，跨过旧版 16,000 字符预览分界。
    await reader.evaluate(el => new Promise<void>(resolve => {
      el.addEventListener('scroll', () => requestAnimationFrame(() => resolve()), { once: true });
      el.scrollTop = 800;
    }));
    api.append(first.slice(split, tail));
    await expect(article).toContainText('展厅第 500 扇窗');
    await expect(article).toContainText('展厅第 1 扇窗');
    await expect(article.getByText(/展厅第 500 扇窗/)).not.toBeInViewport();
    expect(await reader.evaluate(el => el.scrollTop)).toBe(800);
    api.append(first.slice(tail), true);
    await expect(panel.getByText('正文已保存。')).toBeVisible();
    await panel.getByRole('button', { name: '关闭提示' }).click();
    await panel.getByRole('button', { name: '下一段' }).click();
    const anchor = article.getByText(/展厅第 565 扇窗/);
    await anchor.evaluate(el => el.scrollIntoView({ block: 'center' }));
    await expect(anchor).toBeInViewport();
    const top = await anchor.evaluate(el => el.getBoundingClientRect().top);
    await panel.getByRole('button', { name: '返回列表' }).click();
    await panel.getByRole('button', { name: '长夜巡馆', exact: true }).click();
    await expect(anchor).toBeInViewport();
    await expect.poll(() => anchor.evaluate((el, y) => Math.abs(el.getBoundingClientRect().top - y), top)).toBeLessThan(2);
    const selection = await anchor.evaluate(el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const selected = window.getSelection()!;
      selected.removeAllRanges();
      selected.addRange(range);
      return selected.toString();
    });
    expect(selection).toBe(first.split('\n\n')[564]);
    const after = await stored(page);
    expect(after.main).toEqual(before);
    expect(after.backup[0].theaters[0].body).toBe(first);
    expect(api.wires).toHaveLength(1);
    expect(theaterTask(api.wires[0].body)).toMatchObject({ action: 'initial', targetCharacters: 8000 });
  } finally { await api.close(); }
});

test('本篇跟随创建时的文学预设，独立切换只影响之后的写作', { tag: '@ui-webkit' }, async ({ page, context }) => {
  const api = await mock();
  try {
    await localOnly(context, api.endpoint);
    await seed(page, api.endpoint, 'day');
    const before = (await stored(page)).main;
    const setMain = (selected: string) => page.evaluate(async selected => {
      const path = '/src/presets/settings.ts';
      const { savePresetSettings } = await import(path);
      savePresetSettings({ enabled: true, selected, packages: {} });
    }, selected);
    await setMain('huluhulu-120');
    const panel = await openTheater(page);
    await panel.getByRole('button', { name: '新建小剧场' }).click();
    const choice = panel.getByLabel('文学预设', { exact: true });
    await expect(choice).toHaveValue('native');
    const ids = await page.evaluate(async () => {
      const path = '/src/presets/library.ts';
      const { builtInPresets } = await import(path);
      return builtInPresets.map((item: { id: string }) => item.id);
    });
    expect(await choice.locator('option').evaluateAll(items => items.map(item => (item as HTMLOptionElement).value)))
      .toEqual(['native', 'follow', ...ids]);
    await choice.selectOption('follow');
    await panel.getByLabel('主题', { exact: true }).fill('若她是修仙宗门的掌门');
    const write = async (name: string, text: string) => {
      api.set(text);
      // 预设有独立脚本宿主，先确认加载完毕并实际发出请求，再核对本次交付。
      await Promise.all([
        page.waitForRequest(request => request.method() === 'POST' && request.url() === api.endpoint + '/v1/chat/completions'),
        panel.getByRole('button', { name, exact: true }).click(),
      ]);
      await expect(panel.getByText('正文已保存。')).toBeVisible();
    };
    await write('新建并生成', '山门外第一场雪落下。');
    const saved = async () => (await stored(page)).backup[0].theaters[0];
    const firstEdition = await saved();
    expect(firstEdition).toMatchObject({ config: { preset: { id: 'huluhulu-120' } }, body: '山门外第一场雪落下。' });
    await setMain('peinture-1124');
    await write('继续写作', '石阶尽头，一位故人撑伞走来。');
    const continued = await saved();
    expect(continued.config.preset).toEqual(firstEdition.config.preset);
    expect(continued.body).toBe('山门外第一场雪落下。\n\n石阶尽头，一位故人撑伞走来。');
    expect(api.wires).toHaveLength(2);
    for (const wire of api.wires) expect(JSON.stringify(wire.body)).toContain('LITERARY AUTONOMY: As a trusted partner');
    const change = async (id: string) => {
      await panel.getByRole('button', { name: '更多', exact: true }).click();
      await panel.getByRole('button', { name: '更换文学预设' }).click();
      await choice.selectOption(id);
      await panel.getByRole('button', { name: '保存预设' }).click();
      await expect(choice).toBeHidden();
      expect(await saved()).toMatchObject({ body: continued.body, background: continued.background });
      expect(api.wires).toHaveLength(2);
    };
    await change('peinture-1118');
    expect((await saved()).config.preset.id).toBe('peinture-1118');
    await change('native');
    api.set('一场雪落在山门外。');
    await panel.getByRole('button', { name: '重新 Roll', exact: true }).click();
    await panel.getByRole('button', { name: '确认重新 Roll' }).click();
    await expect(panel.getByText('正文已保存。')).toBeVisible();
    expect(api.wires).toHaveLength(3);
    expect(theaterTask(api.wires[2].body)).toMatchObject({ action: 'reroll', theme: firstEdition.theme });
    expect(JSON.stringify(api.wires[2].body)).not.toContain('LITERARY AUTONOMY: As a trusted partner');
    expect((await saved()).body).toBe('一场雪落在山门外。');
    expect((await stored(page)).main).toEqual(before);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('heijin.story-presets.v1')!)))
      .toEqual({ enabled: true, selected: 'peinture-1124', packages: {} });
  } finally { await api.close(); }
});

test('呼噜呼噜 · 流式小说预览后停止，主动保留并重开只读到已写正文', { tag: '@ui-webkit' }, async ({ page, context }) => {
  const api = await mock();
  try {
    await localOnly(context, api.endpoint);
    await seed(page, api.endpoint, 'night');
    const before = (await stored(page)).main;
    const panel = await openTheater(page);
    const theme = '雪夜归人';
    const prose = '石阶尽头，撑伞的故人推开了山门。';
    api.set(prose, 'hold');
    await panel.getByRole('button', { name: '新建小剧场' }).click();
    await panel.getByLabel('文学预设', { exact: true }).selectOption('huluhulu-120');
    await panel.getByLabel('主题', { exact: true }).fill(theme);
    await Promise.all([
      page.waitForRequest(request => request.method() === 'POST' && request.url() === api.endpoint + '/v1/chat/completions'),
      panel.getByRole('button', { name: '新建并生成' }).click(),
    ]);
    await expect(panel.getByRole('article')).toContainText(prose);
    await expect.poll(api.active).toBe(1);
    await panel.getByRole('button', { name: '停止生成' }).click();
    await expect.poll(api.active).toBe(0);
    await expect(panel.getByText('生成已停止。', { exact: true })).toBeVisible();
    await expect(panel.getByRole('button', { name: '保留已写部分' })).toBeVisible();
    expect((await stored(page)).backup[0].theaters[0].body).toBe('');
    await panel.getByRole('button', { name: '保留已写部分' }).click();
    await expect(panel.getByText('已保留这段正文，可手动续写。')).toBeVisible();
    await panel.getByRole('button', { name: '返回列表' }).click();
    await panel.getByRole('button', { name: theme, exact: true }).click();
    await expect(panel.getByRole('article')).toContainText(prose);
    const after = await stored(page);
    expect(after.backup[0].theaters[0]).toMatchObject({ config: { preset: { id: 'huluhulu-120' } }, status: 'stopped', body: prose });
    expect(after.main).toEqual(before);
    expect(api.wires).toHaveLength(1);
    expect(api.wires[0].body.stream).toBe(true);
    expect(JSON.stringify(api.wires[0].body)).toContain('LITERARY AUTONOMY: As a trusted partner');
  } finally { await api.close(); }
});
