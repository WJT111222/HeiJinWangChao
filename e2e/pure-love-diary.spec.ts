import type { Locator, Page } from '@playwright/test';
import { createTurnDraft } from '../src/domain/drafts';
import { changeManualPartner } from '../src/domain/pureLove/apply';
import { emptyPureLove } from '../src/domain/pureLove/schema';
import { inspectedContext, payloadMessages } from '../src/services/ai/inspection';
import { game, npc } from '../src/tests/fixtures/game';
import { settingsCategory } from './helpers/aiSettings';
import { openSettings, openWorldArchive, waitForCommittedTurn } from './helpers/gameLayout';
import { replyToModelProbe } from './helpers/modelProbe';
import { clock, cmd, configure, mockSystemModel, nextTurn, stages, state } from './helpers/systemFlow';
import { expect, test } from './helpers/test';

const oldEntry = '私人旧手记_PRIVATE_ARCHIVE_8132';
const privateThought = '没有对任何人说起的打算_HERO_ONLY_9235';
const reason = '第一本自己修复的旧书终于装订好了。';
const innerThought = '我还想多练练线装书的穿线。';
const body = '  我又翻了一遍今天装订好的书。\n\n　　指尖还有纸的味道。PRIVATE_NEW_1268  \n';

async function setup(page: Page, mode: 'delayed' | 'retry' | 'manual' | 'references' | 'overflow') {
  await configure(page, 'day');
  const save = game();
  save.relationshipMode = 'pureLove';
  save.pureLove = emptyPureLove();
  save.worldClock = clock(0);
  save.revision = save.turnNumber = 1;
  save.protagonist.emotionText = privateThought;
  save.journal.push({ turnId: 'meeting', revision: 1, relatedActorRefs: [],
    story: { turnKind: 'opening', narrative: '林舟在旧书店见到了方宁。', summary: '书店相识', variableGuide: [] } });
  if (mode === 'references' || mode === 'overflow') {
    // Every other turn mentions the author only in the summary and action. The last match is long.
    for (let n = 2; n <= 25; n++) {
      const narrative = n % 2 ? `方宁修了第${n}本。\n\n${n === 25 ? '纸张的纹理细腻。'.repeat(300) : ''}方宁合上书。`
        : `林舟在街角看钟。UNRELATED_${n}`;
      save.journal.push({ turnId: `book-${n}`, revision: n, relatedActorRefs: [],
        scene: { worldClock: new Date(Date.parse(clock(0)) - (25 - n) * 60000).toISOString(), locationId: 'chongqing' },
        playerAction: `给方宁打个电话。ACTION_${n}`,
        story: { turnKind: 'regular', narrative, summary: `方宁的工作。SUMMARY_${n}`, variableGuide: [] } });
    }
    save.revision = save.turnNumber = save.journal.length;
    // Boot with an earlier settings document that predates diary references.
    await page.goto('/prompts/manifest.json');
    await page.evaluate(async () => {
      const path = '/src/ui/settings/model.ts';
      const { settingsKey } = await import(path);
      const settings = JSON.parse(localStorage.getItem(settingsKey)!);
      delete settings.diaryReferenceTurns;
      localStorage.setItem(settingsKey, JSON.stringify(settings));
    });
  }
  save.npc.partner = { ...npc('partner'), name: '方宁', gender: 'female', age: 30,
    appearedInStory: true, phoneContact: { status: 'known' } };
  save.contactNpcIds = ['partner'];
  const ref = { npcId: 'partner', identityKey: save.npc.partner.identityKey };
  changeManualPartner(save, ref);
  const target = { ...ref, segmentId: save.pureLove.activeSegmentId! };
  save.pureLove.diaries.push({ ...target, id: 'old', turnId: 'meeting', at: save.worldClock, body: oldEntry });
  const draft = createTurnDraft(save.saveId, save.revision, 'visit', 'regular', '');
  await page.evaluate(async ({ entry, independent }) => {
    if (independent) {
      const ai = '/src/services/ai/configuration.ts';
      const { readAiConfig, saveAiConfig } = await import(ai), config = readAiConfig(localStorage);
      config.routes.diary = { mode: 'independent', channelId: config.routes.story.channelId, modelId: 'diary' };
      saveAiConfig(localStorage, config);
    }
    const path = '/src/services/storage/saveRepository.ts';
    const { SaveRepository } = await import(path), repo = await SaveRepository.open();
    try { await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation); }
    finally { repo.close(); }
  }, { entry: { state: save, draft }, independent: mode !== 'manual' });
  await page.goto('/#game/' + save.saveId);
  await waitForCommittedTurn(page, save.turnNumber);

  await mockSystemModel(page, {
    narrative: turn => turn === 1 ? '方宁用一分钟把书页装订好，自己捧在手里看。' : '林舟又翻了一分钟书。',
    scene: turn => [cmd('worldClock', clock(turn))],
    world: turn => ({
      worldCommands: turn === 1 && mode !== 'manual' ? [{ type: 'ApplyPureLoveBackground', ...target,
        changes: { innerThought }, commandId: 'binding', expectedRevision: save.revision, evidence: '装订完成' }] : [],
      eventCommands: [], taskCommands: [], visibleHooks: [], unresolved: [],
      ...(turn === 1 ? { diaryRequest: { ...target, reason } } : {}),
    }),
  });
  const models: string[] = [], payloads: string[] = [], targets: unknown[] = [];
  const requests: { turnId: string; context: unknown }[] = [];
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  await page.context().route('https://system-flow.mock.invalid/**', async route => {
    if (await replyToModelProbe(route)) return;
    const payload = route.request().postDataJSON(), messages = payloadMessages(payload, 'openai');
    models.push(payload.model);
    payloads.push(JSON.stringify(payload));
    if (payload.model === 'world') targets.push(inspectedContext(messages)?.DIARY_TARGETS);
    if (payload.model !== 'diary' && !(payload.model === 'story' && !payload.stream)) return route.fallback();
    const committed = await state(page);
    requests.push({ turnId: committed.journal.at(-1)!.turnId,
      context: JSON.parse(messages.find(message => message.role === 'user')!.content) });
    if (mode === 'delayed') await hold;
    if (mode === 'retry' && requests.length === 1) return route.fulfill({ status: 401, body: 'mock' });
    if (mode === 'overflow' && requests.length === 1) return route.fulfill({ status: 400, json: {
      error: { type: 'invalid_request_error', code: 'context_length_exceeded', message: 'maximum context length exceeded' },
    } });
    await route.fulfill({ json: { choices: [{ message: { content: body }, finish_reason: 'stop' }] } });
  });
  return { models, payloads, requests, targets, release, target, save };
}

async function diaryDialog(page: Page) {
  await openWorldArchive(page);
  await page.getByRole('button', { name: '伴侣日记', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '伴侣日记', exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function writingSettings(page: Page, expected: number, value?: number) {
  await openSettings(page);
  await settingsCategory(page, '正文与风格');
  const dialog = page.getByRole('dialog', { name: '设置', exact: true });
  const count = dialog.getByRole('spinbutton', { name: '日记正文参考回合数', exact: true });
  await expect(count).toHaveValue(String(expected));
  if (value !== undefined) {
    await count.fill(String(value));
    await dialog.getByRole('button', { name: '保存本地设置', exact: true }).click();
    await expect(dialog).toContainText('本地偏好已保存');
  }
  await dialog.getByRole('button', { name: '关闭资料界面', exact: true }).click();
  await expect(dialog).toBeHidden();
}

function expectedReferences(save: ReturnType<typeof game>, numbers: number[]) {
  return numbers.map(turnNumber => {
    const entry = save.journal[turnNumber - 1];
    return { turnNumber, turnId: entry.turnId, narrative: entry.story.narrative, worldClock: entry.scene!.worldClock };
  });
}

test('日记只在提交后独立请求，迟到结果归入原回合，后续回合无触发且隔离全部原文', async ({ page }) => {
  const { models, payloads, requests, targets, release, target, save } = await setup(page, 'delayed');
  try {
    await nextTurn(page, 2, '看看方宁修复的书');
    await expect.poll(() => requests.length).toBe(1);
    const committed = await state(page);
    expect(requests[0]).toMatchObject({ turnId: committed.journal[1].turnId,
      context: { lastDiaryAt: clock(0), worldClock: clock(1), npc: { name: '方宁' }, innerThought: { text: innerThought }, reason } });
    expect(payloads[4]).not.toContain(privateThought);
    expect(models).toEqual([...stages, 'diary']);
    await nextTurn(page, 3, '翻一翻架上的另一本书');
    expect((await state(page)).pureLove!.diaries).toEqual(save.pureLove!.diaries);
  } finally { release(); }
  await expect.poll(async () => (await state(page)).pureLove!.diaries.length).toBe(2);
  const saved = await state(page);
  expect(saved.worldClock).toBe(clock(2));
  expect(saved.pureLove!.diaries[1]).toMatchObject({ ...target, at: clock(1), turnId: saved.journal[1].turnId, body });
  expect(saved.npc.partner).toEqual(save.npc.partner);
  await nextTurn(page, 4, '继续看书');
  expect(models).toEqual([...stages, 'diary', ...stages, ...stages]);
  expect(targets).toEqual([0, 0, 1].map(minute => [{ ...target, lastDiaryAt: clock(minute) }]));
  for (const payload of payloads) expect(payload).not.toMatch(/PRIVATE_ARCHIVE_8132|PRIVATE_NEW_1268/);
});

test('第二个标签页能观察正在生成的原任务及归档结果，不重复发送', async ({ page, context }) => {
  const { models, requests, release } = await setup(page, 'delayed');
  const other = await context.newPage();
  let dialog: Locator;
  try {
    await nextTurn(page, 2, '看看修好的书');
    await expect.poll(() => requests.length).toBe(1);
    await other.goto(page.url());
    await waitForCommittedTurn(other, 2);
    dialog = await diaryDialog(other);
    await expect(dialog).toContainText('生成中');
    await expect(dialog.getByRole('button', { name: '手动生成日记' })).toBeDisabled();
  } finally { release(); }
  await expect(dialog).toContainText('已归档');
  expect((await state(other)).pureLove!.diaries).toHaveLength(2);
  expect(models).toEqual([...stages, 'diary']);
});

test('日记鉴权失败不影响回合，刷新后仅手动重试同一任务', async ({ page }) => {
  const { models, requests, save } = await setup(page, 'retry');
  await nextTurn(page, 2, '看看修好的书');
  await expect(await diaryDialog(page)).toContainText('生成失败');
  expect((await state(page)).pureLove!.diaries).toEqual(save.pureLove!.diaries);
  await page.reload();
  await waitForCommittedTurn(page, 2);
  const dialog = await diaryDialog(page);
  await expect(dialog).toContainText('生成失败');
  expect(models).toEqual([...stages, 'diary']);
  await dialog.getByRole('button', { name: '重试日记' }).click();
  await expect(dialog).toContainText('已归档');
  const saved = await state(page);
  expect(saved.turnNumber).toBe(2);
  expect(saved.pureLove!.diaries).toHaveLength(2);
  expect(saved.pureLove!.diaries[1]).toMatchObject({ turnId: saved.journal[1].turnId, body });
  expect(models).toEqual([...stages, 'diary', 'diary']);
  expect(requests[1]).toEqual(requests[0]);
});

test('关闭自动日记仍可手动生成，默认跟随正文模型，同源不重复归档', async ({ page }) => {
  const { models, requests, targets, save } = await setup(page, 'manual');
  const toggle = (await diaryDialog(page)).getByRole('checkbox', { name: '自动写日记' });
  await expect(toggle).toBeChecked();
  await toggle.uncheck();
  await expect(toggle).toBeEnabled();
  await expect(toggle).not.toBeChecked();
  await expect.poll(async () => (await state(page)).pureLove!.autoDiary).toBe(false);
  await page.keyboard.press('Escape');
  await writingSettings(page, 10, 1);
  await page.reload();
  await waitForCommittedTurn(page, 1);
  await nextTurn(page, 2, '看一会儿书');
  const dialog = await diaryDialog(page);
  await expect(dialog.getByRole('checkbox', { name: '自动写日记' })).not.toBeChecked();
  expect(targets).toEqual([undefined]);
  expect(models).toEqual(stages);
  expect((await state(page)).pureLove!.diaries).toEqual(save.pureLove!.diaries);
  const generate = dialog.getByRole('button', { name: '手动生成日记' });
  await generate.click();
  await expect(dialog).toContainText('已归档');
  await expect(generate).toBeDisabled();
  expect(models).toEqual([...stages, 'story']);
  const saved = await state(page);
  expect(saved.pureLove!.diaries).toHaveLength(2);
  expect(saved.pureLove!.diaries[1]).toMatchObject({ turnId: saved.journal[1].turnId, body });
  expect(requests[0].context).toMatchObject({ diaryReferenceTurns: 1, narrativeTurns: expectedReferences(saved, [2]) });
});

test('写作设置从旧配置恢复默认，刷新后自动日记按姓名提取五回合完整正文并计入来源回合', async ({ page }) => {
  const { models, requests, payloads, save } = await setup(page, 'references');
  await writingSettings(page, 10, 5);
  await page.reload();
  await waitForCommittedTurn(page, save.turnNumber);
  await writingSettings(page, 5);
  await nextTurn(page, 26, '看方宁装订的书');
  await expect.poll(() => requests.length).toBe(1);
  const committed = await state(page);
  expect(requests[0].context).toMatchObject({
    diaryReferenceTurns: 5, narrativeTurns: expectedReferences(committed, [19, 21, 23, 25, 26]),
  });
  expect(payloads[4]).not.toMatch(/UNRELATED_|ACTION_|SUMMARY_|PRIVATE_ARCHIVE_/);
  expect(models).toEqual([...stages, 'diary']);
  await expect.poll(async () => (await state(page)).pureLove!.diaries.length).toBe(2);
});

test('日记上下文超限时保留原十篇正文，修改设置并刷新后仅手动重试原请求', async ({ page }) => {
  const { models, requests, payloads, save } = await setup(page, 'overflow');
  const dialog = await diaryDialog(page);
  await dialog.getByRole('button', { name: '手动生成日记' }).click();
  await expect(dialog).toContainText('生成失败');
  await expect(dialog).toContainText('上下文');
  await expect(dialog).toContainText('日记正文参考回合数');
  expect(requests[0].context).toMatchObject({
    diaryReferenceTurns: 10, narrativeTurns: expectedReferences(save, [7, 9, 11, 13, 15, 17, 19, 21, 23, 25]),
  });
  expect(payloads[0]).not.toMatch(/UNRELATED_|ACTION_|SUMMARY_|PRIVATE_ARCHIVE_/);
  expect((await state(page)).pureLove!.diaries).toEqual(save.pureLove!.diaries);
  await page.keyboard.press('Escape');
  await writingSettings(page, 10, 1);
  await page.reload();
  await waitForCommittedTurn(page, save.turnNumber);
  const retry = await diaryDialog(page);
  await expect(retry).toContainText('生成失败');
  expect(models).toEqual(['diary']);
  await retry.getByRole('button', { name: '重试日记' }).click();
  await expect(retry).toContainText('已归档');
  expect(models).toEqual(['diary', 'diary']);
  expect(requests[1]).toEqual(requests[0]);
  expect(payloads[1]).toEqual(payloads[0]);
  expect((await state(page)).pureLove!.diaries[1]).toMatchObject({ turnId: 'book-25', body });
});

test('日记参考数量保存为 20 后关闭游戏标签，重新打开同一存档仍保留且不触发请求', async ({ page, context }) => {
  const { models, save } = await setup(page, 'manual');
  await writingSettings(page, 10, 20);
  const url = page.url();
  await page.close();
  const reopened = await context.newPage();
  await reopened.goto(url);
  await waitForCommittedTurn(reopened, save.turnNumber);
  await writingSettings(reopened, 20);
  expect(models).toEqual([]);
});
