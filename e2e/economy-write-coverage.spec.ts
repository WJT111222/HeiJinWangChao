import type { Page } from '@playwright/test';
import { expect, test } from './helpers/test';
import { openProfile, openWorldArchive } from './helpers/gameLayout';

async function settleSaleAndIncome(page: Page) {
  await page.goto('/');
  await page.evaluate(async () => {
    const paths = ['/src/tests/fixtures/phone.ts', '/src/domain/drafts.ts', '/src/tests/fixtures/turn.ts',
      '/src/services/storage/saveRepository.ts', '/src/services/validation/aiOutputs.ts', '/src/ui/settings/model.ts'];
    const [{ phoneGame }, { createTurnDraft, rerollStory }, { completeDraft, submission }, { SaveRepository },
      { parseTextVariables }, { defaultSettings, settingsKey }] = await Promise.all(paths.map(path => import(path)));
    const settings = defaultSettings();
    for (const config of Object.values(settings.memory.summaries) as { automatic: boolean }[]) config.automatic = false;
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    const state = phoneGame();
    state.saveId = 'save-a';
    state.protagonist.currentWear.currentVehicleAssetId = 'car';
    const draft = createTurnDraft(state.saveId, state.revision, 'car-sale', 'regular', '', true, true, false);
    const repo = await SaveRepository.open();
    try {
      const entry = { state, draft };
      await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation);
      const live = await repo.loadGame(state.saveId);
      const action = '出售银色轿车并确认每月稿酬安排';
      await repo.bindTurnAction(live.draft, action, true, true, false, live.instance);
      const narrative = '林舟办妥银色轿车的交割，当场收到现金六万元。之后出版社确认每月五日支付稿酬。';
      const selected = rerollStory(await repo.loadDraft(state.saveId),
        { turnKind: 'regular', narrative, summary: '车辆已售，稿酬日程已确认。', variableGuide: [] });
      const at = new Date(Date.parse(state.worldClock) + 60_000).toISOString();
      const reply = [
        '<thinking>登记已到账车款及新的稿酬安排。</thinking><说明></说明><命令>',
        'set worldClock = ' + JSON.stringify(at),
        'set economy.assets[car].disposition = ' + JSON.stringify({ action: 'sold', reason: '本幕已完成车辆交割',
          income: { id: 'actual-car-sale', source: '轿车实收款', amount: 6000000, account: 'cash', receivedAt: at } }),
        'set economy.incomes[royalty].expected = ' + JSON.stringify({
          source: '每月稿酬', amount: 180000, account: 'onlineBalance', scheduleText: '每月五日支付',
        }),
        '</命令>',
      ].join('\n');
      const variables = await parseTextVariables(reply, state, selected);
      const ready = await completeDraft(repo, { variables, narrative,
        world: { worldCommands: [], taskCommands: [], eventCommands: [], visibleHooks: [], unresolved: [] } });
      await repo.commitTurn(submission(ready, ''), live.instance);
    } finally { repo.close(); }
  });
  await page.goto('/#game/save-a');
  await expect(page.locator('.game-layout')).toBeVisible();
}

async function openEconomy(page: Page) {
  await openProfile(page);
  await page.getByRole('dialog', { name: '人物档案', exact: true }).getByRole('button', { name: '经济与资产', exact: true }).click();
  return page.getByRole('dialog', { name: '经济与资产', exact: true });
}

test('出售从持有中移除并留历史，预期稿酬单列且可随回合撤回', { tag: '@core' }, async ({ page, isMobile }) => {
  const posts: string[] = [];
  page.on('request', request => { if (request.method() === 'POST') posts.push(request.url()); });
  await settleSaleAndIncome(page);
  let economy = await openEconomy(page);
  const expected = economy.locator('.ledger-row.expected').filter({ hasText: '每月稿酬' });
  await expect(expected).toContainText('每月五日支付');
  await expect(economy.locator('.ledger-row.received').filter({ hasText: '轿车实收款' })).toBeVisible();
  if (isMobile) await economy.getByRole('button', { name: /^资产 / }).click();
  await expect(economy.locator('[data-asset-id="car"]')).toHaveCount(0);
  await economy.getByRole('button', { name: '关闭资料界面', exact: true }).click();

  await openWorldArchive(page);
  await page.getByRole('complementary', { name: '世界资料' }).getByRole('button', { name: '历史时间轴', exact: true }).click();
  const archive = page.getByRole('dialog', { name: '历史时间轴', exact: true });
  await expect(archive.getByRole('heading', { name: '出售 · 银色轿车', exact: true })).toBeVisible();
  await archive.getByRole('button', { name: '关闭资料界面', exact: true }).click();
  const directory = page.getByRole('dialog', { name: '世界资料', exact: true });
  if (await directory.isVisible()) await directory.getByRole('button', { name: '关闭资料界面', exact: true }).click();

  await page.getByRole('button', { name: '撤回（1）', exact: true }).click();
  const confirmation = page.getByRole('dialog', { name: '撤回上一回合', exact: true });
  await confirmation.getByRole('button', { name: '确认撤回', exact: true }).click();
  await expect(confirmation).toBeHidden();
  economy = await openEconomy(page);
  await expect(economy.locator('.ledger-row.expected').filter({ hasText: '九月稿酬' })).toBeVisible();
  await expect(economy.getByText('轿车实收款', { exact: true })).toHaveCount(0);
  if (isMobile) await economy.getByRole('button', { name: /^资产 / }).click();
  await expect(economy.locator('[data-asset-id="car"]')).toContainText('当前载具');
  expect(posts).toEqual([]);
});
