import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { expect, test } from './helpers/test';
import { replyToModelProbe } from './helpers/modelProbe';

const store = 'heijin.prompt-overrides.v1';
const id = 'identity.fusheng';
const worldbook = 'worldbooks.heijin.worldview';
const own = '  # 海雾\n\n{{playerName}}，保留 {{自建}}。  ';
const story = '<正文>沈砚沿着石阶走向港口，海雾里传来船钟。</正文><短期记忆>沈砚来到港口。</短期记忆><变量规划>[]</变量规划>';

async function manager(page: Page) {
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByRole('button', { name: '提示词管理', exact: true }).click();
}

async function seed(page: Page, appearance?: 'day', bindFirst = false) {
  await page.goto('/');
  await page.evaluate(async ({ appearance, bindFirst }) => {
    const paths = ['/src/services/storage/saveRepository.ts', '/src/tests/fixtures/world.ts', '/src/domain/drafts.ts',
      '/src/ui/settings/model.ts', '/src/services/ai/configuration.ts', '/src/services/ai/credentials.ts'];
    const [{ SaveRepository }, { worldState }, { createTurnDraft }, { defaultSettings, settingsKey },
      { defaultAiConfig, newChannel, saveAiConfig }, { CredentialVault }] = await Promise.all(paths.map(path => import(path)));
    const settings = defaultSettings();
    if (appearance) settings.display.appearance = appearance;
    Object.assign(settings.runtime, { useEntityStage: false, useVariableStage: false, useWorldStage: false, streamStory: false });
    Object.assign(settings.prompts, { minNarrativeChars: 5, actionOptions: false, playerInstructions: '原生正文保持自然的对白。' });
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    const config = defaultAiConfig(), channel = newChannel('openai');
    channel.baseUrl = 'https://manager-v2.mock.invalid/v1';
    config.channels = [channel]; config.routes.story = { channelId: channel.id, modelId: 'fixture-story' };
    saveAiConfig(localStorage, config);
    new CredentialVault(sessionStorage, localStorage).set(channel.id, 'fixture-only');
    const repo = await SaveRepository.open();
    try {
      for (const saveId of ['save-a','save-b']) {
        const state = { ...worldState(), saveId };
        state.protagonist.name = '沈砚';
        if (bindFirst && saveId === 'save-a') {
          const modulePath = '/src/domain/systemFlow/templates.ts';
          const { initializeSystem, createSystemConfig } = await import(modulePath);
          state.system = initializeSystem(createSystemConfig('checkin'));
        }
        await repo.create(state);
        await repo.saveDraft(createTurnDraft(saveId, state.revision, saveId + '-opening', 'opening', '', false, false, false), null);
      }
    } finally { repo.close(); }
  }, { appearance, bindFirst });
  await page.goto('/?prompt-manager-fixture=first#game/save-a');
}

test('首页模块库编辑常驻规则、保留空覆盖、合并导入未知项及跨标签恢复', async ({ page, context }, info) => {
  const external: string[] = [];
  context.on('request', request => { if (!request.url().startsWith('http://127.0.0.1:')) external.push(request.url()); });
  await page.goto('/');
  await manager(page);
  const library = page.getByRole('region', { name: '模块库' });
  await expect(library).toBeVisible();
  await expect(page.getByRole('region', { name: '完整组装' })).toHaveCount(0);
  const screenshot = info.outputPath('home-library.png');
  await page.screenshot({ path: screenshot, animations: 'disabled' });
  const row = library.locator('[data-prompt-id="' + id + '"]');
  await expect(row).toContainText('官方默认');
  await row.getByRole('button').click();
  const details = page.getByRole('region', { name: '模块原文' });
  const editor = page.getByRole('dialog', { name: /^编辑提示词/u });
  const input = editor.getByRole('textbox', { name: '自定义提示词正文' });
  await details.getByRole('button', { name: '编辑', exact: true }).click();
  await input.fill(own);
  await expect(editor.getByText('适用阶段 · 正文')).toBeVisible();
  await expect(editor.getByText(Array.from(own).length + ' 字', { exact: true })).toBeVisible();
  await expect(editor.locator('.pm-code-highlights mark')).toHaveText(['{{playerName}}', '{{自建}}']);
  await expect(input).toHaveValue(own);
  await expect(editor.locator('.pm-code-highlights')).toHaveCSS('pointer-events', 'none');
  await expect(editor.getByText('尚未保存', { exact: true })).toBeVisible();
  await editor.getByRole('button', { name: '取消修改' }).click();
  expect(await page.evaluate(key => localStorage.getItem(key), store)).toBeNull();
  await details.getByRole('button', { name: '编辑', exact: true }).click();
  await input.fill('');
  await editor.getByRole('button', { name: '保存修改' }).click();
  await expect(details.getByLabel('当前模块内容')).toBeEmpty();
  await details.getByRole('button', { name: /返回列表/u }).click();
  await expect(row).toContainText('已自定义');
  await library.getByRole('button', { name: '提示词方案', exact: true }).click();
  await library.getByLabel('提示词方案文件').setInputFiles({
    name:'shared.json', mimeType:'application/json',
    buffer: Buffer.from(JSON.stringify({ overrides: { [worldbook]: own, 'retired.example': '保留此项' } })),
  });
  await expect(library.getByText('retired.example · 当前版本未使用')).toBeVisible();
  const download = page.waitForEvent('download');
  await library.getByRole('button', { name: '导出全部自定义' }).click();
  const exported = JSON.parse(await readFile((await (await download).path())!, 'utf8'));
  expect(exported).toEqual({ overrides: { [id]: '', [worldbook]: own, 'retired.example': '保留此项' } });
  const second = await context.newPage();
  await second.goto('/');
  await manager(second);
  await expect(second.getByRole('region', { name: '模块库' }).locator('[data-prompt-id="' + worldbook + '"]')).toContainText('已自定义');
  await library.getByRole('button', { name: '全部恢复默认' }).click();
  await expect(second.getByRole('region', { name: '模块库' }).locator('[data-prompt-id="' + worldbook + '"]')).toContainText('官方默认');
  expect(external).toEqual([]);
});

test('阶段旧方案沿用三个覆盖目标，逐项恢复默认且不新增冒险版入口', { tag: '@ui-webkit' }, async ({ page }) => {
  const overrides = {
    'stages.opening.entities': '  旧方案开局人物\n',
    'stages.regular.entities': '旧方案普通回合人物',
    'stages.opening.world': '旧方案开局场外世界',
  };
  await page.goto('/');
  await manager(page);
  const library = page.getByRole('region', { name: '模块库' });
  const details = page.getByRole('region', { name: '模块原文' });
  await library.getByRole('button', { name: '提示词方案', exact: true }).click();
  await library.getByLabel('提示词方案文件').setInputFiles({
    name: 'legacy-stages.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ overrides })),
  });
  await expect(library.getByRole('status')).toContainText('已导入 3 项覆盖');
  for (const [target, text] of Object.entries(overrides)) {
    const row = library.locator(`[data-prompt-id^="${target}"]`);
    await expect(row).toHaveCount(1);
    await expect(row).toHaveAttribute('data-prompt-id', target);
    await expect(row).toContainText('已自定义');
    await row.getByRole('button').click();
    await expect.poll(() => details.getByLabel('当前模块内容').textContent()).toBe(text);
    await details.getByRole('button', { name: '恢复默认', exact: true }).click();
    await expect(details.getByLabel('当前模块内容')).toHaveCount(0);
    const official = await readFile(new URL(`../prompts/${target.replaceAll('.', '/')}.md`, import.meta.url), 'utf8');
    expect(await details.getByLabel('模块完整原文').textContent()).toBe(official);
    await details.getByRole('button', { name: /返回列表/u }).click();
    await expect(row).toContainText('官方默认');
  }
});

test('存档直接组装，编辑静态来源立即刷新且实际出站保持同序', { tag: '@core' }, async ({ page, context }, info) => {
  const calls: {role:string; content:string}[][] = [];
  await context.route('https://manager-v2.mock.invalid/**', async route => {
    if (await replyToModelProbe(route)) return;
    calls.push(route.request().postDataJSON().messages);
    await route.fulfill({ json: { choices: [{ message: { content: story }, finish_reason: 'stop' }] } });
  });
  await seed(page);
  await manager(page);
  const assembly = page.getByRole('region', { name: '完整组装' });
  const block = assembly.locator('[data-prompt-sources~="' + id + '"]');
  await expect(assembly).toBeVisible();
  await expect(block).toBeVisible();
  expect(calls).toHaveLength(0);
  await expect(assembly.locator('[data-prompt-sources~="player-instructions"]')).toBeVisible();
  await expect(assembly.getByText('固定游戏上下文', { exact: false })).toBeVisible();
  await page.screenshot({ path: info.outputPath('active-assembly.png'), animations: 'disabled' });
  await block.locator('summary').click();
  const edit = block.getByRole('button', { name: /^编辑/u });
  await edit.click();
  const editor = page.getByRole('dialog', { name: /^编辑提示词/u });
  const text = editor.getByRole('textbox', { name: '自定义提示词正文' });
  const save = editor.getByRole('button', { name: '保存修改' });
  await text.fill(own);
  await expect(save).toBeInViewport();
  const textBounds = (await text.boundingBox())!;
  expect((await save.boundingBox())!.y).toBeGreaterThan(textBounds.y + textBounds.height);
  await page.screenshot({ path: info.outputPath('edit-from-assembly.png'), animations: 'disabled' });
  await save.click();
  const expected = own.replace('{{playerName}}', '沈砚');
  await assembly.getByRole('button', { name: '完整视图' }).click();
  const full = assembly.getByLabel('完整组装全文');
  await expect(full).toContainText('保留 {{自建}}');
  const rendered = (await full.textContent())!;
  expect(rendered.indexOf('<STABLE_GAME_CONTEXT>')).toBeGreaterThan(0);
  expect(rendered.indexOf('<GAME_CONTEXT>')).toBeGreaterThan(rendered.indexOf('</STABLE_GAME_CONTEXT>'));
  expect(calls).toHaveLength(0);
  await page.goto('/?prompt-manager-fixture=second#game/save-b');
  await page.getByRole('button', { name: '生成开局正文', exact: true }).click();
  await expect(page.getByTestId('story-reader')).toContainText('海雾里传来船钟');
  expect(calls).toHaveLength(1);
  expect(calls[0][0]).toEqual({ role:'system', content:expected });
  const stable = calls[0].filter(message => message.content.startsWith('<STABLE_GAME_CONTEXT>'));
  expect(stable).toHaveLength(1);
  expect(stable[0].role).toBe('user');
  expect(rendered).toContain(stable[0].content);
  expect(calls[0].map((message,index) => '['+(index+1)+' · '+message.role+']').every(header => rendered?.includes(header))).toBe(true);
  await manager(page);
  await assembly.getByRole('button', { name: '最近实际请求' }).click();
  const advanced = page.getByRole('region', { name: '高级' });
  await expect(advanced.getByText('收到完整文本响应', {exact:false})).toBeVisible();
});

test('日间编辑器在窄视口中保持保存操作可见，长文可滚动', { tag: '@ui-webkit' }, async ({ page, isMobile }) => {
  await seed(page, 'day');
  await expect(page.locator('html')).toHaveAttribute('data-appearance', 'day');
  await manager(page);
  const block = page.locator('[data-prompt-sources~="' + id + '"]');
  await block.locator('summary').click();
  await block.getByRole('button', { name: /^编辑/u }).click();
  const editor = page.getByRole('dialog', { name: /^编辑提示词/u });
  if (isMobile) await page.setViewportSize({ width: page.viewportSize()!.width, height: 400 });
  const text = editor.getByRole('textbox', { name: '自定义提示词正文' });
  await text.fill(own);
  await expect(editor.locator('.pm-code-highlights mark')).toHaveText(['{{playerName}}', '{{自建}}']);
  await expect(editor.locator('.pm-code-highlights mark').first()).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(text).toHaveValue(own);
  await text.fill((own + '\n').repeat(500));
  expect(await text.evaluate(node => node.scrollHeight > node.clientHeight)).toBe(true);
  await expect(editor.getByRole('button', { name: '保存修改' })).toBeInViewport();
  await editor.getByRole('button', { name: '取消修改' }).click();
  expect(await page.evaluate(key => localStorage.getItem(key), store)).toBeNull();
});

test('绑定档商城刷新展示实际使用的完整组装，保存模块后原地更新，未绑定档没有该入口', async ({ page }) => {
  test.setTimeout(120_000);
  const requests: string[] = [];
  await page.route('https://manager-v2.mock.invalid/**', route => {
    requests.push(route.request().method());
    return route.abort();
  });
  await seed(page, 'day', true);
  await manager(page);
  const assembly = page.getByRole('region', { name: '完整组装' });
  const shop = assembly.getByRole('button', { name: '商城刷新', exact: true });
  await shop.click();
  const source = assembly.locator('[data-prompt-sources~="system_flow.shop_refresh"]');
  await source.locator('summary').click();
  await source.getByRole('button', { name: /^编辑/u }).click();
  const editor = page.getByRole('dialog', { name: /^编辑提示词/u });
  await editor.getByRole('textbox', { name: '自定义提示词正文' }).fill('货架只陈列纸质札记。');
  await editor.getByRole('button', { name: '保存修改' }).click();
  await assembly.getByRole('button', { name: '完整视图' }).click();
  const full = assembly.getByLabel('完整组装全文');
  await expect(full).toContainText('货架只陈列纸质札记。');
  await expect(full).toContainText('打卡签到系统');
  expect(requests).toEqual([]);
  await page.goto('/?prompt-manager-fixture=second#game/save-b');
  await manager(page);
  await expect(assembly.getByRole('button', { name: '完整视图' })).toBeVisible({ timeout: 30_000 });
  await expect(shop).toHaveCount(0);
  expect(requests).toEqual([]);
});
