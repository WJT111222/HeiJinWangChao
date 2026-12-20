import type { Page } from '@playwright/test';
import { calls } from './helpers/actionRecovery';
import { chat, open, prepare } from './helpers/assistantActions';
import { waitForCommittedTurn } from './helpers/gameLayout';
import { expect, test } from './helpers/test';

const input = (page: Page) => chat(page).getByRole('textbox', { name: '向助手提问' });
const send = (page: Page) => chat(page).getByRole('button', { name: '发送', exact: true });

async function meet(page: Page) {
  const entry = page.getByRole('button', { name: '智能助手', exact: true });
  await expect(entry).toBeInViewport({ ratio: 1 });
  expect(await entry.evaluate((el: HTMLElement) => Math.min(el.offsetWidth, el.offsetHeight))).toBeGreaterThanOrEqual(44);
  const mascot = entry.locator('img.assistant-mascot');
  await expect(mascot).toBeVisible();
  // Check the actual decoded pixels. An opaque white background would pass an image-load check.
  expect(await mascot.evaluate(async (img: HTMLImageElement) => {
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const alpha = (x: number, y: number) => ctx.getImageData(x, y, 1, 1).data[3];
    // The supplied art itself has a slightly translucent centre. Sample at native
    // resolution so compositor scaling on a phone cannot change this comparison.
    return { size: [canvas.width, canvas.height], centre: alpha(96, 96),
      corners: [alpha(0, 0), alpha(191, 0), alpha(0, 191), alpha(191, 191)] };
  })).toEqual({ size: [192, 192], centre: 252, corners: [0, 0, 0, 0] });

  await entry.click();
  await expect(input(page)).toBeEditable();
  const intro = chat(page).locator('.assistant-intro');
  await expect(intro.locator('h3')).toHaveText('我是浮生。');
  const portrait = intro.locator('img.assistant-portrait');
  await expect(portrait).toBeInViewport();
  return portrait.evaluate(async (image: HTMLImageElement) => {
    await image.decode();
    return image.currentSrc;
  });
}

async function fits(page: Page) {
  await expect(input(page)).toBeInViewport({ ratio: 1 });
  await expect(send(page)).toBeInViewport({ ratio: 1 });
  for (const area of [chat(page), chat(page).locator('.assistant-transcript')])
    expect(await area.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
}

test('首页入口显示透明的浮生，介绍可直接填入问题，窄屏也能编辑和发送', async ({ page, isMobile }) => {
  await page.goto('/');
  const mascot = page.locator('.assistant-entry .assistant-mascot');
  await expect(mascot).toBeVisible();
  const size = (await mascot.boundingBox())!;
  expect(Math.min(size.width, size.height)).toBeGreaterThanOrEqual(isMobile ? 90 : 136);
  await meet(page);
  await fits(page);
  const ideas = chat(page).locator('.assistant-ideas');
  await expect(ideas).toBeInViewport({ ratio: 1 });
  // Translated rectangles can round opposite ways while the sheet slides in.
  // Measure both edges at rest, without an overlap tolerance.
  await expect.poll(() => chat(page).evaluate(el =>
    el.getAnimations().some(animation => animation.playState === 'running'))).toBe(false);
  const layout = await chat(page).evaluate(el => {
    const portrait = el.querySelector('.assistant-portrait')!.getBoundingClientRect();
    const prompts = el.querySelector('.assistant-ideas')!.getBoundingClientRect();
    return { width: portrait.width, right: portrait.right, bottom: portrait.bottom, top: prompts.top, left: prompts.left };
  });
  if (isMobile) {
    const frame = (await chat(page).boundingBox())!;
    expect(frame.width).toBe(page.viewportSize()!.width);
    expect(frame.height).toBeCloseTo(page.viewportSize()!.height, 0);
    expect(layout.bottom).toBeLessThanOrEqual(layout.top);
  } else {
    expect(layout.width).toBeGreaterThan(page.viewportSize()!.width * .4);
    expect(layout.right).toBeLessThanOrEqual(layout.left);
  }
  if (isMobile) {
    await page.setViewportSize({ width: 320, height: 568 });
    await fits(page);
    await expect(ideas).toBeInViewport({ ratio: 1 });
  }
  const question = '怎样调整正文篇幅？';
  await chat(page).getByRole('button', { name: question }).click();
  await expect(input(page)).toHaveValue(question);
  await expect(input(page)).toBeFocused();
  await expect(send(page)).toBeEnabled();
  await expect(chat(page).locator('.assistant-turn')).toHaveCount(0);
  if (isMobile) {
    await page.setViewportSize({ width: 667, height: 375 });
    await fits(page);
    await expect(ideas).toBeInViewport({ ratio: 1 });
  } else {
    await page.setViewportSize({ width: 1280, height: 720 });
    await fits(page);
    await expect(ideas).toBeInViewport({ ratio: 1 });
  }
});

test('存档内浮生从介绍过渡到聊天头像，刷新保留对话，新建会话再显示立绘', async ({ page, isMobile }) => {
  const reply = '我可以按币种分开查账，也能帮你核对每笔债务。';
  const wires = await prepare(page, () => reply);
  if (isMobile) await page.getByRole('button', { name: '打开游戏菜单', exact: true }).click();
  const portrait = await meet(page);
  const question = '我有哪些资产和债务？';
  await chat(page).getByRole('button', { name: question }).click();
  await expect(input(page)).toHaveValue(question);
  expect(wires).toHaveLength(0);
  await chat(page).getByRole('checkbox', { name: '流式', exact: true }).uncheck();
  await send(page).click();

  async function conversation() {
    const response = chat(page).locator('.assistant-reply');
    await expect(response.locator('.assistant-answer')).toHaveText(reply);
    await expect(response).toContainText('浮生');
    await expect(chat(page).locator('.assistant-portrait')).toHaveCount(0);
    const avatar = response.locator('.assistant-avatar');
    await expect(avatar).toBeInViewport();
    expect(await avatar.locator('img').evaluate(async (image: HTMLImageElement) => {
      await image.decode();
      return image.currentSrc;
    })).toBe(portrait);
    const box = (await avatar.boundingBox())!;
    expect(box.width).toBeCloseTo(box.height, 0);
    expect(box.width).toBeLessThanOrEqual(64);
    await fits(page);
    expect(wires).toHaveLength(1);
    expect(await calls(page)).toEqual([]);
  }
  await conversation();
  await page.reload();
  await waitForCommittedTurn(page, 1);
  await open(page, isMobile);
  await conversation();
  await chat(page).getByRole('button', { name: '新建会话', exact: true }).click();
  await expect(chat(page).locator('.assistant-portrait')).toBeInViewport();
  await expect(chat(page).locator('.assistant-reply')).toHaveCount(0);
  expect(wires).toHaveLength(1);
});
