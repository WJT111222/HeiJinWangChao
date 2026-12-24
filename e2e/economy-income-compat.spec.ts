import type { Page } from '@playwright/test';
import { createTurnDraft } from '../src/domain/drafts';
import { partnerAlbum } from '../src/tests/fixtures/partnerAlbum';
import { waitForCommittedTurn } from './helpers/gameLayout';
import { clock, cmd, configure, mockSystemModel, nextTurn, stages, state } from './helpers/systemFlow';
import { expect, test } from './helpers/test';

async function openTurn(page: Page, initial: ReturnType<typeof partnerAlbum>, turnId: string) {
  await configure(page, 'day');
  const draft = createTurnDraft(initial.saveId, initial.revision, turnId, 'regular', '');
  await page.evaluate(async entry => {
    const { SaveRepository } = await import('/src/services/storage/saveRepository.ts' as string);
    const repo = await SaveRepository.open();
    try { await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation); }
    finally { repo.close(); }
  }, { state: initial, draft });
  await page.goto('/#game/' + initial.saveId);
  await waitForCommittedTurn(page, initial.turnNumber);
  return initial.turnNumber + 1;
}

test('遗产到账的两种路径只结算正式记录，同批非法设余额被隔离且刷新保留账目', { tag: '@core' }, async ({ page }) => {
  const initial = partnerAlbum({ empty: true });
  initial.economy.balances.CNY.onlineBalance = 580_000;
  initial.economy.balances.USD = { cash: 1_000, onlineBalance: 2_000 };
  const narrative = '银行通知，五十八万元遗产已转入人民币线上账户。';
  const incomeId = 'inheritance-credit';
  const receipt = { source: '已到账遗产', status: 'received',
    account: 'onlineBalance', currencyId: 'CNY', amount: 58_000_000, receivedAt: clock(1) };
  const model = await mockSystemModel(page, { narrative: () => narrative, scene: () => [
    cmd('worldClock', clock(1)),
    cmd('economy.balances[CNY].onlineBalance', 58_000_000),
    cmd('economy.balances.CNY.onlineBalance', { ...receipt, id: 'alternate-inheritance-credit' }),
    cmd(`economy.incomes[${incomeId}]`, receipt),
    cmd('protagonist.emotionText', '接到通知后松了口气'),
  ] });
  const turn = await openTurn(page, initial, 'inheritance-credit-turn');
  await nextTurn(page, turn, '确认银行发来的遗产到账通知。');
  const committed = await state(page);
  expect(committed.economy.balances).toEqual({ ...initial.economy.balances,
    CNY: { ...initial.economy.balances.CNY, onlineBalance: 58_580_000 } });
  expect(committed.economy.incomes).toEqual({ ...initial.economy.incomes,
    [incomeId]: { id: incomeId, ...receipt } });
  expect(committed.journal.at(-1)?.story.narrative).toBe(narrative);
  expect(committed.protagonist.emotionText).toBe('接到通知后松了口气');
  await page.reload();
  await waitForCommittedTurn(page, turn);
  const restored = await state(page);
  expect(restored.economy).toEqual(committed.economy);
  expect(restored.appliedCommands).toEqual(committed.appliedCommands);
  expect(model.calls).toEqual(stages);
});

for (const { value, rule, suffix } of [
  { value: 7500, rule: 'balance_already_known', suffix: '' },
  { value: { balance: 7500 }, rule: 'domain_schema', suffix: '（错误余额对象）' },
]) test('失败扣款与物品、资产一起隔离，独立收入和回执刷新后保留' + suffix, { tag: '@core' }, async ({ page }) => {
  const initial = partnerAlbum({ empty: true });
  initial.economy.balances.CNY.cash = 10000;
  const ownerRef = { kind: 'protagonist', id: initial.protagonist.id };
  const receipt = { source: '工资到账', status: 'received', account: 'cash', currencyId: 'CNY', amount: 4000, receivedAt: clock(1) };
  const model = await mockSystemModel(page, {
    narrative: () => '林舟核对了购买清单和单独到账的工资。',
    scene: () => [
      cmd('worldClock', clock(1)),
      cmd('economy.balances[CNY].cash', value),
      cmd('items[review-shirt]', { name: '上衣', category: 'top', quantity: 1, ownerRef, conditionText: '完好' }),
      cmd('economy.otherAssets[review-asset]', { name: '收藏品', category: '收藏', details: '原盒保存', ownerRef,
        estimatedValue: 2500, currencyId: 'CNY', source: '购买', statusText: '完好' }),
      cmd('economy.incomes[review-wage]', receipt),
      cmd('economy.balances.CNY.cash', { ...receipt, id: 'review-wage-copy' }),
    ],
  });
  const turn = await openTurn(page, initial, 'rejected-purchase-turn');
  await nextTurn(page, turn, '核对购买清单和工资。');
  const committed = await state(page);
  expect(committed.items).toEqual(initial.items);
  expect(committed.economy).toEqual({ ...initial.economy,
    balances: { ...initial.economy.balances, CNY: { ...initial.economy.balances.CNY, cash: 14000 } },
    incomes: { ...initial.economy.incomes, 'review-wage': { ...receipt, id: 'review-wage' } },
  });
  const readSettlement = () => page.evaluate(async saveId => {
    const storage = '/src/services/storage/saveRepository.ts', diagnostics = '/src/domain/updateInspection.ts';
    const [{ SaveRepository }, { inspectSettlement }] = await Promise.all([import(storage), import(diagnostics)]);
    const repo = await SaveRepository.open();
    try {
      const saved = await repo.load(saveId);
      return inspectSettlement(saved.journal.at(-1), await repo.loadWorkflowInspection(saveId))?.variables;
    } finally { repo.close(); }
  }, initial.saveId);
  const settlement = await readSettlement();
  expect(settlement).toMatchObject({ accepted: 2, skipped: [
    { commandIndex: 1, detail: { rule } },
    { commandIndex: 2, reason: 'dependency', detail: { dependsOn: 1 } },
    { commandIndex: 3, reason: 'dependency', detail: { dependsOn: 1 } },
    { commandIndex: 5, detail: { rule: 'income_receipt_shadowed' } },
  ] });
  await page.reload();
  await waitForCommittedTurn(page, turn);
  const restored = await state(page);
  expect(restored.items).toEqual(committed.items);
  expect(restored.economy).toEqual(committed.economy);
  expect(restored.journal.at(-1)?.settlement?.variables).toEqual(committed.journal.at(-1)?.settlement?.variables);
  expect(await readSettlement()).toEqual(settlement);
  expect(restored.appliedCommands).toEqual(committed.appliedCommands);
  expect(model.calls).toEqual(stages);
});
