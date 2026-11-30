import { expect, test } from './helpers/test';
import type { Page } from '@playwright/test';
import { openWorkflowDiagnostics, openWorkflowStage } from './helpers/gameLayout';

// 四阶段详情：错误横幅可以关闭；鼠标停在错误日志上也能用滚轮滚动整个诊断区。
async function seed(page: Page) {
  await page.goto('/');
  await page.evaluate(async () => {
    const paths = ['/src/services/storage/saveRepository.ts', '/src/tests/fixtures/world.ts', '/src/tests/fixtures/turn.ts', '/src/ui/settings/model.ts', '/src/services/ai/configuration.ts', '/src/services/ai/credentials.ts'];
    const [{ SaveRepository }, { worldState }, { completeDraft }, { defaultSettings, settingsKey }, { defaultAiConfig, newChannel, saveAiConfig }, { CredentialVault }] = await Promise.all(paths.map(path => import(path)));
    const repo = await SaveRepository.open(), state = worldState();
    state.openingCityId = 'chongqing'; state.title = '沈砚 · 重庆'; state.protagonist.name = '沈砚';
    await repo.create(state);
    const settings = defaultSettings(); settings.prompts.minNarrativeChars = 5;
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    const channel = newChannel(), config = defaultAiConfig(); channel.baseUrl = 'https://workflow.mock.invalid/v1';
    config.channels = [channel]; config.routes.story = { channelId: channel.id, modelId: 'mock' }; saveAiConfig(localStorage, config);
    new CredentialVault(sessionStorage, localStorage).set(channel.id, 'mock-key');
    await completeDraft(repo);
    repo.close();
  });
  await page.goto('/#game/save-a'); await page.reload(); await expect(page.getByTestId('story-reader')).toBeVisible();
}

test('电脑端：错误横幅可关闭，新错误会重新出现；日志上滚轮可以滚动诊断区', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', '电脑端四阶段详情');
  await page.setViewportSize({ width: 1440, height: 760 });
  await seed(page);
  let calls = 0;
  await page.route('https://workflow.mock.invalid/**', async route => {
    calls++;
    // Exercise separate button presses and banners with a non-retryable reply.
    await route.fulfill({ status: 401, body: 'provider-private' });
  });

  // 连续失败几次，让错误日志超过一屏。
  await openWorkflowStage(page, 'variables');
  for (let i = 1; i <= 4; i++) {
    await page.getByRole('button', { name: /^(重新)?生成变量候选$/ }).click();
    await expect.poll(() => calls).toBe(i);
  }
  const banner = page.locator('.workflow-errors');
  await expect(banner).toBeVisible();
  await banner.getByRole('button', { name: '关闭错误提示' }).click();
  await expect(banner).toHaveCount(0);

  // ① 同一回合：切换面板视图、收起再展开四阶段详情、清空日志等重渲染，都不会让同一错误再弹出。
  await openWorkflowDiagnostics(page);
  await expect(page.locator('.runtime-log li')).toHaveCount(4);
  await openWorkflowStage(page, 'variables');
  await page.getByRole('button', { name: '收起四阶段详情' }).click();
  await page.getByRole('button', { name: /^详情/ }).click();
  await expect(page.locator('.wf-rail')).toBeVisible();
  await expect(banner).toHaveCount(0);
  // ④ 完整诊断与底栏入口不受影响。
  await openWorkflowDiagnostics(page);
  await expect(page.locator('.runtime-log li')).toHaveCount(4);
  await expect(page.locator('.runtime-log li').first()).toContainText('主角与现场');
  await expect(page.getByRole('status').filter({ hasText: '主角与现场生成失败 · 查看详情' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '主角与现场生成失败 · 查看详情' })).toBeVisible();
  await page.getByRole('button', { name: '清空日志' }).click();
  await expect(page.locator('.runtime-log li')).toHaveCount(0);
  await expect(banner).toHaveCount(0);
  await openWorkflowStage(page, 'variables');

  // 新的一次失败（第 5 次）会让横幅重新出现。
  await page.getByRole('button', { name: /^(重新)?生成变量候选$/ }).click();
  await expect.poll(() => calls).toBe(5);
  await expect(banner).toBeVisible();

  await openWorkflowDiagnostics(page);
  const body = page.locator('.wf-dt-body');
  await expect(page.locator('.runtime-log li')).toHaveCount(1);
  expect(await body.evaluate(element => element.scrollHeight - element.clientHeight)).toBeGreaterThan(50);
  // Use the actual visible intersection of the log card and the scroll area.
  const item = page.locator('.runtime-log li').first();
  await item.scrollIntoViewIfNeeded();
  const point = await item.evaluate(entry => {
    const body = entry.closest('.wf-dt-body')!;
    const item = entry.getBoundingClientRect(), area = body.getBoundingClientRect();
    return {
      x: (Math.max(item.left, area.left) + Math.min(item.right, area.right)) / 2,
      y: (Math.max(item.top, area.top) + Math.min(item.bottom, area.bottom)) / 2,
      start: body.scrollTop,
      direction: body.scrollTop < body.scrollHeight - body.clientHeight - 1 ? 1 : -1,
    };
  });
  expect(await item.evaluate((entry, { x, y }) => entry.contains(document.elementFromPoint(x, y)), point)).toBe(true);
  await page.mouse.move(point.x, point.y);
  await page.mouse.wheel(0, 300 * point.direction);
  await expect.poll(async () => ((await body.evaluate(element => element.scrollTop)) - point.start) * point.direction).toBeGreaterThan(0);
  await page.screenshot({ path: test.info().outputPath('diagnostics-scrolled.png') });
});
