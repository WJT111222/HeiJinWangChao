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
        'set economy.assets[car].disposition = ' + JSON.stringify({ action: 'sold', reason: '本幕已完成车辆交割', to: { kind: 'npc', id: 'colleague' },
          income: { id: 'actual-car-sale', source: '轿车实收款', currencyId:'CNY', amount: 6000000, account: 'cash', receivedAt: at } }),
        'set economy.incomes[royalty].expected = ' + JSON.stringify({
          source: '每月稿酬', currencyId:'CNY', amount: 180000, account: 'onlineBalance', scheduleText: '每月五日支付',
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

async function settleBuyback(page: Page) {
  await page.evaluate(async () => {
    const paths = ['/src/domain/drafts.ts', '/src/tests/fixtures/turn.ts',
      '/src/services/storage/saveRepository.ts', '/src/services/validation/aiOutputs.ts'];
    const [{ rerollStory }, { completeDraft, submission }, { SaveRepository }, { parseTextVariables }] =
      await Promise.all(paths.map(path => import(path)));
    const repo = await SaveRepository.open();
    try {
      const live = await repo.loadGame('save-a');
      const action = '从许舟手中买回原来的银色轿车';
      const narrative = '林舟付清四万五千元，许舟交还了原车钥匙。';
      await repo.bindTurnAction(live.draft, action, true, true, false, live.instance);
      const selected = rerollStory(await repo.loadDraft(live.state.saveId),
        { turnKind: 'regular', narrative, summary: '原车已经买回。', variableGuide: [] });
      const at = new Date(Date.parse(live.state.worldClock) + 60_000).toISOString();
      const buyback = { action: 'purchased', from: { kind: 'npc', id: 'colleague' }, account: {currencyId:'CNY',kind:'cash'},
        price: 4500000, reason: '交割款已付清', statusText: '原车已交还' };
      const reply = `<thinking></thinking><说明></说明><命令>\nset worldClock = ${JSON.stringify(at)}\nset economy.assets[car].reacquisition = ${JSON.stringify(buyback)}\n</命令>`;
      const variables = await parseTextVariables(reply, live.state, selected);
      const ready = await completeDraft(repo, { variables, narrative,
        world: { worldCommands: [], taskCommands: [], eventCommands: [], visibleHooks: [], unresolved: [] } });
      await repo.commitTurn(submission(ready, ''), live.instance);
    } finally { repo.close(); }
  });
  await page.reload();
  await expect(page.locator('.game-layout')).toBeVisible();
}

async function openEconomy(page: Page) {
  await openProfile(page);
  await page.getByRole('dialog', { name: '人物档案', exact: true }).getByRole('button', { name: '经济与资产', exact: true }).click();
  return page.getByRole('dialog', { name: '经济与资产', exact: true });
}

test('出售和回购沿用同一资产，款项和预期稿酬可逐回合撤回', { tag: '@core' }, async ({ page, isMobile }) => {
  const posts: string[] = [];
  page.on('request', request => { if (request.method() === 'POST') posts.push(request.url()); });
  await settleSaleAndIncome(page);
  let economy = await openEconomy(page);
  const expected = economy.locator('.ledger-row.expected').filter({ hasText: '每月稿酬' });
  await expect(expected).toContainText('每月五日支付');
  await expect(economy.locator('.ledger-row.received').filter({ hasText: '轿车实收款' })).toBeVisible();
  await expect(economy.getByRole('region', { name: '现金', exact: true }).locator('.metric-amount')).toHaveText('60,100.00 元');
  if (isMobile) await economy.getByRole('button', { name: /^资产 / }).click();
  await expect(economy.locator('[data-asset-id="car"]')).toHaveCount(0);
  await economy.getByRole('button', { name: '关闭资料界面', exact: true }).click();

  await settleBuyback(page);
  economy = await openEconomy(page);
  await expect(economy.getByRole('region', { name: '现金', exact: true }).locator('.metric-amount')).toHaveText('15,100.00 元');
  await expect(economy.locator('.ledger-row.received').filter({ hasText: '轿车实收款' })).toHaveCount(1);
  if (isMobile) await economy.getByRole('button', { name: /^资产 / }).click();
  await expect(economy.locator('[data-asset-id="car"]')).toHaveCount(1);
  await expect(economy.locator('[data-asset-id="car"]')).toContainText('原车已交还');
  await economy.getByRole('button', { name: '关闭资料界面', exact: true }).click();

  await openWorldArchive(page);
  await page.getByRole('complementary', { name: '世界资料' }).getByRole('button', { name: '历史时间轴', exact: true }).click();
  const archive = page.getByRole('dialog', { name: '历史时间轴', exact: true });
  await expect(archive.getByRole('heading', { name: '出售 · 银色轿车', exact: true })).toBeVisible();
  await expect(archive.getByRole('heading', { name: '回购 · 银色轿车', exact: true })).toBeVisible();
  await archive.getByRole('button', { name: '关闭资料界面', exact: true }).click();
  const directory = page.getByRole('dialog', { name: '世界资料', exact: true });
  if (await directory.isVisible()) await directory.getByRole('button', { name: '关闭资料界面', exact: true }).click();

  const confirmation = page.getByRole('dialog', { name: '撤回上一回合', exact: true });
  await page.getByRole('button', { name: '撤回（2）', exact: true }).click();
  await confirmation.getByRole('button', { name: '确认撤回', exact: true }).click();
  await expect(confirmation).toBeHidden();
  economy = await openEconomy(page);
  await expect(economy.getByRole('region', { name: '现金', exact: true }).locator('.metric-amount')).toHaveText('60,100.00 元');
  await expect(economy.locator('.ledger-row.received').filter({ hasText: '轿车实收款' })).toHaveCount(1);
  if (isMobile) await economy.getByRole('button', { name: /^资产 / }).click();
  await expect(economy.locator('[data-asset-id="car"]')).toHaveCount(0);
  await economy.getByRole('button', { name: '关闭资料界面', exact: true }).click();

  await page.getByRole('button', { name: '撤回（1）', exact: true }).click();
  await confirmation.getByRole('button', { name: '确认撤回', exact: true }).click();
  await expect(confirmation).toBeHidden();
  economy = await openEconomy(page);
  await expect(economy.locator('.ledger-row.expected').filter({ hasText: '九月稿酬' })).toBeVisible();
  await expect(economy.getByText('轿车实收款', { exact: true })).toHaveCount(0);
  if (isMobile) await economy.getByRole('button', { name: /^资产 / }).click();
  await expect(economy.locator('[data-asset-id="car"]')).toContainText('当前载具');
  expect(posts).toEqual([]);
});

test('港币兑换与美元置产按原币结算，刷新和撤回保留完整账目', { tag: '@core' }, async ({ page, isMobile }) => {
  await page.goto('/');
  const verification = await page.evaluate(async () => {
    const paths = ['/src/tests/fixtures/phone.ts', '/src/tests/fixtures/turn.ts',
      '/src/services/storage/saveRepository.ts', '/src/services/validation/aiOutputs.ts', '/src/domain/drafts.ts'];
    const [{ phoneGame }, { completeDraft, submission }, { SaveRepository }, { parseTextVariables },
      { rerollStory, createTurnDraft }] = await Promise.all(paths.map(path => import(path)));
    const state = phoneGame();
    state.saveId = 'save-a';
    state.economy.balances.HKD = { cash:15000 };
    state.economy.balances.CNY.onlineBalance = 0;
    state.economy.balances.USD = { cash:10000 };
    state.locations['hong-kong'] = { id:'hong-kong',name:'香港' };
    const repo = await SaveRepository.open();
    try {
      const draft = createTurnDraft(state.saveId,state.revision,'test-fx','regular','实际兑换港币并用美元支付房款',true,true,false);
      const entry = { state,draft };
      await repo.importBackup(entry,(await repo.compareBackup(entry)).confirmation);
      const at = new Date(Date.parse(state.worldClock) + 60000).toISOString();
      const narrative = '柜台兑换了100港币，人民币92元到账。他又用50美元买下标价以港币计算的房产。';
      const selected = rerollStory(await repo.loadDraft(state.saveId),{
        turnKind:'regular',narrative,summary:'已兑换港币并完成美元付款，房产仍以港币估值。',variableGuide:[],
      });
      const reply = [
        '<thinking>按原币登记实际交易。</thinking><说明></说明><命令>',
        'set worldClock = ' + JSON.stringify(at),
        'push economy.exchanges = ' + JSON.stringify({
          from:{currencyId:'HKD',kind:'cash'},to:{currencyId:'CNY',kind:'onlineBalance'},sourceMinor:10000,
          quote:{fromCurrencyId:'HKD',toCurrencyId:'CNY',rate:'0.92',asOf:at,source:'story',note:'柜台成交单'},
        }),
        'set economy.properties[hk-house].purchase = ' + JSON.stringify({
          account:{currencyId:'USD',kind:'cash'},price:5000,
          property:{kind:'property',name:'香港住所',locationId:'hong-kong',ownerRef:{kind:'protagonist',id:state.protagonist.id},
            estimatedValue:120000000,currencyId:'HKD',source:'本轮购置',statusText:'当地估值',ownershipText:'个人持有'},
        }),
        '</命令>',
      ].join('\n');
      const variables = await parseTextVariables(reply,state,selected);
      const ready = await completeDraft(repo,{useEntityStage:false,variables,narrative,
        world:{worldCommands:[],taskCommands:[],eventCommands:[],visibleHooks:[],unresolved:[]}});
      const result = await repo.commitTurn(submission(ready,''));
      return { balances:result.state.economy.balances, receipts:result.state.appliedCommands.filter((row:{exchange?:object})=>row.exchange) };
    } finally { repo.close(); }
  });
  expect(verification.balances).toMatchObject({ HKD:{cash:5000}, CNY:{onlineBalance:9200}, USD:{cash:5000} });
  expect(verification.receipts).toMatchObject([{ exchange:{netTargetMinor:9200} }]);

  await page.goto('/#game/save-a');
  await page.reload();
  await expect(page.getByText('柜台兑换了100港币，人民币92元到账。他又用50美元买下标价以港币计算的房产。', { exact: true })).toBeVisible();
  if (isMobile) {
    await expect(page.getByRole('navigation', { name: '底部导航' }).getByRole('button', { name: '人物', exact: true })).toBeVisible();
  }
  const economy = await openEconomy(page);
  if (isMobile) await economy.getByRole('button', { name:/^资产 / }).click();
  await expect(economy.locator('[data-asset-id="hk-house"]')).toContainText('1,200,000.00 HKD');
  const after = await page.evaluate(async () => {
    const { SaveRepository } = await import('/src/services/storage/saveRepository.ts' as string);
    const repo = await SaveRepository.open();
    try {
      const {state,draft} = await repo.loadGame('save-a');
      const restored = await repo.undoTurn({saveId:'save-a',expectedRevision:state.revision,expectedDraft:draft,operationId:'undo-fx-browser'});
      return { beforeUndo:state.economy.balances, afterUndo:restored.state.economy.balances,
        house:restored.state.economy.properties['hk-house'], receipts:restored.state.appliedCommands.filter((row:{exchange?:object})=>row.exchange) };
    } finally { repo.close(); }
  });
  expect(after.beforeUndo).toEqual(verification.balances);
  expect(after.afterUndo).toMatchObject({ HKD:{cash:15000}, CNY:{onlineBalance:0}, USD:{cash:10000} });
  expect(after.house).toBeUndefined();
  expect(after.receipts).toEqual([]);
});
