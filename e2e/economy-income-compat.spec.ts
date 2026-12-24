import { createTurnDraft } from '../src/domain/drafts';
import { partnerAlbum } from '../src/tests/fixtures/partnerAlbum';
import { waitForCommittedTurn } from './helpers/gameLayout';
import { clock, cmd, configure, mockSystemModel, nextTurn, stages, state } from './helpers/systemFlow';
import { expect, test } from './helpers/test';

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
  await configure(page, 'day');
  const draft = createTurnDraft(initial.saveId, initial.revision, 'inheritance-credit-turn', 'regular', '');
  await page.evaluate(async entry => {
    const { SaveRepository } = await import('/src/services/storage/saveRepository.ts' as string);
    const repo = await SaveRepository.open();
    try { await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation); }
    finally { repo.close(); }
  }, { state: initial, draft });
  await page.goto('/#game/' + initial.saveId);
  await waitForCommittedTurn(page, initial.turnNumber);
  const turn = initial.turnNumber + 1;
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
