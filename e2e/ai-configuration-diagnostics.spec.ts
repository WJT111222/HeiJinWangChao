import type { Page } from '@playwright/test';
import { createTurnDraft, TurnDraftSchema } from '../src/domain/drafts';
import { partnerAlbum } from '../src/tests/fixtures/partnerAlbum';
import { saveAi, stageModel } from './helpers/aiSettings';
import { openWorkflow, openWorkflowDiagnostics, waitForCommittedTurn } from './helpers/gameLayout';
import { clock, cmd, configure, mockSystemModel, shot, stages, state } from './helpers/systemFlow';
import { expect, test } from './helpers/test';

const action = '走到窗边，看看街上的行人。';
const banner = (page: Page) => page.locator('.workflow-errors');
const diagnostics = (page: Page) => page.getByRole('dialog', { name: '重试与变更详情' });
const settings = (page: Page) => page.getByRole('dialog', { name: '设置', exact: true });
const longName = '这是一个只留在本机的渠道'.repeat(8);

async function draft(page: Page) {
  return TurnDraftSchema.parse(await page.evaluate(async () => {
    const { SaveRepository } = await import('/src/services/storage/saveRepository.ts' as string);
    const repo = await SaveRepository.open();
    try { return await repo.loadDraft(location.hash.slice('#game/'.length)); }
    finally { repo.close(); }
  }));
}

async function prepare(page: Page, theme: 'day' | 'night', problem: 'model' | 'key' | 'json' | 'follow' |
  'history' | 'partial' | 'deleted' | 'url' | 'storage' | 'version') {
  let first = true;
  const model = await mockSystemModel(page, {
    world: problem === 'follow' || problem === 'partial' ? () => {
      if (first) { first = false; return { invalid: true }; }
      return { worldCommands: [], eventCommands: [], taskCommands: [], visibleHooks: [], unresolved: [] };
    } : undefined,
    narrative: () => '上午九点，窗外的树影缓缓摇动，街道渐渐热闹起来。', scene: () => [cmd('worldClock', clock(1))],
  });
  await configure(page, theme);
  const initial = partnerAlbum({ empty: true });
  const turn = createTurnDraft(initial.saveId, initial.revision, 'configuration-test', 'regular', '');
  await page.evaluate(async ({ entry, problem, longName }) => {
    const config = JSON.parse(localStorage.getItem('heijin.ai.v1')!);
    if (problem === 'model') config.routes.world.modelId = '';
    else if (problem === 'history') {
      config.routes.world = { mode: 'follow-story', independent: { channelId: 'private-deleted', modelId: '' } };
    } else if (problem === 'deleted') config.routes.world.channelId = 'private-deleted';
    else if (problem === 'version') config.version = 2;
    else if (problem === 'url') {
      config.channels.push({ ...config.channels[0], name: longName, id: 'private-unused', baseUrl: 'bad-address' });
      localStorage.setItem('heijin.credential.v1:private-unused', 'private-original');
    } else if (problem === 'key') {
      config.channels.push({ ...config.channels[0], name: longName, id: 'private-channel-id' });
      config.routes.variables.channelId = 'private-channel-id';
    }
    localStorage.setItem('heijin.ai.v1', problem === 'json' ? '{private-raw' : JSON.stringify(config));
    const { SaveRepository } = await import('/src/services/storage/saveRepository.ts' as string);
    const repo = await SaveRepository.open();
    try { await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation); }
    finally { repo.close(); }
  }, { entry: { state: initial, draft: turn }, problem, longName });
  await page.goto('/#game/' + initial.saveId);
  await waitForCommittedTurn(page, initial.turnNumber);
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: (value: string) => { document.body.dataset.copied = value; } },
  }));
  if (problem === 'storage') await page.evaluate(() => {
    const read = Storage.prototype.getItem;
    Storage.prototype.getItem = function(key) {
      if (key === 'heijin.ai.v1') throw Error('private-storage');
      return read.call(this, key);
    };
  });
  await page.getByLabel('你的行动', { exact: true }).fill(action);
  await page.getByRole('button', { name: '发送', exact: true }).click();
  const mobile = page.viewportSize()!.width <= 900;
  if (mobile) await expect(diagnostics(page)).toBeVisible();
  else await openWorkflow(page);
  const partial = problem === 'follow' || problem === 'partial';
  if (partial) {
    await expect.poll(async () => (await draft(page)).stageStatus.world).toBe('failed');
    expect(model.calls).toEqual(stages);
    if (mobile) await page.keyboard.press('Escape');
    await page.evaluate(problem => {
      const config = JSON.parse(localStorage.getItem('heijin.ai.v1')!);
      if (problem === 'partial') config.routes.world.modelId = ' world ';
      else {
        config.routes.world = { mode: 'follow-story' };
        config.routes.story.modelId = '';
      }
      localStorage.setItem('heijin.ai.v1', JSON.stringify(config));
    }, problem);
    await openWorkflow(page);
    await page.getByRole('button', { name: '继续未完成阶段', exact: true }).click();
  }
  const failure = mobile ? diagnostics(page) : banner(page);
  await expect(failure.getByText(/请前往「设置/)).toBeVisible();
  await expect(settings(page)).toHaveCount(0);
  expect(model.calls).toEqual(partial ? stages : []);
  expect(await failure.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  return { model, initial, mobile, failure };
}

async function checkRecords(page: Page, mobile: boolean, expected: Record<string, string>) {
  if (!mobile) await openWorkflowDiagnostics(page);
  const logs = (mobile ? diagnostics(page) : page).getByTestId('runtime-log');
  for (const name of ['复制此条', '复制全部错误']) {
    await logs.getByRole('button', { name, exact: true }).click();
    const raw = await page.evaluate(() => document.body.dataset.copied!);
    expect(raw).not.toMatch(/system-flow|mock.invalid|private-channel-id|private-deleted/);
    const data = JSON.parse(raw);
    expect(name === '复制此条' ? data : data[0]).toMatchObject(expected);
  }
  await logs.getByRole('button', { name: '上报错误', exact: true }).click();
  const report = page.getByRole('dialog', { name: '上报错误', exact: true });
  await report.getByText('预览上传内容', { exact: true }).click();
  const preview = await report.getByRole('textbox', { name: '上传内容预览' }).inputValue();
  expect(JSON.parse(preview).errors).toMatchObject([expected]);
  expect(preview).not.toMatch(/system-flow|mock.invalid|private-channel-id|private-deleted/);
  await report.getByRole('button', { name: '关闭错误上报' }).click();
}

for (const theme of ['day', 'night'] as const) {
  test(`配置预检定位场外模型并保留行动，玩家修正后继续 · ${theme}`, { tag: '@core' }, async ({ page }, info) => {
    const { model, initial, mobile, failure } = await prepare(page, theme, 'model');
    await expect(failure).toContainText('【场外与网络】尚未选择模型');
    await expect(failure).toContainText('设置 → 模型分配 → 场外与网络');
    const before = await draft(page);
    expect(before.userInput).toBe(action);
    const original = await state(page);
    await shot(page, info, theme, 'config-error');
    const expected = { stage: 'workflow', code: 'configuration', configStage: 'world', configSource: 'world',
      configRule: 'model_missing', fieldPath: 'routes.world.modelId', routeMode: 'independent' };
    await checkRecords(page, mobile, expected);
    await failure.getByText('前往设置', { exact: true }).click();
    const dialog = settings(page);
    const row = dialog.locator('[data-model-route="world"]');
    await expect(row).toBeInViewport();
    await row.getByRole('button', { name: /手动填写场外与网络模型/ }).click();
    const input = row.getByLabel('场外与网络模型 ID', { exact: true });
    await input.fill('world');
    await dialog.getByRole('button', { name: '关闭资料界面' }).click();
    await page.getByRole('button', { name: '继续编辑', exact: true }).click();
    await expect(input).toHaveValue('world');
    await saveAi(dialog);
    await dialog.getByRole('button', { name: '关闭资料界面' }).click();
    await expect(dialog).toHaveCount(0);
    expect(await draft(page)).toEqual(before);
    expect(await state(page)).toEqual(original);
    expect(model.calls).toEqual([]);
    await openWorkflow(page);
    if (mobile) {
      await expect(banner(page)).toContainText('设置 → 模型分配 → 场外与网络');
      await shot(page, info, theme, 'workflow');
    }
    await page.getByRole('button', { name: '继续未完成阶段', exact: true }).click();
    await waitForCommittedTurn(page, initial.turnNumber + 1);
    expect(model.calls).toEqual(stages);
  });
}

const rawConfig = (page: Page) => page.evaluate(() => localStorage.getItem('heijin.ai.v1')!);
const credentials = (page: Page) => page.evaluate(() => [localStorage, sessionStorage].map(store =>
  Object.fromEntries(Object.entries(store).filter(([key]) => key.startsWith('heijin.credential.v1:')))));

for (const theme of ['day', 'night'] as const) {
  test(`修复草稿 · 保留当前跟随，撤销后清除失效的历史独立配置 · ${theme}`, { tag: '@core' }, async ({ page }, info) => {
    const { failure, model, mobile, initial } = await prepare(page, theme, 'history');
    const raw = await rawConfig(page), keys = await credentials(page), before = await draft(page);
    const original = await state(page);
    await expect(failure).toContainText('【场外与网络】当前跟随正文生成，但此前保留的独立配置引用了已不存在的渠道。');
    await expect(failure).toContainText('请前往「设置 → 模型分配 → 场外与网络」重新指定或清除失效的独立配置。');
    await shot(page, info, theme, 'review-history');
    await checkRecords(page, mobile, { stage: 'workflow', code: 'configuration', configStage: 'world', configSource: 'story',
      configRule: 'saved_channel_missing', fieldPath: 'routes.world.independent.channelId', routeMode: 'follow' });
    await failure.getByText('前往设置', { exact: true }).click();
    const dialog = settings(page);
    const row = dialog.locator('[data-model-route="world"]');
    const clear = row.getByRole('button', { name: '清除失效的独立配置' });
    await expect(clear).toBeInViewport();
    await expect(row.getByRole('button', { name: '跟随正文', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(row).toContainText('新渠道 / story');
    expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    await shot(page, info, theme, 'review-clear');
    await clear.click();
    await dialog.getByRole('button', { name: '放弃修改', exact: true }).click();
    await expect(clear).toBeVisible();
    expect(await rawConfig(page)).toBe(raw);
    await clear.click();
    expect(await rawConfig(page)).toBe(raw);
    await saveAi(dialog);
    await dialog.getByRole('button', { name: '关闭资料界面' }).click();
    await expect(dialog).toHaveCount(0);
    expect(await draft(page)).toEqual(before);
    expect(await state(page)).toEqual(original);
    await page.reload();
    await waitForCommittedTurn(page, initial.turnNumber);
    const expected = JSON.parse(raw);
    delete expected.routes.world.independent;
    expect(JSON.parse(await rawConfig(page))).toEqual(expected);
    expect(await credentials(page)).toEqual(keys);
    expect(model.calls).toEqual([]);
  });

  test(`修复草稿 · 正文和候选已生成，原地修正场外模型后手动续跑 · ${theme}`, { tag: '@core' }, async ({ page }, info) => {
    const { failure, model, initial } = await prepare(page, theme, 'partial');
    await expect(failure).toContainText('【场外与网络】模型 ID 首尾有空白');
    const before = await draft(page), original = await state(page), keys = await credentials(page);
    expect(before.userInput).toBe(action);
    expect(before.story?.narrative).toContain('树影缓缓摇动');
    expect(before.entities).toBeDefined();
    expect(before.variables?.validation).toBe('validated');
    await shot(page, info, theme, 'review-local');
    await failure.getByText('前往设置', { exact: true }).click();
    const dialog = settings(page);
    const input = dialog.getByLabel('场外与网络模型 ID', { exact: true });
    await expect(input).toBeInViewport();
    await expect(input).toHaveValue(' world ');
    const hint = dialog.locator('[data-model-route="world"] .ai-repair');
    await expect(hint).toBeInViewport({ ratio: 1 });
    expect((await hint.boundingBox())!.y + (await hint.boundingBox())!.height)
      .toBeLessThanOrEqual((await dialog.locator('.ai-save-bar').boundingBox())!.y);
    await shot(page, info, theme, 'review-edit');
    await input.fill('world');
    await saveAi(dialog);
    await dialog.getByRole('button', { name: '关闭资料界面' }).click();
    await expect(dialog).toHaveCount(0);
    expect(JSON.parse(await rawConfig(page)).routes.world.modelId).toBe('world');
    expect(await draft(page)).toEqual(before);
    expect(await state(page)).toEqual(original);
    expect(await credentials(page)).toEqual(keys);
    expect(model.calls).toEqual(stages);
    await openWorkflow(page);
    await expect(page.getByRole('button', { name: '继续未完成阶段', exact: true })).toBeVisible();
    await shot(page, info, theme, 'review-return');
    await page.getByRole('button', { name: '继续未完成阶段', exact: true }).click();
    await waitForCommittedTurn(page, initial.turnNumber + 1);
    expect(model.calls).toEqual([...stages, 'world']);
  });

  test(`修复草稿 · 不兼容版本只读保护 · ${theme}`, { tag: '@core' }, async ({ page }, info) => {
    const { failure, model } = await prepare(page, theme, 'version');
    const raw = await rawConfig(page);
    await failure.getByText('前往设置', { exact: true }).click();
    const dialog = settings(page);
    await expect(dialog).toContainText('版本不兼容，原始数据已保留');
    await expect(dialog).toContainText('可信的浏览器站点数据备份');
    await expect(dialog.getByRole('button', { name: '保存 AI 配置' })).toBeDisabled();
    await expect(dialog.getByLabel('渠道名称', { exact: true })).toHaveCount(0);
    await shot(page, info, theme, 'review-protected');
    expect(await rawConfig(page)).toBe(raw);
    expect(model.calls).toEqual([]);
  });
}

test('修复草稿 · 未使用的错误地址精确定位，切换地址不转移凭证', async ({ page }) => {
  if (page.viewportSize()!.width <= 900) await page.setViewportSize({ width: 320, height: 640 });
  const { failure, model } = await prepare(page, 'night', 'url');
  await expect(failure).toContainText('【全局 AI 配置】API 基础地址');
  await expect(failure).not.toContainText(longName);
  const expected = JSON.parse(await rawConfig(page)), keys = await credentials(page);
  await failure.getByText('前往设置', { exact: true }).click();
  const dialog = settings(page), address = dialog.getByLabel('服务地址', { exact: true });
  await expect(address).toBeInViewport();
  await expect(address).toHaveValue('bad-address');
  await expect(dialog.getByLabel('渠道名称', { exact: true })).toHaveValue(longName);
  expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await address.fill('still-broken');
  await expect(dialog.getByRole('button', { name: '保存 AI 配置' })).toBeDisabled();
  expected.channels[1].baseUrl = 'https://system-flow.mock.invalid/v2';
  await address.fill(expected.channels[1].baseUrl);
  await expect(dialog.getByLabel('API 密钥', { exact: true })).toHaveValue('');
  await saveAi(dialog);
  delete keys[0]['heijin.credential.v1:private-unused'];
  expect(await credentials(page)).toEqual(keys);
  expect(JSON.parse(await rawConfig(page))).toEqual(expected);
  expect(model.calls).toEqual([]);
});

test('修复草稿 · 已删除的独立渠道可重新选择', async ({ page }) => {
  const { failure, model } = await prepare(page, 'day', 'deleted');
  await failure.getByText('前往设置', { exact: true }).click();
  const dialog = settings(page);
  await expect(dialog).not.toContainText('private-deleted');
  await stageModel(dialog, '场外与网络', '新渠道', 'world');
  await saveAi(dialog);
  const config = JSON.parse(await rawConfig(page));
  expect(config.routes.world).toEqual({ mode: 'independent', channelId: config.channels[0].id, modelId: 'world' });
  expect(model.calls).toEqual([]);
});

test('修复草稿 · 另一标签页同时更改同一路由时保留冲突保护', async ({ page }) => {
  const { failure, model } = await prepare(page, 'day', 'history');
  await failure.getByText('前往设置', { exact: true }).click();
  const dialog = settings(page);
  await dialog.getByRole('button', { name: '清除失效的独立配置' }).click();
  const other = await page.context().newPage();
  await other.goto('/src/services/ai/configuration.ts');
  await other.evaluate(async () => {
    const { saveAiConfig } = await import('/src/services/ai/configuration.ts' as string);
    const config = JSON.parse(localStorage.getItem('heijin.ai.v1')!);
    config.routes.world = { mode: 'independent', channelId: config.channels[0].id, modelId: 'other' };
    saveAiConfig(localStorage, config);
  });
  const latest = await rawConfig(other);
  await other.close();
  await dialog.getByRole('button', { name: '保存 AI 配置' }).click();
  await expect(dialog).toContainText('其他标签页已修改模型分配中的同一任务');
  expect(await rawConfig(page)).toBe(latest);
  expect(model.calls).toEqual([]);
});

test('修复草稿 · 浏览器拒绝访问时给出可操作的恢复说明', async ({ page }) => {
  const { failure, model } = await prepare(page, 'day', 'storage');
  await failure.getByText('前往设置', { exact: true }).click();
  const dialog = settings(page);
  await expect(dialog).toContainText('允许此网站使用浏览器存储');
  await expect(dialog).not.toContainText('private-storage');
  await expect(dialog.getByRole('button', { name: '保存 AI 配置' })).toBeDisabled();
  expect(model.calls).toEqual([]);
});

test('已保存正文和候选时场外跟随正文，跳转到来源并保持原有回合', async ({ page }) => {
  const { failure, model } = await prepare(page, 'night', 'follow');
  await expect(failure).toContainText('【场外与网络】当前跟随正文生成');
  await expect(failure).toContainText('设置 → 模型分配 → 正文生成');
  const before = await draft(page);
  expect(before.story?.narrative).toContain('树影缓缓摇动');
  expect(before.entities).toBeDefined();
  expect(before.variables?.validation).toBe('validated');
  await failure.getByText('前往设置', { exact: true }).click();
  await expect(settings(page).locator('[data-model-route="story"]')).toBeInViewport();
  await settings(page).getByRole('button', { name: '关闭资料界面' }).click();
  await expect(settings(page)).toHaveCount(0);
  expect(await draft(page)).toEqual(before);
  expect(model.calls).toEqual(stages);
});

test('全局 JSON 损坏不清空原配置，不回显原文', async ({ page }) => {
  const { failure, model } = await prepare(page, 'day', 'json');
  await expect(failure).toContainText('【全局 AI 配置】本地 AI 配置无法解析');
  await expect(failure).not.toContainText('private-raw');
  await failure.getByText('前往设置', { exact: true }).click();
  await expect(settings(page)).toContainText('原始数据已保留');
  await expect(settings(page).getByRole('button', { name: '保存 AI 配置' })).toBeDisabled();
  expect(await page.evaluate(() => localStorage.getItem('heijin.ai.v1'))).toBe('{private-raw');
  expect(model.calls).toEqual([]);
});

test('密钥修正定位实际渠道，长名称不进入错误提示或造成窄屏溢出', async ({ page }) => {
  if (page.viewportSize()!.width <= 900) await page.setViewportSize({ width: 320, height: 640 });
  const { failure, model } = await prepare(page, 'night', 'key');
  await expect(failure).toContainText('【主角与现场】该渠道尚未填写 API 密钥');
  await expect(failure).not.toContainText(longName);
  const before = await draft(page);
  await failure.getByText('前往设置', { exact: true }).click();
  await expect(settings(page).getByLabel('渠道名称', { exact: true })).toHaveValue(longName);
  expect(await settings(page).evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  expect(await draft(page)).toEqual(before);
  expect(model.calls).toEqual([]);
});
