import type { Locator, Page } from '@playwright/test';
import { ask, askTools, chat, open, prepare, read, results } from './helpers/assistantActions';
import { expect, test } from './helpers/test';

test('浮生长回复可回看并跳到折叠的存档引用，只链接当前回答实际取得的来源', async ({ page, isMobile }) => {
  const cash = '/economy/balances/CNY/cash';
  const answer = '现金见 [K5]，未取得 [K99]。\n' + '回顾这次行动。\n'.repeat(60) + 'X'.repeat(900) + '<b>尾声</b>';
  let release!: (text: string) => void;
  const followUp = new Promise<string>(resolve => { release = resolve; });
  const wires = await prepare(page, (_, round) => {
    if (round === 1) return askTools(
      read('turn', '/turnNumber'), read('npc', '/npc/scene/name'), read('name', '/protagonist/name'),
      read('online', '/economy/balances/CNY/onlineBalance'), read('cash', cash),
    );
    return round === 2 ? answer : followUp;
  });
  // Use the direct in-game entry. The original menu route is covered by assistant-fusheng.
  const entry = page.getByRole('button', { name: '智能助手', exact: true });
  await unobstructed(entry);
  const mascot = (await entry.locator('img').boundingBox())!;
  expect(Math.min(mascot.width, mascot.height)).toBeGreaterThanOrEqual(isMobile ? 58 : 74);
  await open(page, false);
  await ask(page, '请核对主角和人物资料、回合、账户，再回顾这次行动。');
  const dialog = chat(page);
  const history = dialog.getByRole('region', { name: '对话记录' });
  const response = history.locator('.assistant-answer');
  await expect(response).toHaveText(answer);
  await expect(response.locator('b')).toHaveCount(0);
  await expect(response.getByRole('button')).toHaveText(['[K5]']);
  const sources = history.getByRole('complementary', { name: '来源与回执' });
  const column = (await response.boundingBox())!;
  const notes = (await sources.boundingBox())!;
  if (isMobile) expect(notes.y).toBeGreaterThanOrEqual(column.y + column.height);
  else expect(notes.x).toBeGreaterThanOrEqual(column.x + column.width);
  expect(results(wires[1])[4]).toMatchObject({ ref: 'K5', layer: 'save', references: [cash] });
  await expect(history.locator('.assistant-source:visible')).toHaveCount(3);
  await expect(history.locator('.fs-more > summary')).toHaveText('另有 2 条来源与回执');
  const fifth = history.locator('[data-ref="K5"]');
  await expect(fifth).toBeHidden();
  expect(await history.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  const latest = dialog.getByRole('button', { name: '回到最新回复' });
  const stats = history.locator('.assistant-stats summary');
  await expect(stats).toBeInViewport({ ratio: 1 });
  await history.evaluate(el => { el.scrollTop = 0; });
  await expect(latest).toBeInViewport({ ratio: 1 });
  const latestBox = (await latest.boundingBox())!;
  const reading = (await history.boundingBox())!;
  if (isMobile) expect(latestBox.y).toBeGreaterThanOrEqual(reading.y + reading.height);
  else expect(latestBox.y + latestBox.height).toBeLessThanOrEqual(reading.y);
  await expect(stats).not.toBeInViewport();
  await latest.click();
  await expect(latest).toBeHidden();
  await expect(stats).toBeInViewport({ ratio: 1 });

  await response.getByRole('button', { name: '[K5]' }).click();
  await expect(fifth.locator('summary')).toBeFocused();
  await expect(fifth.locator('code')).toHaveText(cash);
  await expect(fifth.locator('code')).toBeInViewport({ ratio: 1 });
  await expect(history.locator('.assistant-source[open]')).toHaveCount(1);
  await expect(history.locator('.fs-more > summary')).toBeVisible();
  await history.locator('.fs-more > summary').click();
  await expect(fifth).toBeHidden();
  expect(wires).toHaveLength(2);

  // A reply arriving while the player is reading the first exchange must not steal the scroll position.
  await ask(page, '用一句话概括。');
  await expect(history.getByRole('status')).toContainText('正在查询');
  await history.evaluate(el => { el.scrollTop = 0; });
  await expect(latest).toBeInViewport({ ratio: 1 });
  release('已回顾这次行动。');
  await expect(response.last()).toHaveText('已回顾这次行动。');
  await expect(response.last()).not.toBeInViewport();
  expect(await history.evaluate(el => el.scrollTop)).toBe(0);
  await latest.click();
  await expect(response.last()).toBeInViewport({ ratio: 1 });
  expect(wires).toHaveLength(3);
});

// Only the visual viewport contracts with a floating keyboard. Keep the layout viewport intact.
async function keyboard(page: Page, height?: number) {
  await page.evaluate(height => {
    const view = window.visualViewport!;
    if (height) {
      Object.defineProperty(view, 'height', { configurable: true, value: height });
      Object.defineProperty(view, 'offsetTop', { configurable: true, value: 14 });
    } else {
      Reflect.deleteProperty(view, 'height');
      Reflect.deleteProperty(view, 'offsetTop');
    }
    view.dispatchEvent(new Event('resize'));
  }, height);
}

async function unobstructed(control: Locator) {
  await expect(control).toBeInViewport({ ratio: 1 });
  await expect.poll(() => control.evaluate(el => {
    const r = el.getBoundingClientRect(), view = window.visualViewport!;
    return r.top >= view.offsetTop && r.bottom <= view.offsetTop + view.height &&
      el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  })).toBe(true);
}

test('浮生窄屏键盘收放和横屏切换保留输入，专属 API 草稿可编辑且不遮挡保存', async ({ page, isMobile }) => {
  await page.setViewportSize({ width: isMobile ? 320 : 390, height: isMobile ? 568 : 844 });
  await page.goto('/');
  await page.getByRole('button', { name: '智能助手', exact: true }).click();
  const dialog = chat(page);
  const input = dialog.getByRole('textbox', { name: '向助手提问' });
  const draft = '帮我梳理上回合的经历';
  await input.click();
  await input.fill(draft);
  await keyboard(page, 340);
  await expect(input).toBeFocused();
  const context = dialog.getByText('游戏首页 · 独立会话', { exact: true });
  const span = await context.evaluate(element => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const right = range.getBoundingClientRect().right;
    return { right, controlRight: element.closest('button')!.getBoundingClientRect().right };
  });
  const apiButton = dialog.getByRole('button', { name: 'API 设置' });
  const closeButton = dialog.getByRole('button', { name: '关闭智能助手', exact: true });
  expect(span.right).toBeLessThanOrEqual(span.controlRight);
  expect(span.right).toBeLessThan((await apiButton.boundingBox())!.x);
  for (const control of [apiButton, closeButton, dialog.getByRole('button', { name: '会话管理', exact: true })]) {
    await unobstructed(control);
    const { width, height } = (await control.boundingBox())!;
    expect(Math.min(width, height)).toBeGreaterThanOrEqual(44);
  }
  await unobstructed(input);
  await unobstructed(dialog.getByRole('button', { name: '发送', exact: true }));
  await keyboard(page);
  await dialog.getByRole('button', { name: 'API 设置' }).click();
  const api = page.getByRole('dialog', { name: '浮生 API 设置' });
  await api.getByRole('button', { name: '使用浮生专属 API 渠道' }).click();
  await api.getByRole('button', { name: 'OpenAI 兼容' }).click();
  const nav = api.getByRole('navigation', { name: '专属渠道表单导航' });
  await nav.getByRole('button', { name: '测试与输出' }).click();
  await expect(api.locator('.ai-connect')).toBeFocused();
  await expect(api.locator('.ai-connect')).toBeInViewport();
  await nav.getByRole('button', { name: '服务商' }).click();
  await expect(api.locator('.ai-ed-hd')).toBeFocused();
  await expect(api.locator('.ai-ed-hd')).toBeInViewport();
  const model = api.getByLabel('浮生模型 ID', { exact: true });
  const save = api.getByRole('button', { name: '保存并使用' });
  await model.click();
  const name = 'model-' + 'long-id-'.repeat(25);
  await model.fill(name);
  await keyboard(page, 340);
  await expect(model).toBeFocused();
  await unobstructed(model);
  await unobstructed(save);
  await keyboard(page);
  await page.setViewportSize({ width: 667, height: 375 });
  await expect(model).toHaveValue(name);
  await unobstructed(save);
  expect(await api.locator('.modal-body').evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  expect(await api.locator('.api-panel').evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  await api.getByRole('button', { name: '关闭 API 设置' }).click();
  await expect(input).toHaveValue(draft);
  await unobstructed(input);
  await unobstructed(dialog.getByRole('button', { name: '发送', exact: true }));
  expect(await page.evaluate(() => localStorage.getItem('heijin.ai.assistant-api.v1'))).toBeNull();
});
