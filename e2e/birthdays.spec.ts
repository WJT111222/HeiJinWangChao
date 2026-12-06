import type { Page } from '@playwright/test';
import { showCreationReview } from './helpers/creation';
import { openProfile } from './helpers/gameLayout';
import { expect, test } from './helpers/test';

async function seedBirthdays(page: Page) {
  await page.goto('/');
  await page.evaluate(async () => {
    const modules = [
      '/src/services/storage/saveRepository.ts',
      '/src/tests/fixtures/phone.ts',
      '/src/ui/settings/model.ts',
      '/src/domain/drafts.ts',
    ];
    const [{ SaveRepository }, { phoneGame }, { settingsKey, defaultSettings }, { createTurnDraft }] =
      await Promise.all(modules.map(path => import(path)));
    const settings = defaultSettings();
    settings.phone = { ...settings.phone, loanReminderDays: 0 };
    for (const summary of Object.values(settings.memory.summaries) as { automatic: boolean }[]) summary.automatic = false;
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    const state = phoneGame();
    state.saveId = 'save-a';
    state.protagonist.age = 29;
    state.protagonist.birthDate = { year: 1996, month: 10, day: 19 };
    state.npc.colleague.age = 25;
    state.npc.colleague.birthDate = { year: 2000, month: 10, day: 19 };
    const draft = createTurnDraft(state.saveId, state.revision, 'birthday-turn', 'regular', '');
    const repository = await SaveRepository.open();
    try {
      const comparison = await repository.compareBackup({ state, draft });
      await repository.importBackup({ state, draft }, comparison.confirmation);
    } finally {
      repository.close();
    }
  });
  await page.goto('/#game/save-a');
  await page.reload();
  await expect(page.locator('.game-layout')).toBeVisible();
}

async function advanceToBirthday(page: Page) {
  await page.evaluate(async () => {
    const modules = ['/src/services/storage/saveRepository.ts', '/src/tests/fixtures/turn.ts'];
    const [{ SaveRepository }, { completeDraft, elapsedVariables, submission }] = await Promise.all(modules.map(path => import(path)));
    const repo = await SaveRepository.open();
    try {
      const current = await repo.loadGame('save-a');
      await repo.bindTurnAction(current.draft, '休息到明天', true, true, true, current.instance);
      const variables = await elapsedVariables(repo, '游戏时间经过三个小时，跨到新的一天。', 10_800);
      const draft = await completeDraft(repo, { variables });
      await repo.commitTurn(submission(draft, ''), current.instance);
    } finally {
      repo.close();
    }
  });
  await page.reload();
  await expect(page.locator('.game-layout')).toBeVisible();
}

test('跨到生日当天，人物档案年龄增加，手机通知从前一天切到当天', { tag: '@core' }, async ({ page }) => {
  const posts: string[] = [];
  page.on('request', request => { if (request.method() === 'POST') posts.push(request.url()); });
  await seedBirthdays(page);
  const phone = page.getByRole('dialog', { name: '林舟的手机 · 游戏内' });
  const phoneEntry = page.locator('[data-phone-entry]:visible');
  const closeArchive = () => page.getByRole('button', { name: '关闭资料界面', exact: true }).click();
  const profileAge = async (years: number) => {
    await openProfile(page);
    const profile = page.getByRole('dialog', { name: '人物档案', exact: true });
    await expect(profile.getByText('1996年10月19日', { exact: true })).toBeVisible();
    await expect(profile.locator('dt').filter({ hasText: /^年龄$/ }).locator('..').locator('dd')).toHaveText(String(years));
    await closeArchive();
  };

  await profileAge(29);
  await phoneEntry.click();
  await expect(phone.getByRole('button', { name: /许舟 · 明天生日/ })).toBeVisible();
  await phone.getByRole('button', { name: /许舟 · 明天生日/ }).click();
  const npc = page.getByRole('dialog', { name: 'NPC', exact: true });
  await expect(npc.getByText('2000年10月19日', { exact: true })).toBeVisible();
  await closeArchive();
  await phoneEntry.click();
  await expect(phone.getByRole('button', { name: '点按进入' })).toHaveCount(0);
  await phone.getByRole('button', { name: /^通知/ }).click();
  await expect(phone.getByRole('button', { name: /许舟 · 明天生日/ })).toBeVisible();

  await advanceToBirthday(page);
  await profileAge(30);
  await phoneEntry.click();
  await expect(phone.getByRole('button', { name: /许舟 · 今天生日/ })).toBeVisible();
  await expect(phone.getByRole('button', { name: /许舟 · 明天生日/ })).toHaveCount(0);
  expect(posts).toEqual([]);
});

test('确认页手改生日后仍可返回修改年龄，保留生日月日并重算年份', { tag: '@core' }, async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const path = '/src/ui/creation/model.ts';
    const { newCreation, creationKey, creationStep } = await import(path);
    const form = newCreation();
    form.step = creationStep.confirm;
    form.worldClock = '2026-10-18T12:00:00+08:00';
    delete form.openingTimePending;
    form.person = { name: '林舟', age: '30', gender: '男性', appearance: '', personality: '' };
    form.customProfession = '教师';
    localStorage.setItem(creationKey, JSON.stringify(form));
  });
  await page.goto('/#create');
  await page.reload();
  await expect(page.getByRole('heading', { name: '确认与开局', level: 2 })).toBeVisible();
  await showCreationReview(page);
  const year = page.getByRole('spinbutton', { name: '出生年份' });
  const month = page.getByRole('combobox', { name: '出生月份' });
  const day = page.getByRole('combobox', { name: '出生日期' });
  const reviewAge = page.locator('.creation-review dt').filter({ hasText: /^年龄$/ }).locator('..').locator('dd');
  await month.selectOption('10');
  await day.selectOption('19');
  await year.click();
  await year.fill('1996');
  await expect(reviewAge).toHaveText('29');
  await page.getByRole('button', { name: '修改主角', exact: true }).click();
  const age = page.getByRole('spinbutton', { name: '年龄', exact: true });
  await age.click();
  await age.fill('34');
  await page.getByRole('button', { name: '返回确认', exact: true }).click();
  await showCreationReview(page);
  await expect(reviewAge).toHaveText('34');
  await expect(year).toHaveValue('1991');
  await expect(month).toHaveValue('10');
  await expect(day).toHaveValue('19');
  await expect.poll(() => page.evaluate(async () => {
    const paths = ['/src/ui/creation/model.ts', '/src/ui/settings/model.ts'];
    const [{ buildCreationState, creationKey }, { defaultSettings }] = await Promise.all(paths.map(path => import(path)));
    const { protagonist } = buildCreationState(JSON.parse(localStorage.getItem(creationKey)!), defaultSettings());
    return { age: protagonist.age, birthDate: protagonist.birthDate };
  })).toEqual({ age: 34, birthDate: { year: 1991, month: 10, day: 19 } });
});
