import { createTurnDraft } from '../src/domain/drafts';
import { taiwanDollar } from '../src/domain/economy/money';
import { partnerAlbum } from '../src/tests/fixtures/partnerAlbum';
import { goToCreationStep } from './helpers/creation';
import { openProfile, waitForCommittedTurn } from './helpers/gameLayout';
import { clock, cmd, configure, mockSystemModel, nextTurn, stages, state } from './helpers/systemFlow';
import { expect, test } from './helpers/test';

test('台湾地区筛选显示 22 个县市，简繁搜索区分嘉义县市', async ({ page, isMobile }) => {
  await configure(page, 'day', true);
  await page.getByRole('button', { name: /开始新游戏/ }).click();
  await goToCreationStep(page, 2);
  await page.getByRole('radio', { name: '自定义城市', exact: true }).check();
  const detail = page.getByRole('region', { name: '自定义城市' });
  if (isMobile) await detail.getByRole('combobox', { name: '地区' }).selectOption('台湾');
  else await detail.getByRole('list', { name: '地区' }).getByRole('button', { name: '台湾', exact: true }).click();
  const results = detail.getByRole('list', { name: '城市' });
  await expect(results.getByRole('button')).toHaveCount(22);
  await expect(results.getByRole('button', { name: /^連江縣/ })).toBeVisible();
  await expect(results.getByRole('button', { name: /^澎湖縣/ })).toBeVisible();
  const search = detail.getByRole('searchbox', { name: '搜索城市' });
  await search.fill('臺灣');
  await expect(results.getByRole('button')).toHaveCount(22);
  await search.fill('嘉义');
  await expect(results.getByRole('button')).toHaveCount(2);
  await search.fill('嘉义市');
  await expect(results.getByRole('button')).toHaveCount(1);
  await results.getByRole('button', { name: /^嘉義市/ }).click();
  await expect(detail.locator('.creation-city-chosen')).toContainText('台湾 · 市 · 区划 910020');
  await expect(detail).toContainText('新台币（TWD）');
  await expect(page.getByLabel('城市介绍（可选）')).toHaveValue('');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
});

test('TWD 正式回合独立结算、刷新、备份导入与撤回', async ({ page }) => {
  const opening = partnerAlbum({ empty: true });
  opening.openingCityId = 'cn-963000';
  opening.openingCityProfile = { name: '臺北市', region: '台湾 · 直辖市' };
  opening.economy.currencies.TWD = taiwanDollar;
  opening.economy.balances = { TWD: { cash: 125075 }, USD: { onlineBalance: 8000 } };
  const narrative = '上午九点过了一分钟。柜台以每新台币换0.03125美元的报价，将现金320新台币兑换为10美元，汇入线上账户。';
  const reply = await mockSystemModel(page, {
    narrative: () => narrative,
    scene: () => [
      cmd('worldClock', clock(1)),
      'push economy.exchanges = ' + JSON.stringify({
        from: { currencyId: 'TWD', kind: 'cash' }, to: { currencyId: 'USD', kind: 'onlineBalance' },
        sourceMinor: 32000,
        quote: { fromCurrencyId: 'TWD', toCurrencyId: 'USD', rate: '0.03125', asOf: clock(1), source: 'story', note: '柜台收据' },
      }),
    ],
  });
  await configure(page, 'day');
  const draft = createTurnDraft(opening.saveId, opening.revision, 'taiwan-currency', 'regular', '');
  await page.evaluate(async entry => {
    const path = '/src/services/storage/saveRepository.ts';
    const { SaveRepository } = await import(path);
    const repo = await SaveRepository.open();
    try { await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation); }
    finally { repo.close(); }
  }, { state: opening, draft });
  await page.goto('/#game/' + opening.saveId);
  await waitForCommittedTurn(page, 1);
  await nextTurn(page, 2, '按柜台报价兑换320新台币，美元到账。');
  await page.reload();
  await waitForCommittedTurn(page, 2);
  const after = await state(page);
  expect(after.economy.balances).toEqual({ TWD: { cash: 93075 }, USD: { onlineBalance: 9000 } });
  expect(after.appliedCommands.filter(row => row.exchange)).toMatchObject([{ exchange: { netTargetMinor: 1000 } }]);
  expect(reply.calls).toEqual(stages);
  expect(reply.storyMessages[0]).not.toContain('未指定币种的当地开局金额可用');

  await openProfile(page);
  await page.getByRole('dialog', { name: '人物档案', exact: true }).getByRole('button', { name: '经济与资产', exact: true }).click();
  const panel = page.getByRole('dialog', { name: '经济与资产', exact: true });
  await expect(panel.getByRole('region', { name: 'TWD 账户' })).toContainText('930.75 TWD');
  await expect(panel.getByRole('region', { name: 'USD 账户' })).toContainText('90.00 USD');

  const restoredBackup = await page.evaluate(async saved => {
    const repository = '/src/services/storage/saveRepository.ts', backup = '/src/services/storage/backup.ts';
    const [{ SaveRepository }, { backupSummary, serializeBackup, parseBackup }] = await Promise.all([import(repository), import(backup)]);
    const { entries: [entry] } = await parseBackup(await serializeBackup([{ state: saved, summary: backupSummary(saved) }], 'V1.4.5'));
    if (!entry.ok) throw new Error(entry.error);
    const repo = await SaveRepository.open('taiwan-import');
    try {
      await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation);
      return await repo.load(saved.saveId);
    } finally { repo.close(); }
  }, after);
  expect(restoredBackup).toMatchObject({ openingCityId: opening.openingCityId, openingCityProfile: opening.openingCityProfile, economy: after.economy });

  await page.reload();
  await waitForCommittedTurn(page, 2);
  await page.getByRole('button', { name: '撤回（1）', exact: true }).click();
  await page.getByRole('dialog', { name: '撤回上一回合', exact: true })
    .getByRole('button', { name: '确认撤回', exact: true }).click();
  await waitForCommittedTurn(page, 1);
  expect(await state(page)).toMatchObject({ openingCityId: opening.openingCityId, openingCityProfile: opening.openingCityProfile,
    economy: opening.economy, appliedCommands: opening.appliedCommands });
});
