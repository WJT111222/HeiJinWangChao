import type { Page } from '@playwright/test';
import { createTurnDraft, TurnDraftSchema } from '../src/domain/drafts';
import { partnerAlbum } from '../src/tests/fixtures/partnerAlbum';
import { saveAi } from './helpers/aiSettings';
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

async function prepare(page: Page, theme: 'day' | 'night', problem: 'model' | 'key' | 'json' | 'follow') {
  const model = await mockSystemModel(page, {
    world: problem === 'follow' ? () => ({ invalid: true }) : undefined,
    narrative: () => '上午九点，窗外的树影缓缓摇动，街道渐渐热闹起来。', scene: () => [cmd('worldClock', clock(1))],
  });
  await configure(page, theme);
  const initial = partnerAlbum({ empty: true });
  const turn = createTurnDraft(initial.saveId, initial.revision, 'configuration-test', 'regular', '');
  await page.evaluate(async ({ entry, problem, longName }) => {
    const config = JSON.parse(localStorage.getItem('heijin.ai.v1')!);
    if (problem === 'model') config.routes.world.modelId = '';
    else if (problem === 'key') {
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
  await page.getByLabel('你的行动', { exact: true }).fill(action);
  await page.getByRole('button', { name: '发送', exact: true }).click();
  const mobile = page.viewportSize()!.width <= 900;
  if (mobile) await expect(diagnostics(page)).toBeVisible();
  else await openWorkflow(page);
  if (problem === 'follow') {
    await expect.poll(async () => (await draft(page)).stageStatus.world).toBe('failed');
    expect(model.calls).toEqual(stages);
    if (mobile) await page.keyboard.press('Escape');
    await page.evaluate(() => {
      const config = JSON.parse(localStorage.getItem('heijin.ai.v1')!);
      config.routes.world = { mode: 'follow-story' };
      config.routes.story.modelId = '';
      localStorage.setItem('heijin.ai.v1', JSON.stringify(config));
    });
    await openWorkflow(page);
    await page.getByRole('button', { name: '继续未完成阶段', exact: true }).click();
  }
  const failure = mobile ? diagnostics(page) : banner(page);
  await expect(failure.getByText(/请前往「设置/)).toBeVisible();
  await expect(settings(page)).toHaveCount(0);
  expect(model.calls).toEqual(problem === 'follow' ? stages : []);
  expect(await failure.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  return { model, initial, mobile, failure };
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
    if (!mobile) await openWorkflowDiagnostics(page);
    const logs = (mobile ? diagnostics(page) : page).getByTestId('runtime-log');
    const expected = { stage: 'workflow', code: 'configuration', configStage: 'world', configSource: 'world',
      configRule: 'model_missing', fieldPath: 'routes.world.modelId', routeMode: 'independent' };
    for (const name of ['复制此条', '复制全部错误']) {
      await logs.getByRole('button', { name, exact: true }).click();
      const raw = await page.evaluate(() => document.body.dataset.copied!);
      expect(raw).not.toMatch(/system-flow|mock.invalid|private-channel-id/);
      const data = JSON.parse(raw);
      expect(name === '复制此条' ? data : data[0]).toMatchObject(expected);
    }
    await logs.getByRole('button', { name: '上报错误', exact: true }).click();
    const report = page.getByRole('dialog', { name: '上报错误', exact: true });
    await report.getByText('预览上传内容', { exact: true }).click();
    const preview = await report.getByRole('textbox', { name: '上传内容预览' }).inputValue();
    expect(JSON.parse(preview).errors).toMatchObject([expected]);
    expect(preview).not.toMatch(/system-flow|mock.invalid|private-channel-id/);
    await report.getByRole('button', { name: '关闭错误上报' }).click();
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
