import type { Page } from '@playwright/test';
import { openProfile, openSettings, waitForCommittedTurn } from './helpers/gameLayout';
import { configure, shot, state } from './helpers/systemFlow';
import { expect, test } from './helpers/test';

async function seed(page: Page, mode: 'single' | 'mixed' | 'complete') {
  await page.evaluate(async mode => {
    const fixture = '/src/tests/fixtures/phone.ts', repository = '/src/services/storage/saveRepository.ts';
    const commands = '/src/domain/commands.ts';
    const [{ phoneGame }, { SaveRepository }, { fingerprint }] = await Promise.all([import(fixture), import(repository), import(commands)]);
    const game = phoneGame();
    game.saveId = 'save-a';
    if (mode !== 'single') {
      game.economy.currencies.TEST_LONG_CODE = {
        id: 'TEST_LONG_CODE', name: '测试用名称较长的自定义货币示例', symbol: '¥', precision: 3,
      };
      Object.assign(game.economy.balances, {
        HKD: { cash: 12_345, onlineBalance: mode === 'mixed' ? null : 0 },
        JPY: { cash: 0 }, USD: { onlineBalance: 5000 }, MOP: { cash: 7401 },
        TEST_LONG_CODE: { cash: Number.MAX_SAFE_INTEGER },
      });
      game.economy.properties.flat.currencyId = 'HKD';
      game.economy.otherAssets.studio.estimatedValue = mode === 'mixed' ? null : 120000;
      game.appliedCommands.push({
        turnId: game.journal[0].turnId, commandId: 'historic-rate',
        exchange: { at: game.worldClock, netTargetMinor: 120 },
        fingerprint: fingerprint({
          type: 'ExchangeFunds', commandId: 'historic-rate', evidence: '历史成交凭据',
          from: { currencyId: 'HKD', kind: 'cash' }, to: { currencyId: 'USD', kind: 'onlineBalance' },
          sourceMinor: 1000, quote: {
            fromCurrencyId: 'HKD', toCurrencyId: 'USD', rate: '0.12', asOf: game.worldClock, source: 'story', note: '柜台历史成交',
          },
        }),
      });
    }
    const repo = await SaveRepository.open();
    try { await repo.importBackup({ state: game }, (await repo.compareBackup({ state: game })).confirmation); }
    finally { repo.close(); }
  }, mode);
  await page.goto('/#game/save-a');
  await waitForCommittedTurn(page, 1);
}

async function panel(page: Page, isMobile: boolean) {
  if (isMobile) await expect(page.getByRole('navigation', { name: '底部导航' })).toBeVisible();
  await openProfile(page);
  await page.getByRole('dialog', { name: '人物档案', exact: true }).getByRole('button', { name: '经济与资产', exact: true }).click();
  return page.getByRole('dialog', { name: '经济与资产', exact: true });
}

const noOverflow = (page: Page) => expect(page.evaluate(() => document.documentElement.scrollWidth)).resolves.toBeLessThanOrEqual(page.viewportSize()!.width);

test('变量管理显示原币金额并保存币种余额修订', async ({ page }, info) => {
  await configure(page, 'day');
  await seed(page, 'complete');
  const before = await state(page);
  await openSettings(page);
  const settings = page.getByRole('dialog', { name: '设置', exact: true });
  await settings.getByRole('button', { name: '变量管理', exact: true }).click();
  await settings.getByRole('navigation', { name: '变量分区' }).getByRole('button', { name: '经济', exact: true }).click();
  await settings.getByRole('button', { name: /^经济 object/ }).click();
  await settings.getByRole('button', { name: /^币种账户 object/ }).click();
  await settings.getByRole('button', { name: /^HKD object/ }).click();
  const cash = settings.getByRole('button', { name: '编辑 现金（最小单位）', exact: true });
  await expect(settings.getByTitle('/economy/balances/HKD/cash').filter({ hasText: '123.45 HKD' })).toBeVisible();
  await cash.click();
  await settings.getByLabel('变量值', { exact: true }).fill('5001');
  await settings.getByRole('button', { name: '加入待保存修改' }).click();
  await settings.getByRole('button', { name: '保存变量修改' }).click();
  await expect(settings.getByRole('status').filter({ hasText: '已保存' })).toBeVisible();
  const after = await state(page);
  expect(after.economy.balances).toEqual({ ...before.economy.balances, HKD: { cash: 5001, onlineBalance: 0 } });
  expect(after.economy.currencies).toEqual(before.economy.currencies);
  expect(after.appliedCommands).toEqual(before.appliedCommands);
  await shot(page, info, 'day', 'currency-variable-edit');
});

for (const theme of ['day', 'night'] as const) {
  test(`旧人民币存档保留资金入口和原有金额布局 · ${theme}`, async ({ page, isMobile }, info) => {
    await configure(page, theme);
    await seed(page, 'single');
    const economy = await panel(page, isMobile);
    await expect(economy.getByRole('region', { name: '线上资金', exact: true })).toContainText('86,420.35 元');
    await expect(economy.getByRole('region', { name: '流动资金合计', exact: true })).toBeVisible();
    await noOverflow(page);
    await shot(page, info, theme, 'economy-single');
  });
}

for (const theme of ['day', 'night'] as const) {
  test(`原币账户及只读折合 · ${theme}`, { tag: '@core' }, async ({ page, isMobile }, info) => {
    const complete = theme === 'night';
    await configure(page, theme);
    await seed(page, complete ? 'complete' : 'mixed');
    const posts: string[] = [];
    page.on('request', request => { if (request.method() === 'POST') posts.push(request.url()); });
    const before = await state(page);
    if (!isMobile) {
      const amount = page.getByRole('complementary', { name: '主角信息' }).locator('.status-funds strong').filter({ hasText: '9,007,199,254,740.991' });
      await expect(amount).toBeVisible();
      expect(await amount.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    }
    const economy = await panel(page, isMobile);
    const hkd = economy.getByRole('region', { name: 'HKD 账户', exact: true });
    await expect(hkd.getByRole('region', { name: '现金', exact: true })).toContainText('123.45 HKD');
    await expect(hkd.getByRole('region', { name: '线上资金', exact: true })).toContainText(complete ? '0.00 HKD' : '未确认');
    const jpy = economy.getByRole('region', { name: 'JPY 账户', exact: true });
    await expect(jpy.getByRole('region', { name: '现金', exact: true })).toContainText('0 JPY');
    await expect(jpy.getByRole('region', { name: '线上资金', exact: true })).toContainText('未建立');
    const long = economy.getByRole('region', { name: 'TEST_LONG_CODE 账户', exact: true });
    await expect(long).toContainText('9,007,199,254,740.991 TEST_LONG_CODE');
    await noOverflow(page);
    await shot(page, info, theme, 'economy-multi');
    await long.scrollIntoViewIfNeeded();
    await shot(page, info, theme, 'economy-long');
    await economy.getByRole('button', { name: '折合估值', exact: true }).click();
    const estimate = economy.getByRole('region', { name: '折合估值', exact: true });
    await estimate.getByLabel('目标币种').selectOption('USD');
    await estimate.getByRole('button', { name: '使用 HKD → USD 的历史成交报价' }).click();
    for (const [currency, rate] of Object.entries(complete
      ? { CNY: '0.14', JPY: '0.006', MOP: '0.12', TEST_LONG_CODE: '0.001' }
      : { CNY: '0.14' }))
      await estimate.getByLabel(`1 ${currency} 等于多少 USD`, { exact: true }).fill(rate);
    await estimate.getByRole('button', { name: '计算折合估值' }).click();
    await expect(estimate.getByRole('list', { name: '逐项折合' })).toContainText('1 HKD = 0.12 USD');
    await expect(estimate.getByRole('list', { name: '逐项折合' })).toContainText('柜台历史成交');
    const totals = estimate.getByRole('definition').last();
    if (complete) {
      await expect(totals).toContainText('USD');
      await expect(estimate.getByText('缺少适用汇率', { exact: true })).toHaveCount(0);
    } else {
      await expect(totals).toHaveText('不完整');
      await expect(estimate.getByText('缺少适用汇率', { exact: true }).first()).toBeVisible();
      await expect(estimate.getByText('原币金额未确认', { exact: true }).first()).toBeVisible();
    }
    await noOverflow(page);
    await totals.scrollIntoViewIfNeeded();
    await shot(page, info, theme, complete ? 'valuation-complete' : 'valuation-incomplete');
    expect(await state(page)).toEqual(before);
    await page.reload();
    await waitForCommittedTurn(page, 1);
    expect(await state(page)).toEqual(before);
    expect(posts).toEqual([]);
  });
}
