import type { Page } from '@playwright/test';
import { calls } from './helpers/actionRecovery';
import { chat, open, prepare } from './helpers/assistantActions';
import { choose, createCustom, editor, saveCharacter } from './helpers/customAssistant';
import { goHome, waitForCommittedTurn } from './helpers/gameLayout';
import { openStoredSave } from './helpers/home';
import { expect, test } from './helpers/test';

const input = (page: Page) => chat(page).getByRole('textbox', { name: '向助手提问' });
const send = (page: Page) => chat(page).getByRole('button', { name: '发送', exact: true });
const entry = (page: Page) => page.getByRole('button', { name: '智能助手', exact: true });
const close = (page: Page) => chat(page).getByRole('button', { name: '关闭智能助手', exact: true }).click();

function decodedSource(image: HTMLImageElement) {
  return image.decode().then(() => image.currentSrc);
}

async function meet(page: Page) {
  const control = entry(page);
  await expect(control).toBeInViewport({ ratio: 1 });
  await expect(control).toHaveAccessibleDescription('浮生');
  expect(await control.evaluate((el: HTMLElement) => Math.min(el.offsetWidth, el.offsetHeight))).toBeGreaterThanOrEqual(44);
  const art = control.locator('.assistant-entry-portrait');
  await expect(art).toBeVisible();
  const source = await art.evaluate(decodedSource);
  await expect(art).toHaveJSProperty('naturalWidth', 1024);
  await expect(art).toHaveJSProperty('naturalHeight', 1536);

  await control.click();
  await expect(input(page)).toBeEditable();
  const intro = chat(page).locator('.assistant-intro');
  await expect(intro.locator('h3')).toHaveText('我是浮生。');
  const portrait = intro.locator('img.assistant-portrait');
  await expect(portrait).toBeInViewport();
  expect(await portrait.evaluate(decodedSource)).toBe(source);
  return source;
}

async function fits(page: Page) {
  await expect(input(page)).toBeInViewport({ ratio: 1 });
  await expect(send(page)).toBeInViewport({ ratio: 1 });
  for (const area of [chat(page), chat(page).locator('.assistant-transcript')])
    expect(await area.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
}

test('首页入口裁切正式立绘，介绍可直接填入问题，窄屏也能编辑和发送', async ({ page, isMobile }) => {
  await page.goto('/');
  const frame = entry(page).locator('.assistant-entry-art');
  await expect(frame).toHaveCSS('overflow', 'hidden');
  const portrait = frame.locator('img');
  await expect(portrait).toHaveCSS('object-fit', 'cover');
  const size = (await frame.boundingBox())!;
  expect(Math.min(size.width, size.height)).toBeGreaterThanOrEqual(isMobile ? 60 : 128);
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
  const dock = isMobile ? page.getByRole('navigation', { name: '底部导航' }) : page.getByRole('navigation', { name: '系统操作' });
  const frame = dock.locator('.assistant-entry-art');
  await expect(frame).toHaveCSS('border-top-left-radius', '50%');
  const crop = await frame.evaluate(el => {
    const box = el.getBoundingClientRect();
    const image = el.querySelector('img')!.getBoundingClientRect();
    return { slot: box.width, width: image.width, top: image.top, frameTop: box.top };
  });
  expect(crop.width).toBeGreaterThan(crop.slot);
  expect(crop.top).toBeLessThan(crop.frameTop);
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

async function uploadAvatar(page: Page, rgb: [number, number, number]) {
  const payload = await page.evaluate(color => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 40;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = `rgb(${color.join(',')})`;
    ctx.fillRect(0, 0, 40, 40);
    return canvas.toDataURL().split(',')[1];
  }, rgb);
  await editor(page).getByLabel('上传头像', { exact: true }).setInputFiles({
    name: 'assistant-fixture.png', mimeType: 'image/png', buffer: Buffer.from(payload, 'base64'),
  });
  await expect(editor(page).locator('.fs-custom-avatar img')).toHaveJSProperty('naturalWidth', 40);
}

const badge = (page: Page) => entry(page).locator('.fs-custom-avatar');
const avatarImage = (page: Page) => badge(page).locator('img');
const activeName = (page: Page, name: string) => expect(entry(page)).toHaveAccessibleDescription(name);
const avatarColor = (page: Page) => avatarImage(page).evaluate(async (image: HTMLImageElement) => {
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(image, 0, 0, 1, 1);
  return Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3));
});
const sea = [20, 72, 144] satisfies [number, number, number];
const dusk = [165, 72, 40] satisfies [number, number, number];

test('首页和两个存档同步助手头像，刷新保留，320px 导航完整', { tag: '@core' }, async ({ page, isMobile }, info) => {
  const lazyAssets: string[] = [];
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (/AssistantDialog\.[tj]sx?$|\/assistant-knowledge\/|\/src\/assistant\/official\.ts$/.test(path)) lazyAssets.push(path);
  });
  const wires = await prepare(page, () => '本例无需模型响应。');
  if (isMobile) {
    await page.setViewportSize({ width: 320, height: 640 });
    const nav = page.getByRole('navigation', { name: '底部导航' });
    const buttons = nav.getByRole('button');
    await expect(buttons).toHaveCount(6);
    for (const button of await buttons.all()) {
      await expect(button).toBeInViewport({ ratio: 1 });
      expect(await button.evaluate((el: HTMLElement) => Math.min(el.offsetWidth, el.offsetHeight))).toBeGreaterThanOrEqual(44);
    }
    const layout = await nav.evaluate(el => {
      const boxes = Array.from(el.querySelectorAll('button'), node => node.getBoundingClientRect());
      return { lastBottom: boxes.at(-1)!.bottom, navBottom: el.getBoundingClientRect().bottom,
        ordered: boxes.slice(1).every((box, i) => box.left >= boxes[i].right - .5) };
    });
    expect(layout.ordered).toBe(true);
    expect(layout.lastBottom).toBeLessThan(layout.navBottom);
  }
  const capture = async (file: string) => {
    if (process.env.ASSISTANT_ENTRY_SHOTS) {
      await page.screenshot({ path: info.outputPath(file + '.png'), animations: 'disabled' });
    }
  };
  await activeName(page, '浮生');
  expect(lazyAssets).toEqual([]);
  await entry(page).click();
  await createCustom(page, '听澜');
  await close(page);
  await activeName(page, '听澜');
  await expect(badge(page)).toHaveText('听');
  await expect(avatarImage(page)).toHaveCount(0);
  await capture('game-initial-badge');

  await entry(page).click();
  await choose(page, '编辑自定义助手');
  await uploadAvatar(page, sea);
  await saveCharacter(page, '听澜');
  await close(page);
  expect(await avatarColor(page)).toEqual(sea);
  await capture('game-upload');
  expect(await calls(page)).toEqual([]);
  await page.reload();
  await waitForCommittedTurn(page, 1);
  await activeName(page, '听澜');
  expect(await avatarColor(page)).toEqual(sea);
  await goHome(page);
  if (!isMobile) await page.getByRole('button', { name: /封面/ }).click();
  await activeName(page, '听澜');
  expect(await avatarColor(page)).toEqual(sea);
  await capture('home-upload');
  await openStoredSave(page, '另一存档');
  await expect(page).toHaveURL(/#game\/save-b$/);
  await activeName(page, '听澜');
  expect(await avatarColor(page)).toEqual(sea);
  expect(wires).toEqual([]);
  expect(await calls(page)).toEqual([]);
});

test('修改头像和名称后立即更新入口，切回、删除及刷新时显示对应形象', async ({ page }) => {
  const wires = await prepare(page, () => '本例无需模型响应。');
  const control = entry(page);
  const official = await control.locator('.assistant-entry-portrait').evaluate(decodedSource);
  await control.click();
  await choose(page, '创建自定义助手');
  await editor(page).getByLabel('助手名称').fill('听澜');
  await uploadAvatar(page, sea);
  await saveCharacter(page, '听澜');
  await close(page);
  expect(await avatarColor(page)).toEqual(sea);
  const previous = await avatarImage(page).evaluate(decodedSource);

  await control.click();
  await choose(page, '编辑自定义助手');
  await editor(page).getByLabel('助手名称').fill('望潮');
  await uploadAvatar(page, dusk);
  await saveCharacter(page, '望潮');
  await close(page);
  await activeName(page, '望潮');
  expect(await avatarColor(page)).toEqual(dusk);
  const current = await avatarImage(page).evaluate(decodedSource);
  expect(current).toMatch(/^blob:/);
  expect(current).not.toBe(previous);

  await control.click();
  await choose(page, '使用浮生');
  await close(page);
  await activeName(page, '浮生');
  expect(await control.locator('.assistant-entry-portrait').evaluate(decodedSource)).toBe(official);
  await control.click();
  await choose(page, '使用自定义助手');
  await close(page);
  await activeName(page, '望潮');
  expect(await avatarColor(page)).toEqual(dusk);

  await control.click();
  await choose(page, '编辑自定义助手');
  await editor(page).getByRole('button', { name: '删除自定义助手' }).click();
  await editor(page).getByRole('button', { name: '确认删除' }).click();
  await expect(editor(page)).toBeHidden();
  await close(page);
  await activeName(page, '浮生');
  expect(await calls(page)).toEqual([]);
  await page.reload();
  await waitForCommittedTurn(page, 1);
  await activeName(page, '浮生');
  expect(await control.locator('.assistant-entry-portrait').evaluate(decodedSource)).toBe(official);
  expect(wires).toEqual([]);
  expect(await calls(page)).toEqual([]);
});
