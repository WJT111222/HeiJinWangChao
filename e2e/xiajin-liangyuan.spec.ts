import type { Locator, Page, TestInfo } from '@playwright/test';
import old from '../src/presets/corridor/manifest.json' with { type: 'json' };
import manifest from '../src/presets/xiajinLiangyuan/manifest.json' with { type: 'json' };
import { defaultSettings, settingsKey } from '../src/ui/settings/model';
import { later } from '../src/tests/fixtures/localClockObject';
import { ask, chat, open } from './helpers/assistantActions';
import { waitForCommittedTurn } from './helpers/gameLayout';
import { loadGameReader } from './helpers/gameReader';
import { chooseStoryPreset, storyPresetVersion } from './helpers/storyPreset';
import { expect } from './helpers/test';
import {
  action, answer, lengthId, marker, narrative, opening, options, preset, seed, snapshot, summary, test, type Run,
} from './helpers/xiajinTurn';

const panelName = '夏瑾/梁元设置';
const button = (scope: Locator | Page, name: string) => scope.getByRole('button', { name, exact: true });
const screenshot = (page: Page, info: TestInfo, name: string) =>
  page.screenshot({ path: info.outputPath(name + '.png') });

async function literary(page: Page) {
  await button(page, '设置').first().click();
  const dialog = page.getByRole('dialog', { name: '设置', exact: true });
  const back = button(dialog, '返回设置');
  if (await back.isVisible()) await back.click();
  await button(dialog, '文学预设').click();
  return dialog;
}

async function saveSelection(page: Page, dialog: Locator) {
  await Promise.all([page.waitForNavigation(), button(dialog, '保存预设并刷新').click()]);
}

function preferences(page: Page) {
  return page.evaluate(() => ({
    native: JSON.parse(localStorage.getItem('heijin.settings.v1')!),
    literary: JSON.parse(localStorage.getItem('heijin.story-presets.v1')!),
  }));
}

async function entryEditor(panel: Locator) {
  const row = panel.locator('[data-entry="' + lengthId + '"]');
  await expect(row.getByRole('checkbox')).toBeChecked();
  await row.locator('.literary-name').click();
  return row.getByLabel('词条内容');
}

async function settingsPage(page: Page, appearance: 'day' | 'night', active = true, edited = false) {
  const prefs = defaultSettings();
  prefs.display.appearance = appearance;
  const selection = { enabled: active, selected: active ? preset : null, packages: {
    [old.id]: { version: old.version, entries: {}, scripts: {}, sampling: { temperature: 0.81 } },
    ...(edited && { [preset]: { version: manifest.version, entries: { [lengthId]: { content: marker } },
      scripts: {}, sampling: { temperature: 0.72 } } }),
  } };
  // Seed an empty browser only. All subsequent changes come from the real settings UI.
  await page.addInitScript(({ settingsKey, prefs, selection }) => {
    if (localStorage.getItem(settingsKey) === null) localStorage.setItem(settingsKey, JSON.stringify(prefs));
    if (localStorage.getItem('heijin.story-presets.v1') === null)
      localStorage.setItem('heijin.story-presets.v1', JSON.stringify(selection));
  }, { settingsKey, prefs, selection });
  await page.goto('/');
  const settings = await literary(page);
  // useAppearance belongs to the mounted app. Check it on the surface being photographed.
  await expect(page.locator('html')).toHaveAttribute('data-appearance', appearance);
  return settings;
}

const panelFor = (page: Page) => page.getByRole('dialog', { name: panelName, exact: true });
const modeFor = (panel: Locator) => panel.getByRole('combobox', { name: '预填充模式' });
const temperatureFor = (panel: Locator) => panel.getByRole('spinbutton', { name: '温度' });
async function saveEditor(panel: Locator) {
  await button(panel, '保存调整').click();
  await expect(panel.getByRole('status')).toContainText('已保存');
}

async function editDraft(panel: Locator, info?: TestInfo) {
  const mode = modeFor(panel);
  await mode.selectOption({ label: '预填充' });
  await button(panel, '词条与排序').click();
  const content = await entryEditor(panel);
  await content.fill(marker);
  if (info) await screenshot(panel.page(), info, '03-entry');
  await button(panel, '参数设置').click();
  const temperature = temperatureFor(panel);
  await temperature.fill('0.72');
  if (info) await screenshot(panel.page(), info, '04-parameters');
}

for (const appearance of ['day', 'night'] as const) {
  test('夏瑾/梁元 · 原生切换、选中版本与默认设置 · ' + appearance, async ({ page, run }, info) => {
    const settings = await settingsPage(page, appearance, false);
    const initial = await preferences(page);
    await expect(settings.getByRole('radio', { name: '王朝原生正文' })).toBeChecked();
    await chooseStoryPreset(settings, preset);
    const card = settings.getByRole('radio', { name: '夏瑾/梁元', exact: true });
    await expect(card).toBeChecked();
    await expect(card).toContainText('Mj.');
    await expect(card).toContainText('v4.1 Beta');
    await expect(storyPresetVersion(settings)).toHaveValue(preset);
    await card.evaluate(element => element.closest('article')!.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await expect(button(settings, panelName)).toBeInViewport({ ratio: 1 });
    await screenshot(page, info, '01-selection');
    await saveSelection(page, settings);
    const current = await literary(page);
    await expect(page.locator('html')).toHaveAttribute('data-appearance', appearance);
    await expect(storyPresetVersion(current)).toHaveValue(preset);
    await button(current, panelName).click();
    const panel = panelFor(page);
    await expect(modeFor(panel).locator('option:checked')).toHaveText('非预填充');
    await expect(panel).toContainText(/DeepSeek.*GLM/);
    await screenshot(page, info, '02-settings');
    const selected = await preferences(page);
    expect(selected.literary.selected).toBe(preset);
    expect(selected.literary.packages).toEqual(initial.literary.packages);
    expect(selected.native).toEqual(initial.native);
    expect(run.calls).toHaveLength(0);
    run.checkpoints.push({ appearance, selected: selected.literary.selected });
  });

  test('夏瑾/梁元 · 编辑词条与参数后放弃，保留上次保存值 · ' + appearance, async ({ page, run }, info) => {
    const current = await settingsPage(page, appearance);
    await button(current, panelName).click();
    const panel = panelFor(page);
    const initial = await preferences(page);
    await editDraft(panel, info);
    page.once('dialog', dialog => dialog.accept());
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    expect(await preferences(page)).toEqual(initial);
    expect(run.calls).toHaveLength(0);
  });

  test('夏瑾/梁元 · 编辑词条、预填充和参数，保存后刷新 · ' + appearance, async ({ page, run }) => {
    const current = await settingsPage(page, appearance);
    await button(current, panelName).click();
    const panel = panelFor(page);
    await editDraft(panel);
    const mode = modeFor(panel);
    const temperature = temperatureFor(panel);
    expect((await preferences(page)).literary.packages[preset]).toBeUndefined();
    await saveEditor(panel);
    await page.reload();
    const refreshed = await literary(page);
    await expect(page.locator('html')).toHaveAttribute('data-appearance', appearance);
    await expect(storyPresetVersion(refreshed)).toHaveValue(preset);
    await button(refreshed, '编辑词条').click();
    await expect(await entryEditor(panel)).toHaveValue(marker);
    await button(panel, '参数设置').click();
    await expect(temperature).toHaveValue('0.72');
    await button(panel, '写作设置').click();
    await expect(mode.locator('option:checked')).toHaveText('预填充');
    const edited = await preferences(page);
    expect(edited.literary.packages[preset]).toMatchObject({
      entries: { [lengthId]: { content: marker } }, sampling: { temperature: 0.72 },
    });
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    expect(run.calls).toHaveLength(0);
    run.checkpoints.push({ appearance, stored: edited.literary.packages[preset] });
  });
}

test('夏瑾/梁元 · 跨页切回创世回廊，两个预设与原生偏好各自保留', async ({ page, run }) => {
  const settings = await settingsPage(page, 'night', true, true);
  const initial = await preferences(page);
  await expect(storyPresetVersion(settings)).toHaveValue(preset);
  const other = await page.context().newPage();
  await other.goto('/');
  const second = await literary(other);
  await expect(storyPresetVersion(second)).toHaveValue(preset);
  await chooseStoryPreset(second, old.id);
  await saveSelection(other, second);
  await expect(storyPresetVersion(settings)).toHaveValue(old.id);
  await other.close();
  const after = await preferences(page);
  expect(after.native).toEqual(initial.native);
  expect(after.literary.packages[old.id]).toEqual(initial.literary.packages[old.id]);
  expect(after.literary.packages[preset]).toEqual(initial.literary.packages[preset]);
  expect(run.calls).toHaveLength(0);
  run.checkpoints.push({ selected: initial.literary.selected, restored: after.literary.selected,
    stored: after.literary.packages[preset], oldSampling: after.literary.packages[old.id].sampling });
});

test('夏瑾/梁元 · 跨页同步已保存参数，保留另一页未保存的草稿', async ({ page, run }) => {
  const current = await settingsPage(page, 'day');
  await button(current, panelName).click();
  const panel = panelFor(page);
  await button(panel, '参数设置').click();
  const other = await page.context().newPage();
  await other.goto('/');
  await button(await literary(other), panelName).click();
  const second = panelFor(other);
  await button(second, '参数设置').click();
  await temperatureFor(second).fill('0.7');
  await saveEditor(second);
  await expect(panel.getByRole('status')).toContainText('已同步另一页面的设置');
  await expect(temperatureFor(panel)).toHaveValue('0.7');
  await temperatureFor(panel).fill('0.9');
  await temperatureFor(second).fill('0.6');
  await saveEditor(second);
  await expect(panel.getByRole('status')).toContainText('已保留本页草稿');
  await expect(temperatureFor(panel)).toHaveValue('0.9');
  await button(panel, '保存调整').click();
  await expect(panel.getByRole('status')).toContainText('配置已在另一处更新');
  expect((await preferences(page)).literary.packages[preset].sampling.temperature).toBe(0.6);
  expect(run.calls).toHaveLength(0);
});

const models = (run: Run) => run.calls.map(row => row.body.model);
const send = async (page: Page) => {
  await page.locator('#player-input').fill(action);
  await button(page, '发送').click();
};
const hidden = /<\/?(?:content|状态栏|suggestions|短期记忆|变量规划)>|信笺标志/;

async function play(page: Page, run: Run, protocol: 'deepseek' | 'openai') {
  await seed(page, run, protocol);
  await loadGameReader(page, () => page.goto('/#game/save-a'));
  const before = await snapshot(page, run, 'before');
  expect(run.calls).toHaveLength(0);
  await send(page);
  return before;
}

async function preview(page: Page, run: Run, info: TestInfo) {
  const article = page.getByRole('article', { name: '流式正文预览' });
  await expect(article).toContainText(opening);
  await expect(article).not.toContainText(hidden);
  await expect(article).not.toContainText('落款');
  expect(models(run)).toEqual(['deepseek-chat']);
  await screenshot(page, info, '05-streaming');
}

async function reading(page: Page) {
  await waitForCommittedTurn(page, 2);
  const reader = page.getByTestId('story-reader');
  await expect(reader.getByText(narrative, { exact: true })).toHaveCount(1);
  await expect(reader).not.toContainText(hidden);
  const suggestions = page.locator('.action-options button');
  await expect(suggestions).toHaveCount(3);
  await expect(suggestions).toContainText(options);
}

async function committed(page: Page, run: Run, info: TestInfo, before: Awaited<ReturnType<typeof snapshot>>,
  expected: string[]) {
  await reading(page);
  await screenshot(page, info, '06-committed');
  const after = await snapshot(page, run, 'committed');
  expect(after.state).toMatchObject({ revision: before.state.revision + 1, turnNumber: 2,
    worldClock: later, protagonist: { emotionText: '放松' } });
  expect(after.state.journal).toMatchObject([...before.state.journal, {
    turnId: before.draft.turnId, playerAction: action, story: { narrative, summary },
  }]);
  expect(after.state.journal.at(-1).story.actionOptions).toHaveLength(options.length);
  expect(JSON.stringify(after.state.journal)).not.toContain('信笺标志');
  expect(after.receipts).toHaveLength(before.receipts.length + 1);
  expect(after.receipts).toContainEqual(expect.objectContaining({ value: expect.objectContaining({
    turnId: before.draft.turnId, revision: after.state.revision, nextTurnId: after.draft.turnId,
  }) }));
  expect(models(run)).toEqual(expected);
  for (const { authScheme, body } of run.calls) {
    expect(authScheme).toBe('Bearer');
    const text = body.messages.map(message => message.content).join('\n');
    if (body.model === expected[0]) {
      expect(Boolean(body.stream)).toBe(body.model === 'deepseek-chat');
      expect(text).toContain(marker);
      expect(text.split(action)).toHaveLength(2);
      expect(text).toContain('<reader-request>\n\n' + action + '\n\n</reader-request>');
    } else {
      expect(text).not.toContain(marker);
      expect(text).not.toContain('信笺标志');
      expect(text).not.toContain('<reader-request>');
    }
  }
  await loadGameReader(page, () => page.reload());
  await reading(page);
  await screenshot(page, info, '07-restored');
  expect(await snapshot(page, run, 'refreshed')).toEqual(after);
  expect(models(run)).toEqual(expected);
}

const deepseek = ['deepseek-chat', 'entities', 'variables', 'world'];
const glm = ['glm-4-plus', 'entities', 'variables', 'world'];

test('夏瑾/梁元 · DeepSeek 流式正文与建议、四阶段一次结算、刷新不重发', { tag: '@core' },
  async ({ page, run }, info) => {
    const before = await play(page, run, 'deepseek');
    await preview(page, run, info);
    run.release!();
    await committed(page, run, info, before, deepseek);
  });

test('夏瑾/梁元 · GLM 兼容渠道普通正文完成四阶段', async ({ page, run }, info) => {
  const before = await play(page, run, 'openai');
  await committed(page, run, info, before, glm);
});

test('夏瑾/梁元 · 用户停止流式正文后主动重发，只结算新结果', async ({ page, run }, info) => {
  const before = await play(page, run, 'deepseek');
  await preview(page, run, info);
  await button(page, '取消生成').click();
  await expect(page.getByRole('article', { name: '流式正文预览' })).toHaveCount(0);
  await expect(button(page, '发送')).toBeEnabled();
  const stopped = await snapshot(page, run, 'stopped');
  expect(stopped.state).toEqual(before.state);
  expect(stopped.receipts).toEqual(before.receipts);
  expect(stopped.draft.story).toBeUndefined();
  expect(models(run)).toEqual(['deepseek-chat']);
  await send(page);
  await committed(page, run, info, before, ['deepseek-chat', ...deepseek]);
});

test('夏瑾/梁元 · GLM 人物阶段失败刷新后复用正文，原存档只提交一次', async ({ page, run }, info) => {
  run.failEntities = true;
  const before = await play(page, run, 'openai');
  const resume = button(page, '继续生成人物与实体');
  await expect(page.locator('.composer-workflow-action')).toHaveAttribute('data-kind', 'continue');
  const failed = await snapshot(page, run, 'failed');
  expect(failed.state).toEqual(before.state);
  expect(failed.receipts).toEqual(before.receipts);
  expect(failed.draft).toMatchObject({ stageStatus: { story: 'ready', entities: 'failed' },
    story: { narrative, summary }, storyWriting: { id: preset, source: 'preset' },
    failures: [{ stage: 'entities', errorCode: 'authorization' }] });
  expect(run.calls.map(row => row.status)).toEqual([200, 401]);
  await screenshot(page, info, 'entities-failure');
  const status = page.locator('.story-entry.latest details').filter({ hasText: '状态栏' });
  await expect(status).toContainText('信笺标志');
  await loadGameReader(page, () => page.reload());
  await expect(resume).toBeEnabled();
  expect(await snapshot(page, run, 'failure-restored')).toEqual(failed);
  await expect(status).toHaveCount(0);
  expect(models(run)).toEqual(['glm-4-plus', 'entities']);
  await resume.click();
  await committed(page, run, info, before, ['glm-4-plus', 'entities', ...glm.slice(1)]);
});

test('夏瑾/梁元 · 小剧场跟随主线，独立保存一篇正文', async ({ page, run }, info) => {
  await seed(page, run, 'openai');
  await loadGameReader(page, () => page.goto('/#game/save-a'));
  const before = await snapshot(page, run, 'before');
  const mobile = page.locator('[data-mobile-tab="world"]');
  if (await mobile.isVisible()) await mobile.click();
  await button(page, '小剧场').click();
  const panel = page.getByRole('dialog', { name: '王朝小剧场', exact: true });
  const theme = '旧书店里的一封信';
  await button(panel, '新建小剧场').click();
  await panel.getByLabel('主题', { exact: true }).fill(theme);
  await panel.getByLabel('文学预设', { exact: true }).selectOption('follow');
  await button(panel, '新建并生成').click();
  await expect(panel.getByText('正文已保存。')).toBeVisible();
  const article = panel.getByRole('article', { name: '小剧场正文' });
  await expect(article).toContainText(narrative);
  await expect(article).not.toContainText(hidden);
  await screenshot(page, info, 'theater');
  expect(models(run)).toEqual(['glm-4-plus']);
  const text = run.calls[0].body.messages.map(message => message.content).join('\n');
  expect(text).toContain(marker);
  expect(text).toContain('<THEATER_TASK>');
  expect(text).toContain(theme);
  const works = await page.evaluate(async () => {
    const { SaveRepository } = await import('/src/services/storage/saveRepository.ts' as string);
    const repo = await SaveRepository.open();
    try { return (await repo.exportBackup(['save-a']))[0].theaters; }
    finally { repo.close(); }
  });
  expect(works).toMatchObject([{ status: 'complete', body: narrative, config: { preset: { id: preset } } }]);
  expect(await snapshot(page, run, 'theater-saved')).toEqual(before);
});

test('夏瑾/梁元 · 浮生对话沿用助手通道，不带正文模板或回合写入', async ({ page, run, isMobile }, info) => {
  await seed(page, run, 'openai');
  await loadGameReader(page, () => page.goto('/#game/save-a'));
  const before = await snapshot(page, run, 'before');
  await open(page, isMobile);
  const question = '如何查看两本书出版的先后顺序？';
  await ask(page, question);
  await expect(chat(page).locator('.assistant-answer')).toHaveText(answer);
  await screenshot(page, info, 'fusheng');
  expect(models(run)).toEqual(['assistant']);
  const text = run.calls[0].body.messages.map(message => message.content).join('\n');
  expect(text).toContain(question);
  expect(text).toContain('浮生');
  expect(text).not.toContain(marker);
  expect(text).not.toContain('<reader-request>');
  expect(text).not.toContain('Mj_模块');
  expect(await snapshot(page, run, 'assistant-reply')).toEqual(before);
});

for (const recovery of ['continue', 'regenerate'] as const) {
  const label = recovery === 'continue' ? '继续写这段' : '重新生成正文';
  test('夏瑾/梁元 · 正文截断、刷新、' + label, async ({ page, run }, info) => {
    run.truncate = recovery;
    const before = await play(page, run, 'openai');
    const partial = page.getByRole('article', { name: '未完成的正文' });
    await expect(partial).toContainText(opening);
    const interrupted = await snapshot(page, run, 'truncated');
    expect(interrupted.state).toEqual(before.state);
    expect(interrupted.receipts).toEqual(before.receipts);
    expect(interrupted.draft.storyPartial).toMatchObject({ text: '<正文>' + opening,
      writing: { id: preset, source: 'preset' }, continuations: 0 });
    await loadGameReader(page, () => page.reload());
    await expect(partial).toContainText(opening);
    expect(await snapshot(page, run, 'partial-restored')).toEqual(interrupted);
    expect(models(run)).toEqual(['glm-4-plus']);
    await button(partial, label).click();
    if (recovery === 'regenerate') {
      const next = button(page, '继续生成人物与实体');
      await expect(next).toBeEnabled();
      expect(models(run)).toEqual(['glm-4-plus', 'glm-4-plus']);
      const candidate = await snapshot(page, run, 'regenerated');
      expect(candidate.state).toEqual(before.state);
      expect(candidate.draft.story.narrative).toEqual(narrative);
      const status = page.locator('.story-entry.latest details').filter({ hasText: '状态栏' });
      await status.locator('summary').click();
      await expect(status.locator('p')).toHaveText('信笺标志');
      await screenshot(page, info, 'candidate-status');
      await next.click();
    }
    await committed(page, run, info, before, ['glm-4-plus', ...glm]);
    const last = run.calls[1].body.messages;
    if (recovery === 'continue') {
      expect(last.at(-2)).toMatchObject({ role: 'assistant', content: '<正文>' + opening });
      expect(last.at(-1)?.content).toContain('【续写】');
    } else expect(last.map(item => item.content).join('\n')).not.toContain(opening);
  });
}
