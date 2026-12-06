import type { Page } from '@playwright/test';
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
