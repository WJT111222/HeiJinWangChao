import { test, expect } from './helpers/test';
import type { Page } from '@playwright/test';
import { chooseStoryPreset } from './helpers/storyPreset';

const main = '86ab574f-a083-4590-944d-88e90585034f';
const key = 'wave-out-channel-v1';
type Prefs = { mode: string; unescape: boolean };
type OutputRealm = Window & {
  waveOutReadConfig(): Prefs;
  waveOutSaveConfig(next: Partial<Prefs>): Prefs;
  waveOutPanelHtml(): string;
  waveOutPrepare(body: object): (Prefs & { streaming: boolean }) | null;
};

async function start(page: Page, id: string, expose = false) {
  const posts: string[] = [];
  page.on('request', request => { if (request.method() === 'POST') posts.push(request.url()); });
  await page.addInitScript(({ id, expose }) => {
    const storage = 'heijin.story-presets.v1';
    if (!localStorage.getItem(storage))
      localStorage.setItem(storage, JSON.stringify({ enabled: true, selected: id, packages: {} }));
    if (!expose) return;
    // Publish only the four real module functions in their own frame, without replacing their bodies.
    window.Blob = new Proxy(Blob, {
      construct(target, args) {
        const [parts, options] = args;
        const anchor = 'function waveOutReadConfig() {';
        if (options?.type === 'text/javascript' && typeof parts?.[0] === 'string' && parts[0].includes(anchor))
          parts[0] = parts[0].replace(anchor,
            'Object.assign(globalThis, { waveOutReadConfig, waveOutSaveConfig, waveOutPanelHtml, waveOutPrepare });\n' + anchor);
        return Reflect.construct(target, args);
      },
    });
  }, { id, expose });
  await page.goto('/');
  await ready(page);
  return posts;
}

async function ready(page: Page) {
  await page.getByRole('button', { name: '设置', exact: true }).first().waitFor();
  await expect(page.locator('iframe[data-tavern-script]')).toHaveCount(2);
}

for (const id of ['peinture-1203', 'peinture-1228']) test('R1 输出 ' + id + ' 配置读写、面板和生成快照', async ({ page }) => {
  const posts = await start(page, id, true);
  await page.waitForFunction(main => {
    const frame = document.querySelector<HTMLIFrameElement>('iframe[data-tavern-script="' + main + '"]');
    return typeof (frame?.contentWindow as OutputRealm)?.waveOutReadConfig === 'function';
  }, main);
  const result = await page.evaluate(async ({ main, key }) => {
    const realm = document.querySelector<HTMLIFrameElement>('iframe[data-tavern-script="' + main + '"]')!.contentWindow as OutputRealm;
    const url = performance.getEntriesByType('resource').find(r => new URL(r.name).pathname === '/src/presets/tavern/hostState.ts')!.name;
    const { withTheaterChat, captureAssistantPreferences } = await import(url);
    function capture<T>(run: () => T) {
      try { return run(); }
      catch (error) { return String(error); }
    }
    const read = capture(() => realm.waveOutReadConfig());
    const save = capture(() => realm.waveOutSaveConfig({ mode: 'text', unescape: true }));
    const panel = capture(() => realm.waveOutPanelHtml().includes('<'));
    const plans = [];
    for (const mode of ['auto', 'native', 'text', 'off']) for (const unescape of [false, true]) {
      const prefs = { mode, unescape };
      const variables = { scriptVariables: { [main]: { [key]: prefs } } };
      const plan = await withTheaterChat({ id: 'output', task: '测试', author: '测试' }, 'openai', variables, async () => capture(() => {
        const body = { messages: [{ role: 'user', content: '渡口' }], stream: unescape, model: 'test', chat_completion_source: 'openai' };
        const prepared = realm.waveOutPrepare(body);
        return prepared && { mode: prepared.mode, unescape: prepared.unescape, streaming: prepared.streaming };
      }));
      plans.push(plan);
    }
    const prepare = (saveDuringRequest: boolean) => withTheaterChat({ id: 'output', task: '测试', author: '测试' },
      'openai', captureAssistantPreferences().overrides, async () => capture(() => {
        if (saveDuringRequest) realm.waveOutSaveConfig({ mode: 'native', unescape: false });
        const local = realm.waveOutReadConfig();
        const plan = realm.waveOutPrepare({ messages: [{ role: 'user', content: '渡口' }], stream: false, model: 'test', chat_completion_source: 'openai' });
        return { local, mode: plan?.mode, unescape: plan?.unescape };
      }));
    const current = await prepare(true), next = await prepare(false);
    return { read, save, panel, plans, current, next, global: 'prefs' in realm };
  }, { main, key });
  expect(posts).toEqual([]);
  expect(result).toEqual({
    read: { mode: 'auto', unescape: false }, save: { mode: 'text', unescape: true }, panel: true, global: false,
    current: { local: { mode: 'native', unescape: false }, mode: 'text', unescape: true },
    next: { local: { mode: 'native', unescape: false }, mode: 'native', unescape: false },
    plans: ['text', 'native', 'text', 'off'].flatMap(mode => [false, true].map(unescape =>
      mode === 'off' ? null : { mode, unescape, streaming: unescape })),
  });
});

async function outputPanel(page: Page) {
  await page.getByRole('button', { name: '设置', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: '设置', exact: true });
  const back = dialog.getByRole('button', { name: '返回设置', exact: true });
  if (await back.isVisible()) await back.click();
  await dialog.getByRole('button', { name: '文学预设', exact: true }).click();
  await dialog.getByRole('button', { name: '王朝预设设置' }).click();
  const panel = page.getByRole('dialog', { name: '王朝预设设置' });
  await panel.getByRole('navigation', { name: '预设设置分区' }).getByRole('button').filter({ hasText: '采样与输出' }).click();
  const select = (name: string) => panel.getByRole('group', { name: '正文交付' }).getByRole('button', { name, exact: true });
  return { select, panel, dialog, unescape: panel.getByLabel('还原额外转义') };
}


for (const [id, mode, next] of [['peinture-1203', '文本标记', 'peinture-1228'], ['peinture-1228', '工具参数', '']]) {
  test('R1 输出 ' + id + ' 王朝设置保存、刷新及' + (next ? '切版' : '卸载'), async ({ page }) => {
    const posts = await start(page, id);
    const { select, panel, unescape } = await outputPanel(page);
    await expect(select('自动')).toHaveAttribute('aria-pressed', 'true');
    await expect(unescape).not.toBeChecked();
    await select(mode).click();
    await unescape.check();
    await panel.getByRole('button', { name: '保存调整' }).click();
    await expect(panel.getByRole('status').filter({ hasText: '已保存' })).toBeVisible();
    await page.reload();
    await ready(page);
    const saved = await outputPanel(page);
    await expect(saved.select(mode)).toHaveAttribute('aria-pressed', 'true');
    await expect(saved.unescape).toBeChecked();
    await saved.panel.getByRole('button', { name: '关闭预设设置' }).click();
    await chooseStoryPreset(saved.dialog, next);
    await Promise.all([page.waitForNavigation(), saved.dialog.getByRole('button', { name: '保存预设并刷新' }).click()]);
    await page.getByRole('button', { name: '设置', exact: true }).first().waitFor();
    await expect(page.locator('iframe[data-tavern-script]')).toHaveCount(next ? 2 : 0);
    if (next) {
      const other = await outputPanel(page);
      await expect(other.select('自动')).toHaveAttribute('aria-pressed', 'true');
      await expect(other.unescape).not.toBeChecked();
    }
    expect(posts).toEqual([]);
    expect(await page.evaluate(({ id, key, main }) => JSON.parse(localStorage.getItem('heijin.story-presets.v1')!)
      .packages[id].scriptVariables[main][key], { id, key, main })).toEqual({ mode: next ? 'text' : 'native', unescape: true });
  });
}
