import { expect, test } from './helpers/test';
import { closeWorkflowSheet, openGameTools, workflowTrigger } from './helpers/gameLayout';
import fixture from './fixtures/peinture-game.json' with { type: 'json' };
import manifest from '../src/presets/huluhulu/manifest.json' with { type: 'json' };
import type { Page } from '@playwright/test';

async function enterSeededGame(page: Page, thinking = false, actionOptions = false, action?: string) {
  await page.goto('/');
  await page.getByRole('button', { name: '设置', exact: true }).first().waitFor();
  await page.evaluate(async ({ sample, thinking, actionOptions, action }) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('heijinwangchao');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const tx = db.transaction(['saves', 'drafts'], 'readwrite');
      for (const { name, records } of sample.rows)
        for (const record of records)
          tx.objectStore(name).put(action !== undefined && 'userInput' in record ? { ...record, userInput: action } : record);
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
    } finally { db.close(); }
    const config = structuredClone(sample.config), settings = structuredClone(sample.settings);
    settings.runtime.streamStory = false;
    settings.prompts.actionOptions = actionOptions;
    localStorage.setItem('heijin.ai.v1', JSON.stringify(config));
    localStorage.setItem(sample.settingsKey, JSON.stringify(settings));
    localStorage.setItem('heijin.story-presets.v1', JSON.stringify({ enabled: true, selected: 'huluhulu-120',
      packages: thinking ? { 'huluhulu-120': { version: sample.manifest.version,
        entries: { 'show-thinking': { enabled: true } }, scripts: {} } } : {} }));
    sessionStorage.setItem('heijin.credential.v1:fixture-channel', 'fixture-only');
  }, { sample: { ...fixture, manifest }, thinking, actionOptions, action });
  await page.reload();
  await page.goto('/#game/peinture-smoke');
  await openGameTools(page);
}

test('呼噜呼噜预设在双端可启用、编辑缝合槽并保存', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByRole('button', { name: '文学预设', exact: true }).click();
  await page.getByLabel('正文预设').selectOption('huluhulu-120');
  await Promise.all([
    page.waitForNavigation(),
    page.getByRole('button', { name: '保存预设并刷新' }).click(),
  ]);
  await expect(page.locator('iframe[data-tavern-script]')).toHaveCount(1);
  const bridge = await page.evaluate(() => {
    type Payload = { chat: Array<{ role: string; content: string }>; dryRun: boolean };
    const host = window as Window & { __huluhuluEventHandlers?: {
      onPromptReady: (payload: Payload) => void;
      onGenEnded: (count: number, accepted: boolean) => void;
    } };
    const hooks = host.__huluhuluEventHandlers!;
    const preview: Payload = { dryRun: true, chat: [
      { role: 'system', content: '<slot_style>自选样式</slot_style>' },
      { role: 'system', content: '<builtin_daily_style>默认样式</builtin_daily_style>' },
      { role: 'system', content: '<slot_tail>尾注</slot_tail>' },
    ] };
    hooks.onPromptReady(preview);
    const frame = document.querySelector<HTMLIFrameElement>('iframe[data-tavern-script]')!;
    const realm = frame.contentWindow as Window & {
      huluhuluPostprocess: (text: string) => string;
      __huluhuluSelfHealApi: { getState: () => { turnState: { handled: boolean; active: boolean } } };
    };
    hooks.onPromptReady({ dryRun: false, chat: [{ role: 'system', content: '连接测试' }] });
    hooks.onGenEnded(1, true);
    return { preview: preview.chat.map(row => row.content).join('\n'),
      restored: realm.huluhuluPostprocess('甲\u2800乙'),
      turn: realm.__huluhuluSelfHealApi.getState().turnState };
  });
  expect(bridge.preview).toContain('自选样式');
  expect(bridge.preview).not.toContain('默认样式');
  expect(bridge.preview).toContain('Co-Author Craft Note');
  expect(bridge.restored).toBe('甲乙');
  expect(bridge.turn).toMatchObject({ handled: true, active: false });
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByRole('button', { name: '文学预设', exact: true }).click();
  await page.getByRole('button', { name: '呼噜呼噜设置' }).click();
  const editor = page.locator('.hulu-panel');
  await expect(editor).toBeVisible();
  await expect(editor.getByText('已启用 31 项')).toBeVisible();
  await expect(editor.getByText('已初始化')).toBeVisible();
  await editor.getByRole('button', { name: /自愈词库/ }).click();
  await expect(page.locator('#hulu-self-heal-modal-overlay')).toBeVisible();
  await page.locator('#hulu-sh-close').click();
  await editor.getByRole('searchbox', { name: '查找条目' }).fill('slot-top');
  const row = editor.locator('.hulu-entry');
  await expect(row).toHaveCount(1);
  await row.getByRole('checkbox').check();
  await row.getByText('编辑内容').click();
  await row.getByRole('textbox').fill('测试缝合槽');
  await editor.getByRole('button', { name: '保存调整' }).click();
  await expect(editor.getByRole('status')).toContainText('已保存');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('heijin.story-presets.v1') ?? '{}'));
  expect(saved.packages['huluhulu-120'].entries['slot-top']).toEqual({ enabled: true, content: '测试缝合槽' });
});

test('空回复触发原脚本副请求并在当前回合自愈重试', async ({ page }) => {
  test.setTimeout(45_000);
  const sent: Array<{ model: string }> = [];
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.hostname === 'peinture.mock.invalid') {
      const body = route.request().postDataJSON() as { model: string };
      sent.push(body);
      const content = sent.length === 1 ? '' : sent.length === 2 ? '{"terms":[]}'
        : '<正文>船靠岸了，林舟沿着石阶往上走。</正文><短期记忆>林舟上岸</短期记忆><变量规划>[]</变量规划>';
      return route.fulfill({ json: { choices: [{ message: { content }, finish_reason: 'stop' }] } });
    }
    return ['localhost', '127.0.0.1'].includes(url.hostname) || url.protocol === 'blob:'
      ? route.continue() : route.abort();
  });
  await enterSeededGame(page, false, false, '我去码头查收船只。');
  await page.getByRole('button', { name: '生成开局正文', exact: true }).click();
  await expect(page.locator('.story-entry.latest .story-reading')).toContainText('船靠岸了', { timeout: 20_000 });
  expect(sent).toHaveLength(3);
  expect(sent[1].model).toBe('pg/gemini-3.5-flash-lite');
});

test('呼噜呼噜正式生成走王朝正文格式，成功回合不触发自愈副请求', async ({ page }) => {
  const sent: string[] = [];
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.hostname === 'peinture.mock.invalid') {
      sent.push(route.request().postData() ?? '');
      return route.fulfill({ json: { choices: [{ message: { content:
        '<thinking>简短提纲</thinking><正文>船靠岸了，林舟沿着石阶往上走。<scene_status>状态测试</scene_status></正文><短期记忆>林舟上岸</短期记忆><变量规划>[]</变量规划>',
      }, finish_reason: 'stop' }] } });
    }
    return ['localhost', '127.0.0.1'].includes(url.hostname) || url.protocol === 'blob:'
      ? route.continue() : route.abort();
  });
  await enterSeededGame(page, true, true);
  await page.getByRole('button', { name: '生成开局正文', exact: true }).click();
  await expect(page.locator('.story-entry.latest .hulu-scene-status')).toContainText('状态测试');
  await expect(page.locator('.story-entry.latest .story-reading')).toContainText('船靠岸了');
  await expect(page.locator('.story-entry.latest .hulu-thinking')).toBeVisible();
  await closeWorkflowSheet(page);
  if (await page.locator('.workflow-disclosure').evaluate(element => element.hasAttribute('open')))
    await workflowTrigger(page).click();
  await page.locator('.story-entry.latest .hulu-thinking summary').click();
  await expect(page.locator('.story-entry.latest .hulu-thinking')).toContainText('简短提纲');
  expect(sent).toHaveLength(1);
  expect(JSON.parse(sent[0]).messages.at(-1).content).toContain('<行动选项>');
  const secondary = await page.evaluate(async () => {
    type SubApi = {
      getConfig: () => Record<string, unknown>;
      resolveSubApiTarget: (config: Record<string, unknown>) => { via: string; ok: boolean };
      sendSubApiRequest: (target: unknown, messages: unknown[]) => Promise<{ ok: boolean; text: string }>;
    };
    const realm = document.querySelector<HTMLIFrameElement>('iframe[data-tavern-script]')!.contentWindow as Window & {
      __huluhuluSelfHealApi: SubApi;
    };
    const api = realm.__huluhuluSelfHealApi;
    const profile = api.resolveSubApiTarget({ ...api.getConfig(), subMode: 'st_profile', subProfileId: 'fixture-channel' });
    const profileReply = await api.sendSubApiRequest(profile, [{ role: 'user', content: '连接测试' }]);
    const sameSource = api.resolveSubApiTarget({ ...api.getConfig(), subMode: 'same_source' });
    const sourceReply = await api.sendSubApiRequest(sameSource, [{ role: 'user', content: '连接测试' }]);
    return { profile: { via: profile.via, ok: profileReply.ok, text: profileReply.text },
      sameSource: { via: sameSource.via, ok: sourceReply.ok, text: sourceReply.text } };
  });
  expect(secondary.profile).toMatchObject({ via: 'connection_manager', ok: true });
  expect(secondary.sameSource).toMatchObject({ via: 'same_source_backend', ok: true });
  expect(secondary.profile.text).toContain('船靠岸了');
  expect(secondary.sameSource.text).toContain('船靠岸了');
  expect(sent).toHaveLength(3);
});
