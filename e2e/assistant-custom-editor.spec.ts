import type { Page } from '@playwright/test';
import { open } from './helpers/assistantActions';
import { choose, editor, saveCharacter } from './helpers/customAssistant';
import { expect, test } from './helpers/test';

async function keyboard(page: Page, visible: boolean) {
  await page.evaluate(visible => {
    const view = window.visualViewport!;
    for (const [key, value] of Object.entries({ height: 340, offsetTop: 14 })) {
      if (visible) Object.defineProperty(view, key, { configurable: true, value });
      else Reflect.deleteProperty(view, key);
    }
    view.dispatchEvent(new Event('resize'));
  }, visible);
}

test('自定义助手编辑拒绝无效头像，键盘收放后长提示词可保存，取消修改不覆盖原文', async ({ page, isMobile }) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/');
  await open(page, false);
  await choose(page, '创建自定义助手');
  const panel = editor(page);
  await panel.getByLabel('助手名称').fill('知秋');
  await panel.getByLabel('上传头像').setInputFiles({
    name: 'invalid.png', mimeType: 'image/png', buffer: Buffer.from('并非位图'),
  });
  await expect(panel.getByRole('alert')).toContainText('仅支持 PNG、JPEG、WebP 或 GIF 位图');
  await expect(panel.locator('.fs-custom-avatar img')).toHaveCount(0);

  const field = panel.getByLabel('语言习惯');
  const prompt = '称呼玩家为先生。\n' + '讲述人物经历时，留意当事人的视角和用词。\n'.repeat(600) + '末句保持简短。';
  await field.click();
  await field.fill(prompt);
  if (isMobile) await keyboard(page, true);
  await expect(field).toBeFocused();
  for (const control of [field, panel.getByRole('button', { name: '保存并使用' })]) {
    await expect.poll(() => control.evaluate(el => {
      const r = el.getBoundingClientRect(), view = window.visualViewport!;
      return r.top >= view.offsetTop && r.bottom <= view.offsetTop + view.height &&
        el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    })).toBe(true);
  }
  expect(await panel.locator('.fs-editor-page').evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  if (isMobile) await keyboard(page, false);
  await saveCharacter(page, '知秋');

  await choose(page, '编辑自定义助手');
  await expect(field).toHaveValue(prompt);
  await expect(panel.locator('.fs-custom-avatar img')).toHaveCount(0);
  await field.fill('放弃这次修改');
  await panel.getByRole('button', { name: '关闭助手编辑' }).click();
  await choose(page, '编辑自定义助手');
  await expect(field).toHaveValue(prompt);
});
