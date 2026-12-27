import { goToCreationStep } from './helpers/creation';
import { expect, test } from './helpers/test';
import { workflowTrigger, workflowSummary, openWorkflow, openWorkflowDiagnostics, openWorldArchive, openProfile, goHome, openWorkflowStage, closeWorkflowSheet } from './helpers/gameLayout';
import type { Page } from '@playwright/test';
import { PRODUCT_VERSION } from '../src/app/product';
import { settingsCategory } from './helpers/aiSettings';

async function seed(page: Page, mode: 'long' | 'complete' | 'history' | 'empty' = 'long') {
  await page.goto('/');
  const before = await page.evaluate(async (mode) => {
    const storagePath = '/src/services/storage/saveRepository.ts', worldPath = '/src/tests/fixtures/world.ts',
      historyPath = '/src/tests/fixtures/history.ts', draftPath = '/src/domain/drafts.ts', turnPath = '/src/tests/fixtures/turn.ts',
      configPath = '/src/services/ai/configuration.ts', credentialsPath = '/src/services/ai/credentials.ts', settingsPath = '/src/ui/settings/model.ts';
    const { SaveRepository } = await import(storagePath), { worldState } = await import(worldPath), { historyState } = await import(historyPath),
      { createTurnDraft, rerollStory } = await import(draftPath), { completeDraft } = await import(turnPath),
      { defaultAiConfig, newChannel, saveAiConfig } = await import(configPath), { CredentialVault } = await import(credentialsPath),
      { defaultSettings, settingsKey } = await import(settingsPath);
    const settings = defaultSettings(); settings.prompts.minNarrativeChars = 5; settings.prompts.actionOptions = false;
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    const channel = newChannel(), config = defaultAiConfig(); channel.baseUrl = 'https://layout.mock.invalid/v1';
    config.channels = [channel]; config.routes.story = { channelId: channel.id, modelId: 'mock-story' };
    saveAiConfig(localStorage, config); new CredentialVault(sessionStorage, localStorage).set(channel.id, 'mock-layout-key');
    const source = mode === 'history' ? historyState() : worldState();
    source.protagonist.healthText = '身体状态保持稳定，需要适时休息。'.repeat(50);
    const repo = await SaveRepository.open();
    // 隔离测试上下文中写入真实旧 M4 历史夹具；生产代码没有该入口。
    if (mode === 'history') await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('heijinwangchao'); request.onerror = () => reject(request.error);
      request.onsuccess = () => { const db = request.result, tx = db.transaction('saves', 'readwrite');
        tx.objectStore('saves').put(source); tx.oncomplete = () => { db.close(); resolve(); }; tx.onabort = () => { db.close(); reject(tx.error); }; };
    });
    const state = mode === 'history' ? await repo.load(source.saveId) : await repo.create(source);
    if (mode === 'complete') await completeDraft(repo);
    else {
      const initial = createTurnDraft(state.saveId, state.revision, 'layout-turn', state.turnNumber ? 'regular' : 'opening', '观察周围');
      await repo.saveDraft(initial, null);
      if (mode !== 'empty') await repo.saveDraft(rerollStory(initial, { turnKind: initial.turnKind, narrative: '【旁白】城市的灯光依次亮起。你望向街道，行人从身边经过。\n\n'.repeat(160), summary: '主角观察街道。', variableGuide: [] }), 0);
    }
    const result = { state, draft: await repo.loadDraft(state.saveId) }; repo.close(); return result;
  }, mode);
  await page.goto('/#game/save-a'); await page.reload();
  await expect(page.getByTestId('story-reader')).toBeVisible();
  return before;
}
async function stored(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/services/storage/saveRepository.ts', { SaveRepository } = await import(path), repo = await SaveRepository.open();
    try { return { state: await repo.load('save-a'), draft: await repo.loadDraft('save-a') }; } finally { repo.close(); }
  });
}
const compact = (page: Page) => (page.viewportSize()?.width ?? 0) <= 900;
const topStatus = (page: Page) => page.locator(compact(page) ? '.mobile-city-pill' : '.bar');
async function fit(page: Page, height?: number) {
  await expect.poll(() => page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) <= innerWidth)).toBe(true);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1)).toBe(true);
  const input = await page.getByLabel('你的行动', { exact: true }).boundingBox(), status = await topStatus(page).boundingBox(), footer = await page.getByRole('button', { name: '发送', exact: true }).boundingBox();
  expect(input).not.toBeNull(); expect(footer).not.toBeNull(); expect(status).not.toBeNull();
  const limit = height ?? (await page.evaluate(() => innerHeight));
  expect(input!.y).toBeGreaterThanOrEqual(status!.y + status!.height); expect(input!.y + input!.height).toBeLessThanOrEqual(limit + 1);
  const geometry = await page.locator('.app-shell-game, .app-header, .game-layout, .story-column, .composer, .composer-tools, #player-input, .composer-footer').evaluateAll((elements) => elements.map((el) => {
    const rect = el.getBoundingClientRect(), css = getComputedStyle(el);
    return { element: el.className || el.id, y: rect.y, height: rect.height, min: css.minHeight, max: css.maxHeight, flex: css.flex };
  }));
  expect(footer!.y + footer!.height, JSON.stringify(geometry)).toBeLessThanOrEqual(limit + 1);
  expect(await page.getByLabel('你的行动', { exact: true }).evaluate((el) => {
    const r = el.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === el;
  })).toBe(true);
}
test('全窗口：长正文不撑高页面，标准/较小窗口和缩放尺寸均可输入', async ({ page }, info) => {
  const before = await seed(page);
  const sizes = info.project.name === 'desktop' ? [{ width: 1440, height: 900 }, { width: 1280, height: 800 }, { width: 900, height: 700 }, { width: 820, height: 540 }] : [{ width: 390, height: 844 }, { width: 375, height: 667 }, { width: 320, height: 568 }, { width: 667, height: 375 }];
  for (const size of sizes) {
    await page.setViewportSize(size); await fit(page);
    expect((await page.getByTestId('story-reader').boundingBox())!.height).toBeGreaterThan(50);
    await page.getByLabel('你的行动', { exact: true }).fill('保留待发送行动');
  }
  expect(await stored(page)).toEqual(before); await page.screenshot({ path: info.outputPath('small-window.png') });
});

test('顶部状态不挤压正文；完整人物资料独立滚动并恢复焦点和阅读位置', async ({ page }, info) => {
  const before = await seed(page);
  await page.setViewportSize({ width: info.project.name === 'desktop' ? 1100 : 392, height: 480 });
  const reader = page.getByTestId('story-reader');
  await reader.evaluate(el => { el.scrollTop = 300; });
  expect((await topStatus(page).boundingBox())!.height).toBeLessThan(130);
  const opener = compact(page)
    ? page.getByRole('navigation', { name: '底部导航' }).getByRole('button', {name:'人物',exact:true})
    : page.getByRole('button', { name: /^(人物档案|展开人物状态)$/ }).filter({ visible: true });
  await expect(opener).toHaveCount(1);
  await openProfile(page);
  const modal = page.getByRole('dialog', { name: '人物档案', exact: true });
  const area = modal.locator(info.project.name === 'desktop' ? '.pf' : '.modal-body');
  expect(await area.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
  await area.evaluate(el => { el.scrollTop = 120; });
  expect(await area.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  expect(await reader.evaluate(el => el.scrollTop)).toBe(300);
  await page.keyboard.press('Escape');
  await expect(opener).toBeFocused();
  await fit(page); expect(await stored(page)).toEqual(before);
});

test('滚轮在资料弹窗内滚动，不带动正文；世界资料入口可返回', async ({ page }, info) => {
  await seed(page);
  await page.setViewportSize({ width: info.project.name === 'desktop' ? 1100 : 392, height: 480 });
  const reader = page.getByTestId('story-reader');
  await reader.evaluate(el => { el.scrollTop = 260; });
  await openProfile(page);
  const scroller = page.getByRole('dialog', { name: '人物档案', exact: true }).locator(info.project.name === 'desktop' ? '.pf' : '.modal-body');
  const rect = (await scroller.boundingBox())!;
  await page.mouse.move(rect.x + rect.width / 2, rect.y + 40); await page.mouse.wheel(0, 600);
  await expect.poll(() => scroller.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  expect(await reader.evaluate(el => el.scrollTop)).toBe(260);
  await page.keyboard.press('Escape');
  await openWorldArchive(page);
  await expect(page.getByRole('navigation', { name: '世界资料分类' }).getByRole('button')).toHaveCount(10);
  if (info.project.name === 'mobile') {
    await page.keyboard.press('Escape');
    await expect(page.getByRole('navigation', { name: '底部导航' }).getByRole('button', { name: '世界资料', exact: true })).toBeFocused();
  }
  expect(await page.evaluate(() => scrollY)).toBe(0); await fit(page);
});

test('默认紧凑工作流，键盘展开/折叠不改输入、草稿或正式状态', async ({ page }, info) => {
  const before = await seed(page), disclosure = page.locator('.workflow-disclosure'), summary = workflowSummary(page);
  await expect(disclosure).not.toHaveAttribute('open'); await expect(summary).toContainText('等待继续');
  await expect(page.getByRole('button', { name: '生成变量候选', exact: true })).toBeHidden();
  await page.getByLabel('你的行动', { exact: true }).fill('我准备阅读资料');
  await workflowTrigger(page).focus(); await page.keyboard.press('Enter'); await expect(disclosure).toHaveAttribute('open');
  await openWorkflowStage(page, 'variables'); await expect(page.getByRole('button', { name: '生成变量候选', exact: true })).toBeVisible();
  if (compact(page)) {
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: '四阶段工作流', exact: true })).toBeHidden();
    await expect(workflowTrigger(page)).toBeFocused();
  } else await workflowTrigger(page).press('Enter');
  await expect(disclosure).not.toHaveAttribute('open');
  await expect(page.getByLabel('你的行动', { exact: true })).toHaveValue('我准备阅读资料');
  expect(await stored(page)).toEqual(before); await fit(page); await page.screenshot({ path: info.outputPath('reading.png') });
});

test('已完成草稿与产品版本展示刷新一致，不改变旧存档及npm/Schema含义', async ({ page }) => {
  await page.goto('/'); await expect(page.locator('.home-experience .ver, .mobile-home .mh-version')).toHaveText(PRODUCT_VERSION);
  const before = await seed(page, 'complete');
  await expect(page.locator('.game-corner-name small')).toHaveText(PRODUCT_VERSION); await expect(page.locator('.app-header')).not.toContainText('M5-P3');
  await expect(workflowSummary(page)).toContainText('候选已完成');
  await page.reload(); await expect(page.getByTestId('story-reader')).toBeVisible(); expect(await stored(page)).toEqual(before);
  await expect(page.locator('.workflow-disclosure')).not.toHaveAttribute('open');
});

test('生成中折叠不打断；取消和错误不被隐藏，失败重试成功保留正式状态', async ({ page }) => {
  const before = await seed(page, 'empty');
  let mode: 'hold' | 'error' | 'success' = 'hold', release!: () => void, calls = 0;
  const hold = new Promise<void>((resolve) => { release = resolve; });
  const action = page.locator('.composer-workflow-action'), summary = workflowSummary(page);
  const details = page.getByRole('region', { name: '四阶段详情', exact: true });
  const diagnostic = page.getByRole('dialog', { name: '重试与变更详情', exact: true });
  const closeWorkflow = async () => {
    if (await details.isVisible()) await details.getByRole('button', { name: '收起四阶段详情', exact: true }).click();
    await expect(details).toBeHidden();
  };
  const log = () => compact(page) ? diagnostic.getByTestId('runtime-log')
    : page.getByRole('region', { name: '运行诊断', exact: true }).getByTestId('runtime-log');
  await expect(page.getByTestId('runtime-log')).toBeHidden();
  await page.route('https://layout.mock.invalid/**', async route => {
    const reply = mode;
    calls++;
    if (reply === 'hold') await hold;
    const text = '<正文>【旁白】你仍在街边，行人经过身旁。</正文><短期记忆>主角继续观察街道。</短期记忆><变量规划>[]</变量规划>';
    await route.fulfill(reply === 'error' ? { status: 401, body: 'private-provider-error' } : {
      contentType: 'text/event-stream',
      body: `data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`,
    }).catch(() => undefined);
  });
  try {
    await action.click();
    await expect(summary).toContainText('正文生成中 · 1/4');
    await openWorkflow(page);
    await expect(details).toBeVisible();
    await closeWorkflow();
    await openWorkflow(page);
    await closeWorkflow();
    await expect.poll(() => calls).toBe(1);
    await action.click();
    await expect(summary).toContainText('已取消');
    expect((await stored(page)).draft.story).toBeUndefined();
    expect((await stored(page)).state).toEqual(before.state);
  } finally { release(); }

  await page.evaluate(() => {
    const storedCopies: string[] = [];
    Reflect.set(window, 'gameWindowCopies', storedCopies);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async (text: string) => { storedCopies.push(text); },
    } });
  });
  mode = 'error';
  for (const count of [1, 2]) {
    await action.click();
    await expect(summary).toContainText('正文生成失败');
    if (compact(page)) await expect(diagnostic).toBeVisible();
    else {
      await expect(details).toBeHidden();
      await openWorkflowDiagnostics(page);
    }
    const runtime = log();
    await expect(runtime).toContainText(`错误 ${count} 条`);
    await expect(runtime).toHaveAttribute('open', '');
    await expect(runtime.getByRole('listitem')).toHaveCount(count);
    await expect(runtime).toContainText('HTTP 状态：401');
    await expect(runtime).not.toContainText('private-provider-error');
    await runtime.getByRole('button', { name: '复制此条', exact: true }).first().click();
    await expect(runtime).toContainText('已复制此条错误日志');
    if (compact(page)) await diagnostic.getByRole('button', { name: '关闭资料界面', exact: true }).click();
    else await closeWorkflow();
    expect((await stored(page)).state).toEqual(before.state);
  }
  const copied = await page.evaluate((): string[] => Reflect.get(window, 'gameWindowCopies'));
  expect(copied).toHaveLength(2);
  const errors = copied.map(value => JSON.parse(value));
  for (const error of errors) expect(error).toMatchObject({ stage: 'story', kind: 'failed', code: 'authorization' });
  expect(errors[1].id).not.toBe(errors[0].id);
  expect(copied.join('')).not.toMatch(/private-provider-error|started/);

  mode = 'success';
  await action.click();
  await expect(page.getByTestId('story-reader').locator('article').filter({ hasText: '正文草稿' })).toContainText('你仍在街边');
  await expect(summary).toContainText('等待继续');
  expect((await stored(page)).state).toEqual(before.state);
  expect(calls).toBe(4);
  await expect(diagnostic).toBeHidden();
});

test('缩短视口及模拟软键盘VisualViewport不遮住输入和发送', async ({ page }) => {
  await seed(page); await page.setViewportSize({ width: 392, height: 640 });
  await page.getByLabel('你的行动', { exact: true }).focus();
  await expect(topStatus(page)).toBeVisible();
  await page.evaluate(() => {
    const viewport = window.visualViewport!;
    Object.defineProperty(viewport, 'height', { configurable: true, value: 320 });
    viewport.dispatchEvent(new Event('resize'));
  });
  await expect.poll(async () => (await page.locator('.app-shell-game').boundingBox())!.height).toBe(320);
  await fit(page, 320); await page.getByLabel('你的行动', { exact: true }).fill('键盘打开时编辑');
  await page.evaluate(() => {
    const viewport = window.visualViewport!;
    Object.defineProperty(viewport, 'offsetTop', { configurable: true, value: 24 });
    Object.defineProperty(viewport, 'height', { configurable: true, value: 296 }); viewport.dispatchEvent(new Event('scroll'));
  });
  await expect.poll(async () => (await page.locator('.app-shell-game').boundingBox())!.y).toBe(24); await fit(page, 320);
  await page.evaluate(() => { const viewport = window.visualViewport!; Reflect.deleteProperty(viewport, 'height'); Reflect.deleteProperty(viewport, 'offsetTop'); viewport.dispatchEvent(new Event('resize')); });
  await page.setViewportSize({ width: 392, height: 360 }); await fit(page);
});

test('设置、历史检索及创角长页仍可滚动，关闭资料保留阅读位置', async ({ page }) => {
  await page.setViewportSize({ width: 392, height: 640 }); await seed(page, 'history');
  const reader = page.getByTestId('story-reader');
  expect(await reader.evaluate((el) => { el.scrollTop = 220; return el.scrollTop; })).toBe(220);
  await page.getByRole('button', { name: '设置', exact: true }).click(); const settings = page.getByRole('dialog', { name: '设置', exact: true });
  await settingsCategory(page, '正文与风格');
  const settingsBody = settings.locator('.modal-body');
  await expect(settingsBody.getByRole('button', { name: '保存本地设置', exact: true })).toBeVisible();
  const rect = (await settingsBody.boundingBox())!;
  await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await page.mouse.wheel(0, 450);
  await expect.poll(() => settingsBody.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await expect(settings).toBeHidden();
  expect(await reader.evaluate((el) => el.scrollTop)).toBe(220);
  await openWorldArchive(page); await page.getByRole('complementary', { name: '世界资料' }).getByRole('button', { name: /记忆/ }).click();
  const memory = page.getByRole('dialog', { name: '记忆', exact: true });
  await memory.getByLabel('搜索历史回合').fill('蓝色钥匙');
  await memory.getByRole('button', { name: '查看第 3 回合原文', exact: true }).click(); await expect(memory).toContainText('约定下周三');
  await page.keyboard.press('Escape'); expect(await reader.evaluate((el) => el.scrollTop)).toBe(220);
  await goHome(page);
  if (compact(page)) await page.getByRole('button', { name: /空白车票/ }).click();
  else await page.locator('.lib-top .back').click();
  await page.getByRole('button', { name: /开始新游戏/ }).click();
  await goToCreationStep(page, 3);
  await page.getByLabel('姓名', { exact: true }).fill('布局测试'); await page.getByLabel('年龄', { exact: true }).fill('28'); await page.getByRole('radio', { name: '女性', exact: true }).check();
  await page.getByRole('button', { name: /下一步/ }).click();
  await expect(page.getByRole('heading', { name: '职业与能力', exact: true })).toBeVisible();
  await expect(page.getByRole('navigation', { name: '职业方向' }).getByRole('button', { name: /自由选择/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('内置职业技能', { exact: true })).toBeVisible();
  const form = page.locator('.mobile-creation .creation-card');
  expect(await form.evaluate(element => element.scrollHeight - element.clientHeight)).toBeGreaterThan(0);
  const formBox = (await form.boundingBox())!;
  await page.mouse.move(formBox.x + formBox.width / 2, formBox.y + formBox.height / 2);
  await page.mouse.wheel(0, 460);
  await expect.poll(() => form.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
});

test('工作流默认一行且无外置工具与冗余说明，展开保留入口和输入空间', { tag: '@ui-webkit' }, async ({ page }, info) => {
  const before = await seed(page), workflow = page.getByRole('region', { name: '四阶段工作流', exact: true });
  const disclosure = page.locator('.workflow-disclosure'), summary = workflowSummary(page);
  await expect(disclosure).not.toHaveAttribute('open'); await expect(summary).toContainText('详情');
  const instructions = summary.getByRole('button', { name: '长期指令', exact: true });
  await expect(instructions).toBeVisible();
  const buttons = workflow.locator('button:visible');
  await expect(buttons).toHaveCount(compact(page) ? 3 : 6);
  if (compact(page)) {
    const original = page.viewportSize()!;
    const names = ['四阶段工作流详情', '跳转', '长期指令'];
    for (const [width, height] of [[320, 640], [390, 844], [768, 900]]) {
      await page.setViewportSize({ width, height });
      await expect.poll(() => page.locator('.app-shell-game').evaluate(el => el.getBoundingClientRect().height)).toBe(height);
      await fit(page);
      let right = 0;
      for (const [i, name] of names.entries()) {
        const button = buttons.nth(i);
        await expect(button).toHaveAccessibleName(name);
        await expect(button).toBeInViewport({ ratio: 1 });
        const box = (await button.boundingBox())!;
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.x).toBeGreaterThanOrEqual(right);
        right = box.x + box.width;
      }
      await page.screenshot({ path: info.outputPath('workflow-' + width + '.png'), scale: 'css' });
    }
    await page.setViewportSize(original);
    const reader = page.getByTestId('story-reader');
    await reader.evaluate(el => { el.scrollTop = 0; });
    await workflow.getByRole('button', { name: '跳转', exact: true }).click();
    const jumps = page.getByRole('navigation', { name: '正文快捷导航' });
    await jumps.getByRole('button', { name: '回到底部' }).click();
    await expect(jumps).toBeHidden();
    await expect.poll(() => reader.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThan(2);
    await instructions.click();
    await expect(page.getByRole('textbox', { name: '长期指令内容' })).toBeVisible();
    await page.getByRole('button', { name: '关闭玩家长期指令' }).click();
  }
  const controls = await Promise.all([workflowTrigger(page).boundingBox(), instructions.boundingBox()]);
  expect(controls[0]!.x + controls[0]!.width).toBeLessThanOrEqual(controls[1]!.x);
  const centerY = (box: NonNullable<typeof controls[number]>) => box.y + box.height / 2;
  expect(centerY(controls[0]!)).toBeCloseTo(centerY(controls[1]!), 0);
  expect((await workflow.boundingBox())!.height).toBeLessThanOrEqual(48);
  await expect(page.locator('.composer-tools > .stage-responses, .composer-tools > .runtime-log')).toHaveCount(0);
  for (const text of ['三阶段校验完成后自动原子结算', '自动执行会保留已完成阶段', '高级手动操作：', '手动启动新尝试；', '保留正文及合法变量；', '仅保存后续尝试偏好'])
    await expect(page.getByText(text, { exact: false })).toHaveCount(0);
  const collapsedHeight = (await page.getByTestId('story-reader').boundingBox())!.height;
  await page.getByTestId('story-reader').evaluate(el => { el.scrollTop = 0; });
  await fit(page); await page.screenshot({ path: info.outputPath('workflow-collapsed.png'), scale: 'css' });
  await workflowTrigger(page).click();
  await expect(page.getByRole('button', { name: '继续未完成阶段', exact: true })).toBeVisible();
  await expect(page.locator('.workflow-stages > li')).toHaveCount(4);
  if (info.project.name === 'desktop') await expect(page.locator('.wf-aux').getByText('运行诊断', { exact: true })).toBeVisible();
  else {
    await openWorkflowDiagnostics(page);
    await expect(page.getByRole('button', { name: '重试与变更详情', exact: true })).toBeVisible();
  }
  await fit(page); await page.screenshot({ path: info.outputPath('workflow-expanded.png'), scale: 'css' });
  if (compact(page)) await closeWorkflowSheet(page);
  else await workflowTrigger(page).click();
  await fit(page);
  expect((await page.getByTestId('story-reader').boundingBox())!.height).toBe(collapsedHeight);
  expect(await stored(page)).toEqual(before);
});
