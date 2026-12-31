import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Locator, Page } from '@playwright/test';
import { expect, test as base } from './helpers/test';
import { closeWorkflowSheet, openGameTools, openSettings } from './helpers/gameLayout';
import { loadGameReader } from './helpers/gameReader';
import { chooseStoryPreset, storyPresetVersion } from './helpers/storyPreset';
import { seedHuluGame } from './huluhuluGame';

const preset = 'huluhulu-125';
const version = '1.2.5-heijin.1';
const old = 'huluhulu-120';
const action = '我去码头查收船只。';
const slot = '合成东港总纲';
const oldSlot = '合成西港总纲';
const scanner = 'pg/gemini-3.5-flash-lite';
const lexicon = 'hulu-self-heal-lexicon:v1:huluhulu-125';
const settings = 'hulu-self-heal-settings:v1:huluhulu-125';
const response = (body: string) => '<正文>' + body + '</正文><短期记忆>林舟上岸</短期记忆><变量规划>[]</变量规划>';
const reading = (page: Page) => page.locator('.story-entry.latest .story-reading');

type RequestRecord = { model: string; stream: boolean; temperature: number; slot: number; oldSlot: number; tags: boolean };
type Run = { baseUrl: string; requests: RequestRecord[]; replies: (string | number | Promise<string>)[]; evidence: Record<string, unknown> };
const test = base.extend<{ run: Run }>({
  run: async ({ baseURL }, use, info) => {
    const run: Run = { baseUrl: '', requests: [], replies: [], evidence: {} };
    const unexpected: string[] = [];
    const upstream = createServer(async (request, reply) => {
      reply.setHeader('Access-Control-Allow-Origin', new URL(baseURL!).origin);
      reply.setHeader('Access-Control-Allow-Headers', request.headers['access-control-request-headers'] ?? '*');
      reply.setHeader('Access-Control-Allow-Methods', 'OPTIONS, GET, POST');
      if (request.method === 'OPTIONS') { reply.writeHead(204).end(); return; }
      reply.setHeader('Content-Type', 'application/json');
      if (request.method === 'GET' && request.url === '/v1/models') { reply.end('{"data":[]}'); return; }
      if (request.method !== 'POST' || request.url !== '/v1/chat/completions') {
        unexpected.push(request.method + ' ' + request.url);
        reply.writeHead(405).end();
        return;
      }
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const wire = JSON.stringify(body.messages).replaceAll('\u2800', '');
      const index = run.requests.length;
      run.requests.push({ model: body.model, stream: body.stream === true, temperature: body.temperature,
        slot: wire.split(slot).length - 1, oldSlot: wire.split(oldSlot).length - 1, tags: /<\/?slot_top>/u.test(wire) });
      const content = await run.replies[index];
      if (typeof content !== 'string') {
        reply.writeHead(content ?? 500).end('{"error":"synthetic failure"}');
        return;
      }
      if (body.stream) {
        reply.setHeader('Content-Type', 'text/event-stream');
        for (const [i, part] of [content.slice(0, 2), content.slice(2)].entries()) {
          reply.write('data: ' + JSON.stringify({ choices: [{ delta: { content: part }, finish_reason: i ? 'stop' : null }] }) + '\n\n');
        }
        reply.end('data: [DONE]\n\n');
      } else {
        reply.end(JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] }));
      }
    });
    await new Promise<void>((resolve, reject) => {
      upstream.once('error', reject);
      upstream.listen(0, '127.0.0.1', resolve);
    });
    run.baseUrl = 'http://127.0.0.1:' + (upstream.address() as AddressInfo).port + '/v1';
    try {
      await use(run);
    } finally {
      upstream.closeAllConnections();
      await new Promise<void>(resolve => upstream.close(() => resolve()));
    }
    await info.attach('huluhulu-125.json', { contentType: 'application/json', body: JSON.stringify({
      test: info.title, device: info.project.name, round: info.repeatEachIndex + 1, retry: info.retry,
      preset, version, count: run.requests.length, requests: run.requests, ...run.evidence,
    }, null, 2) });
    expect(unexpected).toEqual([]);
  },
});

test.use({ mockGenerationProbe: false });

async function openLiterary(page: Page) {
  await openSettings(page);
  const dialog = page.getByRole('dialog', { name: '设置', exact: true });
  const back = dialog.getByRole('button', { name: '返回设置', exact: true });
  if (await back.isVisible()) await back.click();
  await dialog.getByRole('button', { name: '文学预设', exact: true }).click();
  return dialog;
}

async function switchTo(page: Page, id: string) {
  const dialog = page.getByRole('dialog', { name: '设置', exact: true });
  if (!await dialog.isVisible()) await openLiterary(page);
  await chooseStoryPreset(dialog, id);
  await expect(storyPresetVersion(dialog)).toHaveValue(id);
  await Promise.all([page.waitForNavigation(), dialog.getByRole('button', { name: '保存预设并刷新' }).click()]);
}

async function openEditor(page: Page, id = preset) {
  const dialog = await openLiterary(page);
  await expect(storyPresetVersion(dialog)).toHaveValue(id);
  await dialog.getByRole('button', { name: '呼噜呼噜设置' }).click();
  await expect(page.locator('iframe[data-tavern-script]')).toHaveCount(1);
  const panel = page.locator('.hulu-panel');
  await expect(panel.getByText('已初始化')).toBeVisible();
  await panel.getByRole('searchbox', { name: '查找条目' }).fill('slot-top');
  await expect(panel.locator('.hulu-entry')).toHaveCount(1);
  await panel.getByText('编辑内容', { exact: true }).click();
  return panel;
}

async function saveSlot(panel: Locator, text: string, temperature: string) {
  const row = panel.locator('.hulu-entry');
  await expect(row.getByRole('checkbox')).not.toBeChecked();
  await row.getByRole('checkbox').check();
  await row.getByRole('textbox').fill('<slot_top>' + text + '</slot_top>');
  await panel.getByRole('spinbutton', { name: '温度' }).fill(temperature);
  await panel.getByRole('button', { name: '保存调整' }).click();
  await expect(panel.getByRole('status')).toContainText('已保存');
}

async function addWord(panel: Locator, word: string, model?: string) {
  await panel.getByRole('button', { name: /自愈词库/ }).click();
  if (model) {
    await expect(panel.locator('#hulu-sh-model')).toHaveValue(scanner);
    await expect(panel.locator('#hulu-sh-lex-list')).not.toContainText('西港灯塔');
    await panel.locator('#hulu-sh-model').fill(model);
  }
  await panel.locator('#hulu-sh-add-input').fill(word);
  await panel.locator('#hulu-sh-add-btn').click();
  await expect(panel.locator('#hulu-sh-lex-list')).toContainText(word);
  await panel.locator('#hulu-sh-close').click();
}

async function draft(page: Page, saveId = 'peinture-smoke') {
  return page.evaluate(async ({ saveId, lexicon }) => {
    const { SaveRepository } = await import('/src/services/storage/saveRepository.ts' as string);
    const repo = await SaveRepository.open();
    try {
      const d = await repo.loadDraft(saveId);
      return { saveId: d.saveId, turnId: d.turnId, status: d.stageStatus.story, revision: d.storyRevision,
        writing: d.storyWriting, summary: d.story?.summary, narrative: d.story?.narrative,
        words: JSON.parse(localStorage.getItem(lexicon) ?? '[]') };
    } finally { repo.close(); }
  }, { saveId, lexicon });
}

// A full assistant turn lets the rescue button rewrite the same bound action.
const text = '船靠岸了。' + '林舟沿着石阶往上走，港口的钟声在水面回荡。'.repeat(16);
const opening = response(text.replace('靠岸', '靠\u2800岸') + '<scene_status>东港晴</scene_status>');
const expected = { model: 'fixture', temperature: 0.71, slot: 1, oldSlot: 0, tags: false, stream: false };

async function verifyDelivery(page: Page, run: Run, withWord: boolean) {
  await loadGameReader(page, () => page.goto('/?saved#game/peinture-smoke'));
  const saved = await page.evaluate(({ preset, lexicon }) => {
    const pref = JSON.parse(localStorage.getItem('heijin.story-presets.v1')!);
    const current = pref.packages[preset];
    return { selected: pref.selected, version: current.version, slot: current.entries['slot-top'],
      temperature: current.sampling.temperature, words: JSON.parse(localStorage.getItem(lexicon) ?? '[]') };
  }, { preset, lexicon });
  run.evidence.afterRefresh = saved;
  expect(saved).toMatchObject({ selected: preset, version, temperature: 0.71,
    slot: { enabled: true, content: '<slot_top>' + slot + '</slot_top>' }, words: withWord ? [{ term: '蓝灯塔', source: 'manual' }] : [] });
  expect(run.requests).toEqual([]);
  await openGameTools(page);
  await closeWorkflowSheet(page);
  await page.getByRole('button', { name: '生成开局正文', exact: true }).click();
  await expect(reading(page)).toContainText(text);
  await expect(reading(page).locator('.hulu-scene-status')).toHaveText('📊 东港晴');
  await expect(reading(page)).not.toContainText('<scene_status>');
  const normal = await draft(page);
  run.evidence.normal = { ...normal, count: run.requests.length };
  expect(normal).toMatchObject({ turnId: 'fixture-turn', status: 'ready', revision: 1, summary: '林舟上岸',
    writing: { source: 'preset', id: preset, version } });
  expect(normal.narrative).toContain(text);
  expect(run.requests).toEqual([expected]);

  return normal;
}

test('呼噜呼噜 125 主场景 · 缝合设置、保存刷新与正常正文交付', { tag: '@core' }, async ({ page, run }) => {
  run.replies.push(opening);
  await seedHuluGame(page, { baseUrl: run.baseUrl, preset: null, action });
  await switchTo(page, preset);
  const panel = await openEditor(page);
  await expect(panel.getByText('已启用 31 项')).toBeVisible();
  await saveSlot(panel, slot, '0.71');
  await verifyDelivery(page, run, false);
});

test('呼噜呼噜 125 三按钮 · 缝合体检、词库刷新、顺毛急救仅重写当前草稿', async ({ page, run }) => {
  const rescue = '第二次钟响时，林舟走到了灯塔。';
  run.replies.push(opening, response(rescue));
  await page.addInitScript(({ preset, original }) => {
    if (window.top !== window || location.search || localStorage.getItem('heijin.story-presets.v1') !== null) return;
    localStorage.setItem('heijin.story-presets.v1', JSON.stringify({ enabled: true, selected: preset, packages: {
      [preset]: original,
    } }));
  }, { preset, original: slotOverride(preset, slot, 0.71) });
  await seedHuluGame(page, { baseUrl: run.baseUrl, preset: null, action });
  const panel = await openEditor(page);
  await panel.getByRole('button', { name: /缝合体检/ }).click();
  await panel.getByText('已初始化').click();
  await expect(panel.getByText(/当前启用 \d+ 字符.*生效缝合槽.*前置总纲槽/)).toBeVisible();
  await addWord(panel, '蓝灯塔');
  const normal = await verifyDelivery(page, run, true);
  const restored = await openEditor(page);
  await expect(restored.locator('.hulu-entry').getByRole('checkbox')).toBeChecked();
  await expect(restored.locator('.hulu-entry').getByRole('textbox')).toHaveValue('<slot_top>' + slot + '</slot_top>');
  await expect(restored.getByRole('spinbutton', { name: '温度' })).toHaveValue('0.71');
  await restored.getByRole('button', { name: /自愈词库/ }).click();
  await expect(restored.locator('#hulu-sh-lex-list')).toContainText('蓝灯塔');
  await restored.locator('#hulu-sh-close').click();
  expect(run.requests).toEqual([expected]);
  await restored.getByRole('button', { name: /顺毛急救/ }).click();
  await expect.poll(() => draft(page)).toMatchObject({ turnId: normal.turnId, status: 'ready', revision: 2,
    writing: normal.writing, narrative: rescue, words: normal.words });
  run.evidence.manualRescue = await draft(page);
  expect(run.requests).toEqual([expected, expected]);
});

const close = (dialog: Locator) => dialog.getByRole('button', { name: '关闭资料界面', exact: true }).click();
const generate = (page: Page) => page.getByRole('button', { name: '生成开局正文', exact: true }).click();

const slotOverride = (id: string, text: string, temperature: number) => ({
  version: id === old ? '1.2.0-heijin.1' : version, scripts: {}, sampling: { temperature },
  entries: { 'slot-top': { enabled: true, content: '<slot_top>' + text + '</slot_top>' } },
});

test('呼噜呼噜 125 旧版 → 新版 → 旧版 · 编辑与词库各自独立', async ({ page, run }) => {
  await page.addInitScript(({ old, original }) => {
    if (window !== window.top || sessionStorage.getItem('hulu-seeded')) return;
    sessionStorage.setItem('hulu-seeded', '1');
    localStorage.setItem('heijin.story-presets.v1', JSON.stringify({ enabled: true, selected: old, packages: { [old]: original } }));
    localStorage.setItem('hulu-self-heal-settings:v1', JSON.stringify({ subModel: 'west-scanner' }));
    localStorage.setItem('hulu-self-heal-lexicon:v1', JSON.stringify([{ term: '西港灯塔', source: 'manual' }]));
  }, { old, original: slotOverride(old, oldSlot, 0.67) });
  await page.goto('/');
  await openLiterary(page);
  await expect(storyPresetVersion(page)).toHaveValue(old);
  await switchTo(page, preset);
  const second = await openEditor(page);
  await expect(second.getByRole('spinbutton', { name: '温度' })).toHaveValue('0.9');
  await saveSlot(second, slot, '0.65');
  await addWord(second, '东港灯塔', 'east-scanner');
  await close(second);
  await switchTo(page, old);
  const restored = await openEditor(page, old);
  await expect(restored.locator('.hulu-entry').getByRole('textbox')).toHaveValue('<slot_top>' + oldSlot + '</slot_top>');
  await expect(restored.getByRole('spinbutton', { name: '温度' })).toHaveValue('0.67');
  await restored.getByRole('button', { name: /自愈词库/ }).click();
  await expect(restored.locator('#hulu-sh-model')).toHaveValue('west-scanner');
  await expect(restored.locator('#hulu-sh-lex-list')).toContainText('西港灯塔');
  await expect(restored.locator('#hulu-sh-lex-list')).not.toContainText('东港灯塔');
  await restored.locator('#hulu-sh-close').click();
  expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!), lexicon))
    .toMatchObject([{ term: '东港灯塔', source: 'manual' }]);
  expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!).subModel, settings)).toBe('east-scanner');
  expect(run.requests).toEqual([]);
});

for (const active of [old, preset] as const) test('呼噜呼噜恢复默认只影响 ' + active, async ({ page, run }) => {
  const packages = { [old]: slotOverride(old, oldSlot, 0.67), [preset]: slotOverride(preset, slot, 0.65) };
  const other = active === old ? preset : old;
  await page.addInitScript(value => {
    if (window === window.top && !localStorage.getItem('heijin.story-presets.v1'))
      localStorage.setItem('heijin.story-presets.v1', JSON.stringify(value));
  }, { enabled: true, selected: active, packages });
  await page.goto('/');
  const restored = await openEditor(page, active);
  await expect(restored.getByRole('spinbutton', { name: '温度' })).toHaveValue(String(packages[active].sampling.temperature));
  await expect(restored.locator('.hulu-entry').getByRole('checkbox')).toBeChecked();
  await restored.getByRole('button', { name: '恢复预设默认' }).click();
  await expect(restored.locator('.hulu-entry').getByRole('checkbox')).not.toBeChecked();
  await expect(restored.getByRole('spinbutton', { name: '温度' })).toHaveValue('0.9');
  await restored.getByRole('button', { name: '保存调整' }).click();
  await expect(restored.getByRole('status')).toContainText('已保存');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('heijin.story-presets.v1')!).packages);
  expect(saved[other]).toEqual(packages[other]);
  expect(saved[active].entries).toEqual({});
  expect(saved[active].sampling).toBeUndefined();
  expect(run.requests).toEqual([]);
});

test('呼噜呼噜 125 旧版 → 新版 → 旧版 · SSE 双档切换保留原草稿', async ({ page, run }) => {
  const text = '西港的客船已经进港。';
  run.replies.push(response(text), response('东港的渔船出海了。'));
  await seedHuluGame(page, { baseUrl: run.baseUrl, preset: null, action, stream: true, secondSave: true });
  await page.evaluate(pref => localStorage.setItem('heijin.story-presets.v1', JSON.stringify(pref)), {
    enabled: true, selected: old, packages: { [old]: slotOverride(old, oldSlot, 0.67), [preset]: slotOverride(preset, slot, 0.65) },
  });
  await loadGameReader(page, () => page.goto('/?saved#game/peinture-smoke'));
  await generate(page);
  await expect(reading(page)).toContainText(text);
  const original = await draft(page);
  run.evidence.original = original;
  expect(original).toMatchObject({ status: 'ready', revision: 1, writing: { id: old }, narrative: text });
  await switchTo(page, preset);
  await expect(reading(page)).toContainText(text);
  await page.goto('/?saved#game/peinture-smoke-b');
  await generate(page);
  await expect(reading(page)).toContainText('东港的渔船出海了。');
  const modern = await draft(page, 'peinture-smoke-b');
  run.evidence.secondSave = modern;
  expect(modern).toMatchObject({ turnId: 'turn-b', status: 'ready', revision: 1, writing: { id: preset, version },
    narrative: '东港的渔船出海了。' });
  await page.goto('/?saved#game/peinture-smoke');
  await expect(reading(page)).toContainText(text);
  await switchTo(page, old);
  await expect(reading(page)).toContainText(text);
  run.evidence.after = await draft(page);
  expect(run.evidence.after).toEqual(original);
  expect(run.requests).toEqual([
    { model: 'fixture', stream: true, temperature: 0.67, slot: 0, oldSlot: 1, tags: false },
    { model: 'fixture', stream: true, temperature: 0.65, slot: 1, oldSlot: 0, tags: false },
  ]);
});

async function prepareTurn(page: Page, run: Run, options: { secondSave?: boolean; autoRetry?: boolean; stream?: boolean } = {}) {
  await seedHuluGame(page, { baseUrl: run.baseUrl, preset, action, ...options });
  await loadGameReader(page, () => page.goto('/?saved#game/peinture-smoke'));
  await openGameTools(page);
  await closeWorkflowSheet(page);
}

function holdDiagnosis(run: Run, first = '') {
  let release!: () => void;
  const diagnosis = new Promise<string>(resolve => { release = () => resolve('{"terms":["码头"]}'); });
  run.replies.push(first, diagnosis, response('新船已经靠岸。'));
  return release;
}

for (const fail of [false, true]) test('呼噜呼噜 125 空回复触发自愈 · ' +
  (fail ? '保存故障不会计为成功' : '同一回合仅保存一次并学习一次'), async ({ page, run }) => {
  const release = holdDiagnosis(run);
  await prepareTurn(page, run);
  await generate(page);
  await expect.poll(() => run.requests.map(r => r.model)).toEqual(['fixture', scanner]);
  await expect.poll(() => draft(page)).toMatchObject({ status: 'failed', revision: 0, words: [] });
  const failed = await draft(page);
  run.evidence.beforeRetry = failed;
  await page.evaluate(async fail => {
    const { tavernEvents } = await import('/src/presets/tavern/events.ts' as string);
    const saves: unknown[] = [];
    Reflect.set(window, '__huluSaved', saves);
    tavernEvents.on('story_saved', (row: unknown) => saves.push(row));
    if (fail) {
      const { SaveRepository } = await import('/src/services/storage/saveRepository.ts' as string);
      const proto = SaveRepository.prototype;
      const original = proto.saveDraft;
      proto.saveDraft = async function () {
        proto.saveDraft = original;
        Reflect.set(window, '__huluWriteRejected', true);
        throw new Error('合成草稿写入故障');
      };
    }
  }, fail);
  release();
  if (fail) {
    await expect.poll(() => page.evaluate(() => Reflect.get(window, '__huluWriteRejected'))).toBe(true);
    expect(await draft(page)).toEqual(failed);
    await expect(reading(page)).toHaveCount(0);
  } else {
    await expect(reading(page)).toContainText('新船已经靠岸。');
    expect(await draft(page)).toMatchObject({ turnId: failed.turnId, status: 'ready', revision: 1,
      writing: { id: preset, version }, narrative: '新船已经靠岸。', words: [{ term: '码头', source: 'learned', hits: 1 }] });
  }
  run.evidence.afterRetry = await draft(page);
  run.evidence.savedEvents = await page.evaluate(() => Reflect.get(window, '__huluSaved'));
  expect(run.evidence.savedEvents).toEqual(fail ? [] : [{ saveId: failed.saveId, turnId: failed.turnId }]);
  expect(run.requests.map(r => r.model)).toEqual(['fixture', scanner, 'fixture']);
});

function healState(page: Page) {
  return page.evaluate(() => {
    const frame = document.querySelector<HTMLIFrameElement>('iframe[data-tavern-script]')!;
    const state = Reflect.get(frame.contentWindow!, '__huluhuluSelfHealApi').getState();
    return { inFlight: state.inFlightSubApi, pending: state.internalRetryPending, terms: state.trialTerms,
      infraError: state.turnState.infraError, attempt: state.attemptCount };
  });
}

test('呼噜呼噜 125 供应商 429 不诊断、不补发、不记成功', async ({ page, run }) => {
  run.replies.push(429);
  await prepareTurn(page, run);
  await generate(page);
  await expect.poll(() => draft(page)).toMatchObject({ status: 'failed', revision: 0, words: [] });
  run.evidence.failed = await draft(page);
  expect(await healState(page)).toEqual({ inFlight: false, pending: false, terms: [], infraError: true, attempt: 0 });
  expect(run.requests.map(r => r.model)).toEqual(['fixture']);
});

for (const change of ['取消重试', '切档', '另一标签页切版']) test('呼噜呼噜 125 ' + change +
  '后迟到的自愈诊断不补发、不写入', async ({ page, context, run }) => {
  const cancel = change === '取消重试';
  const release = holdDiagnosis(run, cancel ? '格式错误但非空' : '');
  await prepareTurn(page, run, { secondSave: true, autoRetry: cancel });
  await generate(page);
  await expect.poll(() => run.requests.map(r => r.model)).toEqual(['fixture', scanner]);
  await expect.poll(() => draft(page)).toMatchObject({ status: 'failed', revision: 0, words: [] });
  expect((await healState(page)).inFlight).toBe(true);
  const before = await draft(page);
  if (cancel) {
    await page.locator('.retry-status button').click();
    await expect(page.locator('.retry-status')).toHaveCount(0);
  } else if (change === '切档') {
    await page.goto('/?saved#game/peinture-smoke-b');
    await expect(page.getByRole('button', { name: '生成开局正文', exact: true })).toBeVisible();
  } else {
    const other = await context.newPage();
    await other.goto('/');
    await switchTo(other, old);
    await other.close();
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('heijin.story-presets.v1')!).selected)).toBe(old);
  }
  release();
  // Inspect completion and retry ownership before checking storage, without a timer-based grace period.
  await expect.poll(() => healState(page)).toMatchObject({ inFlight: false, pending: false, terms: [] });
  run.evidence.firstSave = await draft(page);
  run.evidence.secondSave = await draft(page, 'peinture-smoke-b');
  expect(run.evidence.firstSave).toEqual(before);
  expect(run.evidence.secondSave).toMatchObject({ turnId: 'turn-b', status: 'pending', revision: 0, words: [] });
  expect(run.requests.map(r => r.model)).toEqual(['fixture', scanner]);
});
