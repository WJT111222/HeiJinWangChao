import { expect, test } from './helpers/test';

test('启动缺少必要浏览器能力时直接提示升级', async ({page}) => {
  await page.addInitScript(() => { Reflect.deleteProperty(globalThis, 'structuredClone'); });
  await page.goto('/');
  await expect(page.getByRole('alert')).toHaveText('当前浏览器版本过低，请将 iOS 更新到 16 或以上。');
});
