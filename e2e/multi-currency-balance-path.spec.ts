import { createTurnDraft } from '../src/domain/drafts';
import { partnerAlbum } from '../src/tests/fixtures/partnerAlbum';
import { waitForCommittedTurn } from './helpers/gameLayout';
import { clock, cmd, configure, mockSystemModel, nextTurn, stages, state } from './helpers/systemFlow';
import { expect, test } from './helpers/test';

for (const { label, cashCny, cashUsd, onlineUsd } of [
  { label: '方括号', cashCny: '[CNY].cash', cashUsd: '[USD].cash', onlineUsd: '[USD].onlineBalance' },
  { label: '点路径', cashCny: '.CNY.cash', cashUsd: '.USD.cash', onlineUsd: '.USD.onlineBalance' },
]) {
  test(`多币种余额用${label}各扣一次，刷新后保留原币账目`, { tag: '@core' }, async ({ page }) => {
    const initial = partnerAlbum({ empty: true });
    initial.economy.balances.USD = { cash: 8_000, onlineBalance: 6_000 };
    initial.economy.balances.JPY = { cash: 120 };
    const narrative = '上午九点过了一分钟。他分别以人民币现金、美元现金付了两笔账，又用美元线上余额支付手续费。';
    const reply = await mockSystemModel(page, {
      narrative: () => narrative,
      scene: () => [
        cmd('worldClock', clock(1)),
        `add economy.balances${cashCny} = -125`,
        `add economy.balances${cashUsd} = -1000`,
        `add economy.balances${onlineUsd} = -50`,
      ],
    });
    await configure(page, 'day');
    const draft = createTurnDraft(initial.saveId, initial.revision, 'balance-path', 'regular', '');
    await page.evaluate(async entry => {
      const { SaveRepository } = await import('/src/services/storage/saveRepository.ts' as string);
      const repo = await SaveRepository.open();
      try { await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation); }
      finally { repo.close(); }
    }, { state: initial, draft });
    await page.goto('/#game/' + initial.saveId);
    await waitForCommittedTurn(page, initial.turnNumber);

    const turn = initial.turnNumber + 1;
    await nextTurn(page, turn, '分别以对应币种和账户支付账单。');
    const saved = await state(page);
    expect(saved.economy).toEqual({ ...initial.economy, balances: {
      CNY: { cash: 9_875, onlineBalance: 20_000 },
      USD: { cash: 7_000, onlineBalance: 5_950 },
      JPY: { cash: 120 },
    } });
    expect(saved.journal.at(-1)?.story.narrative).toBe(narrative);
    await page.reload();
    await waitForCommittedTurn(page, turn);
    const restored = await state(page);
    expect(restored.economy).toEqual(saved.economy);
    expect(restored.appliedCommands).toEqual(saved.appliedCommands);
    expect(reply.calls).toEqual(stages);
  });
}
