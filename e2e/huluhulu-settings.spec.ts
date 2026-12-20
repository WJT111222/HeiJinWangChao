import { expect, test } from './helpers/test';
import { closeWorkflowSheet, openGameTools, workflowTrigger } from './helpers/gameLayout';
import { loadGameReader } from './helpers/gameReader';
import fixture from './fixtures/peinture-game.json' with { type: 'json' };
import manifest from '../src/presets/huluhulu/manifest.json' with { type: 'json' };
import type { Page } from '@playwright/test';
import { chooseStoryPreset } from './helpers/storyPreset';

async function enterSeededGame(page: Page, thinking = false, actionOptions = false, action?: string,
  options: { secondSave?: boolean; autoRetry?: boolean } = {}) {
  await page.goto('/');
  await page.getByRole('button', { name: '设置', exact: true }).first().waitFor();
  await page.evaluate(async ({ sample, thinking, actionOptions, action, options }) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('heijinwangchao');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const tx = db.transaction(['saves', 'drafts'], 'readwrite');
      for (const { name, records } of sample.rows)
        for (const record of records) {
          const original = action !== undefined && 'userInput' in record ? { ...record, userInput: action } : record;
          tx.objectStore(name).put(original);
          if (options.secondSave) tx.objectStore(name).put({ ...original, saveId: 'peinture-smoke-b',
            ...('title' in original ? { title: '第二存档' } : {}),
            ...('turnId' in original ? { turnId: 'turn-b' } : {}) });
        }
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
    } finally { db.close(); }
    const config = structuredClone(sample.config), settings = structuredClone(sample.settings);
    settings.runtime = { ...settings.runtime, streamStory: false,
      ...(options.autoRetry ? { failureAutoRetry: true, maxAutoRetries: 1 } : {}) };
    settings.prompts.actionOptions = actionOptions;
    localStorage.setItem('heijin.ai.v1', JSON.stringify(config));
    localStorage.setItem(sample.settingsKey, JSON.stringify(settings));
    localStorage.setItem('heijin.story-presets.v1', JSON.stringify({ enabled: true, selected: 'huluhulu-120',
      packages: thinking ? { 'huluhulu-120': { version: sample.manifest.version,
        entries: { 'show-thinking': { enabled: true } }, scripts: {} } } : {} }));
    sessionStorage.setItem('heijin.credential.v1:fixture-channel', 'fixture-only');
  }, { sample: { ...fixture, manifest }, thinking, actionOptions, action, options });
  await page.reload();
  await loadGameReader(page, () => page.goto('/#game/peinture-smoke'));
  await openGameTools(page);
}

test('呼噜呼噜预设在双端可启用、编辑缝合槽并保存', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByRole('button', { name: '文学预设', exact: true }).click();
  await chooseStoryPreset(page, 'huluhulu-120');
  await Promise.all([
    page.waitForNavigation(),
    page.getByRole('button', { name: '保存预设并刷新' }).click(),
  ]);
  await expect(page.locator('iframe[data-tavern-script]')).toHaveCount(1);
  // The host mounts the iframe before the script registers its event handlers.
  await page.waitForFunction(() => Boolean(Reflect.get(window, '__huluhuluEventHandlers')));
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
  let scannerStarted!: () => void, releaseScanner!: () => void;
  const started = new Promise<void>(resolve => { scannerStarted = resolve; });
  const released = new Promise<void>(resolve => { releaseScanner = resolve; });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.hostname === 'peinture.mock.invalid') {
      const body = route.request().postDataJSON() as { model: string };
      sent.push(body);
      if (sent.length === 2) { scannerStarted(); await released; }
      const content = sent.length === 1 ? '' : sent.length === 2 ? '{"terms":[]}'
        : '<正文>船靠岸了，林舟沿着石阶往上走。</正文><短期记忆>林舟上岸</短期记忆><变量规划>[]</变量规划>';
      return route.fulfill({ json: { choices: [{ message: { content }, finish_reason: 'stop' }] } });
    }
    return ['localhost', '127.0.0.1'].includes(url.hostname) || url.protocol === 'blob:'
      ? route.continue() : route.abort();
  });
  await enterSeededGame(page, false, false, '我去码头查收船只。');
  await page.getByRole('button', { name: '生成开局正文', exact: true }).click();
  await started;
  const source = () => page.evaluate(async () => {
    const path = '/src/services/storage/saveRepository.ts';
    const { SaveRepository } = await import(path);
    const repo = await SaveRepository.open();
    try {
      const draft = await repo.loadDraft('peinture-smoke');
      if (draft.stageStatus.story === 'pending') return;
      const { generation, worldviewHash } = await repo.prepareWorldview(draft, true);
      return { generation, worldviewHash, status: draft.stageStatus.story, current: await repo.readOfficialEdition(draft.saveId) };
    } finally { repo.close(); }
  });
  await expect.poll(source).toMatchObject({ status: 'failed', current: 'v2' });
  const failed = await source();
  // Simulate another tab changing this save while the original scanner is still pending.
  await page.evaluate(async () => {
    const path = '/src/services/storage/saveRepository.ts';
    const { SaveRepository } = await import(path);
    const repo = await SaveRepository.open();
    try { await repo.setOfficialEdition('peinture-smoke', null, 'v2', 'v3'); }
    finally { repo.close(); }
  });
  releaseScanner();
  await expect(page.locator('.story-entry.latest .story-reading')).toContainText('船靠岸了', { timeout: 20_000 });
  expect(sent).toHaveLength(3);
  expect(sent[1].model).toBe('pg/gemini-3.5-flash-lite');
  for (const request of [sent[0], sent[2]]) {
    const wire = JSON.stringify(request).replaceAll('\u2800', '');
    expect(wire.match(/｜V[23]\.0/g)).toEqual(['｜V2.0', '｜V2.0']);
  }
  expect(await source()).toEqual({ ...failed, status: 'ready', current: 'v3' });
});

test('A 存档自愈诊断晚到时不会对 B 存档启动正文', async ({ page }) => {
  test.setTimeout(45_000);
  let scannerStarted!: () => void, releaseScanner!: () => void;
  const started = new Promise<void>(resolve => { scannerStarted = resolve; });
  const released = new Promise<void>(resolve => { releaseScanner = resolve; });
  const sent: string[] = [];
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.hostname === 'peinture.mock.invalid') {
      sent.push(route.request().postData() ?? '');
      if (sent.length === 2) { scannerStarted(); await released; }
      return route.fulfill({ json: { choices: [{ message: { content: sent.length === 1 ? '' : sent.length === 2 ? '{"terms":[]}'
        : '<正文>不应生成 B 的正文。</正文><短期记忆>无</短期记忆><变量规划>[]</变量规划>' }, finish_reason: 'stop' }] } });
    }
    return ['localhost', '127.0.0.1'].includes(url.hostname) || url.protocol === 'blob:' ? route.continue() : route.abort();
  });
  await enterSeededGame(page, false, false, '我去码头。', { secondSave: true });
  await page.getByRole('button', { name: '生成开局正文', exact: true }).click();
  await started;
  await page.goto('/#game/peinture-smoke-b');
  await expect(page.getByRole('button', { name: '生成开局正文', exact: true })).toBeVisible();
  releaseScanner();
  await page.waitForTimeout(300); // Covers the script's 180 ms delayed retry.
  expect(sent).toHaveLength(2);
  await expect(page.locator('.story-entry.latest .story-reading')).toHaveCount(0);
});

test('取消游戏自动重试后，未完成的自愈诊断不能再启动正文', async ({ page }) => {
  test.setTimeout(45_000);
  let scannerStarted!: () => void, releaseScanner!: () => void;
  const started = new Promise<void>(resolve => { scannerStarted = resolve; });
  const released = new Promise<void>(resolve => { releaseScanner = resolve; });
  const sent: string[] = [];
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.hostname === 'peinture.mock.invalid') {
      sent.push(route.request().postData() ?? '');
      if (sent.length === 2) { scannerStarted(); await released; }
      return route.fulfill({ json: { choices: [{ message: { content: sent.length === 1 ? '格式错误但非空' : sent.length === 2 ? '{"terms":[]}'
        : '<正文>不应重新生成。</正文><短期记忆>无</短期记忆><变量规划>[]</变量规划>' }, finish_reason: 'stop' }] } });
    }
    return ['localhost', '127.0.0.1'].includes(url.hostname) || url.protocol === 'blob:' ? route.continue() : route.abort();
  });
  await enterSeededGame(page, false, false, '我去码头。', { autoRetry: true });
  await page.getByRole('button', { name: '生成开局正文', exact: true }).click();
  await closeWorkflowSheet(page);
  await started;
  await page.locator('.retry-status button').click();
  releaseScanner();
  await page.waitForTimeout(3_300); // Covers both the script timer and native 3 s retry backoff.
  expect(sent).toHaveLength(2);
  await expect(page.locator('.story-entry.latest .story-reading')).toHaveCount(0);
});

test('原生正文含同名标签时按原文显示', async ({ page }) => {
  await enterSeededGame(page);
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('heijinwangchao');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const tx = db.transaction('drafts', 'readwrite'), drafts = tx.objectStore('drafts');
      const draft = await new Promise<Record<string, unknown>>((resolve, reject) => {
        const request = drafts.get('peinture-smoke');
        request.onsuccess = () => resolve(request.result as Record<string, unknown>);
        request.onerror = () => reject(request.error);
      });
      drafts.put({ ...draft, story: { turnKind: 'opening', narrative: '开场。<thinking>原文思考</thinking><scene_status>原文状态</scene_status><mini_theater>原文番外</mini_theater>',
        summary: '开场。', variableGuide: [] }, stageStatus: { ...draft.stageStatus as object, story: 'ready' } });
      await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error); });
    } finally { db.close(); }
    localStorage.setItem('heijin.story-presets.v1', JSON.stringify({ enabled: false, selected: null, packages: {} }));
  });
  await page.reload();
  const reading = page.locator('.story-entry.latest .story-reading');
  await expect(reading).toContainText('<thinking>原文思考</thinking>');
  await expect(reading).toContainText('<scene_status>原文状态</scene_status>');
  await expect(reading).toContainText('<mini_theater>原文番外</mini_theater>');
  await expect(reading.locator('.hulu-scene-status, .hulu-mini-theater')).toHaveCount(0);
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
