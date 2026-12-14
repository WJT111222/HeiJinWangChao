import type { Page } from '@playwright/test';
import type { AiClient } from '../src/services/ai/client';
import type { Creation } from '../src/ui/creation/model';
import { goToCreationStep } from './helpers/creation';
import { rawSnapshot } from './helpers/mobileHome';
import { configure } from './helpers/systemFlow';
import { expect, test } from './helpers/test';

const draftKey = 'heijin.creation.v2';
const readDraft = (page: Page) => page.evaluate(key => localStorage.getItem(key), draftKey);

async function resetDialog(page: Page) {
  await page.getByRole('button', { name: '清空重填', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '清空重填', exact: true });
  await expect(dialog).toContainText('清空所有已填写的创角内容，回到第 1 步？');
  return dialog;
}

test('首次启动复制旧键中的自定义天赋草稿，清空后旧标签再写也不会复活', { tag: '@ui-webkit' }, async ({ page, context }) => {
  const old = await context.newPage();
  await old.goto('/prompts/manifest.json');
  const raw = await old.evaluate(async () => {
    const [{ newCreation, creationStep }, { originalTalent }] = await Promise.all(
      ['/src/ui/creation/model.ts', '/src/tests/fixtures/talentStorageBrowser.ts'].map(path => import(path)),
    );
    const raw = JSON.stringify({ ...newCreation(), step: creationStep.profession, customTalent: originalTalent() }, null, 2);
    localStorage.setItem('heijin.creation.v1', raw);
    return raw;
  });
  await page.goto('/#create');
  const choice = page.getByRole('radio', { name: '自定义天赋 · 观微' });
  await expect(choice).toBeChecked();
  expect(JSON.parse((await readDraft(page))!)).toEqual(JSON.parse(raw));
  expect(await old.evaluate(() => localStorage.getItem('heijin.creation.v1'))).toBe(raw);
  await old.evaluate(() => localStorage.removeItem('heijin.creation.v1'));
  await page.reload();
  await expect(choice).toBeChecked();
  await (await resetDialog(page)).getByRole('button', { name: '确认清空', exact: true }).click();
  await expect(page.getByRole('heading', { name: '玩法', level: 2 })).toBeVisible();
  await old.evaluate(raw => localStorage.setItem('heijin.creation.v1', raw), raw);
  await page.reload();
  await expect(page.getByRole('heading', { name: '玩法', level: 2 })).toBeVisible();
  expect(await readDraft(page)).toBeNull();
  expect(await old.evaluate(() => localStorage.getItem('heijin.creation.v1'))).toBe(raw);
});

test('取消清空保留全部填写；确认后仅删除创角草稿，刷新仍从玩法开始', async ({ page }) => {
  const modelPosts: string[] = [];
  page.on('request', request => { if (request.method() === 'POST') modelPosts.push(request.url()); });
  await configure(page, 'day');
  const seed = await page.evaluate(async () => {
    const paths = ['/src/ui/creation/model.ts', '/src/ui/creation/openingPacks.ts', '/src/domain/systemFlow/templates.ts',
      '/src/services/storage/saveRepository.ts', '/src/tests/fixtures/game.ts', '/src/domain/drafts.ts', '/src/ui/settings/model.ts'];
    const [{ newCreation, CreationSchema, creationKey }, { OpeningPackStore, openingPackPrefix }, { createSystemConfig },
      { SaveRepository }, { game }, { createTurnDraft }, { settingsKey, defaultSettings }] = await Promise.all(paths.map(path => import(path)));
    const defaults = newCreation();
    const form = CreationSchema.parse({ ...defaults, step: 6, playMode: 'adventure',
      worldClock: '2010-06-05T08:20:00+08:00',
      pendingDifficulty: { selected: 'relaxed', basedOn: 'hardcore' },
      city: 'custom', customCity: { id: 'cn-320500', name: '苏州', region: '江苏' }, cityIntro: '古城街巷',
      cityWorldview: '运河与夜市', initialScale: { government: 3, business: 4, civil: 2, gang: 1, coreNpc: 6, worldEvent: 2 },
      cityConfirmed: true, worldviewConfirmed: true, systemConfig: createSystemConfig('custom'), systemIdea: '收集故事换取线索',
      person: { name: '林舟', age: '31', gender: '女性', appearance: '蓝外套', personality: '沉静' },
      background: '在运河边长大', openingFaction: { name: '李系', position: '家族子弟' }, appearanceTemplate: '旧外貌', personalityTemplate: '旧性格',
      profession: '教师', customProfession: '修复师', professionDescription: '修复旧籍', professionLongTermImpact: '保存记录',
      professionCategory: '专业与公共服务', skills: '手工装帧', skillsSource: 'manual', talentId: 'engineering_genius',
      customProfile: { name: '修复师', description: '整理残卷', skills: '装帧', longTermImpact: '传承技术' },
      hasCompanion: true, companion: { name: '陈宁', age: '30', identity: '记者', appearance: '短发', personality: '细心',
        skills: '采访', background: '旧同事', relationship: '朋友' }, openingPreference: '秋天开局',
    });
    delete form.openingTimePending;
    const pack = new OpeningPackStore(localStorage).save('保留的开局包', form);
    const settings = defaultSettings();
    settings.prompts.difficulty = 'hardcore';
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    localStorage.setItem(creationKey, JSON.stringify(form));
    const repository = await SaveRepository.open();
    try {
      const state = await repository.create(game('reset-existing-save'));
      await repository.saveDraft(createTurnDraft(state.saveId, state.revision, 'unfinished-turn', 'regular', '保留的行动'), null);
    } finally { repository.close(); }
    return { form, defaults, packKey: openingPackPrefix + pack.id };
  });
  const preservedLocal = () => page.evaluate(packKey => [
    localStorage.getItem(packKey), localStorage.getItem('heijin.settings.v1'), localStorage.getItem('heijin.ai.v1'),
  ], seed.packKey);
  const local = await preservedLocal(), saves = await rawSnapshot(page);
  expect(local.every(value => value !== null)).toBe(true);
  expect(saves).toHaveLength(1);

  await page.goto('/#create'); await page.reload();
  await expect(page.getByRole('heading', { name: '确认与开局', level: 2 })).toBeVisible();
  const before = await readDraft(page);
  let dialog = await resetDialog(page);
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  expect(await readDraft(page)).toBe(before);
  await expect(page.getByLabel('开局偏好（可选）')).toHaveValue(seed.form.openingPreference);

  dialog = await resetDialog(page);
  await dialog.getByRole('button', { name: '确认清空', exact: true }).click();
  await expect(page.getByRole('heading', { name: '玩法', level: 2 })).toBeVisible();
  expect(await readDraft(page)).toBeNull();
  // 导航后才会持久化。立即比对整份新表单，避免页面刷新掩盖仍残留的内存字段。
  await goToCreationStep(page, 3);
  const fresh: Creation = JSON.parse((await readDraft(page))!);
  expect(fresh.saveId).not.toBe(seed.form.saveId);
  await expect(page.getByLabel('势力名称', { exact: true })).toBeEmpty();
  await expect(page.getByLabel('在其中的身份', { exact: true })).toBeEmpty();
  expect(fresh).toEqual({ ...seed.defaults, saveId: fresh.saveId, step: 3 });
  await (await resetDialog(page)).getByRole('button', { name: '确认清空', exact: true }).click();
  await expect(page.getByRole('heading', { name: '玩法', level: 2 })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('radio', { name: /探索模式/ })).toBeChecked();
  await expect(page.getByRole('radio', { name: '不绑定系统', exact: true })).toBeChecked();
  await expect(page.getByRole('radiogroup', { name: '剧情难度' }).getByRole('radio', { name: '硬核', exact: true })).toBeChecked();
  expect(await readDraft(page)).toBeNull();
  expect(await preservedLocal()).toEqual(local);
  expect(await rawSnapshot(page)).toEqual(saves);
  expect(modelPosts).toEqual([]);
});

test('清空后旧草稿迟到的补全不会回填新草稿或提前结束新请求', async ({ page }) => {
  await configure(page, 'night');
  await page.getByRole('button', { name: /开始新游戏/ }).click();
  await goToCreationStep(page, 3);
  const appearance = page.getByLabel('外貌', { exact: true });
  const complete = page.getByRole('button', { name: 'AI补全外貌', exact: true });
  const calls: string[] = [];
  await page.route('https://system-flow.mock.invalid/**', async route => {
    const input = JSON.parse(route.request().postDataJSON().messages.at(-1).content);
    calls.push(input.appearance);
    await route.fulfill({ json: { choices: [{ message: { content: calls.length === 1 ? '旧稿的回包' : '新稿的回包' }, finish_reason: 'stop' }] } });
  });
  // 两次真实 HTTP Mock 已经返回。只暂停成功结果交还给表单的时刻，让旧结果确定地晚于清空和新请求。
  await page.evaluate(async () => {
    const path = '/src/services/ai/client.ts';
    const { AiClient } = await import(path) as typeof import('../src/services/ai/client');
    const releases: Array<() => void> = [];
    Reflect.set(window, 'creationCompletionReleases', releases);
    const generate = AiClient.prototype.generate;
    AiClient.prototype.generate = async function (...args: Parameters<AiClient['generate']>) {
      const response = await generate.apply(this, args);
      await new Promise<void>(resolve => releases.push(resolve));
      return response;
    };
  });
  const buffered = () => page.evaluate(() => Reflect.get(window, 'creationCompletionReleases').length as number);
  const deliver = (index: number) => page.evaluate(async index => {
    Reflect.get(window, 'creationCompletionReleases')[index]();
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
  }, index);

  // 模型输入相同时也要按草稿实例区分两次请求。
  const brief = '同一份外貌要求';
  await appearance.fill(brief);
  const oldId = JSON.parse((await readDraft(page))!).saveId;
  await complete.click();
  await expect.poll(buffered).toBe(1);
  const dialog = await resetDialog(page);
  await dialog.getByRole('button', { name: '确认清空', exact: true }).click();
  await expect(page.getByRole('heading', { name: '玩法', level: 2 })).toBeVisible();
  expect(await readDraft(page)).toBeNull();
  await goToCreationStep(page, 3);
  await appearance.fill(brief); await complete.click();
  await expect.poll(buffered).toBe(2);
  const fresh = await readDraft(page);
  expect(JSON.parse(fresh!).saveId).not.toBe(oldId);
  await deliver(0);
  await expect(complete).toBeDisabled();
  await expect(complete).toHaveText('生成中…');
  await expect(appearance).toHaveValue(brief);
  expect(await readDraft(page)).toBe(fresh);
  await deliver(1);
  await expect(complete).toBeEnabled();
  await expect(appearance).toHaveValue('新稿的回包');
  expect(JSON.parse((await readDraft(page))!).person.appearance).toBe('新稿的回包');
  expect(calls).toEqual([brief, brief]);
});
