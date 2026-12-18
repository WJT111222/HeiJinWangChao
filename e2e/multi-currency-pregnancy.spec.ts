import { createTurnDraft } from '../src/domain/drafts';
import { partnerAlbum } from '../src/tests/fixtures/partnerAlbum';
import { waitForCommittedTurn } from './helpers/gameLayout';
import { clock, cmd, configure, mockSystemModel, nextTurn, stages, state } from './helpers/systemFlow';
import { expect, test } from './helpers/test';

for (const mode of ['harem', 'pureLove'] as const) {
  for (const gender of ['female', 'male'] as const) {
    test(`${mode} ${gender} 妊娠隔离、兑换和撤回独立结算`, { tag: '@core' }, async ({ page }) => {
      const original = partnerAlbum({ empty: true });
      original.relationshipMode = mode;
      if (mode === 'harem') delete original.pureLove;
      original.npc.partner.gender = gender;
      original.economy.balances.HKD = { cash: 15_000 };
      original.economy.balances.CNY = { cash: 4_000, onlineBalance: 0 };
      const { identityKey } = original.npc.partner;
      const target = { npcId: 'partner', identityKey, segmentId: 'new-partner' };
      const relationship = mode === 'harem'
        ? { op: 'join', npcId: 'partner', identityKey, to: 100, reason: '双方决定共同生活' }
        : { ...target, op: 'establish', status: 'dating', mutual: true };
      const recordTarget = mode === 'harem' ? { npcId: 'partner', reason: '档案变更' } : target;
      const value = { visibility: 'player_known' };
      const narrative = gender === 'female'
        ? '上午九点过了一分钟。两人确认妊娠，并在柜台尝试兑换，因余额不足未办成。'
        : '上午九点过了一分钟。两人决定以恋人的身份相处。柜台用100港币现金办理了兑换。';
      const reply = await mockSystemModel(page, {
        narrative: () => narrative,
        contacts: () => ['partner'],
        entities: () => [
          cmd('npc[partner].relationshipText', '恋人'),
          cmd(`${mode}.changes`, [
            relationship,
            { ...recordTarget, op: 'pregnancy', value: { ...value, status: 'unsupported' } },
            { ...recordTarget, op: 'pregnancy', value: { ...value, status: 'confirmed' } },
          ]),
        ],
        scene: () => [
          cmd('worldClock', clock(1)), cmd('protagonist.emotionText', '踏实'),
          'push economy.exchanges = ' + JSON.stringify({
            from: { currencyId: 'HKD', kind: 'cash' }, to: { currencyId: 'CNY', kind: 'onlineBalance' },
            sourceMinor: gender === 'female' ? 20_000 : 10_000,
            quote: { fromCurrencyId: 'HKD', toCurrencyId: 'CNY', rate: '0.92', asOf: clock(1), source: 'story', note: '柜台报价' },
          }),
        ],
      });
      await configure(page, 'day');
      const draft = createTurnDraft(original.saveId, original.revision, 'pregnancy-currency', 'regular', '');
      await page.evaluate(async entry => {
        const path = '/src/services/storage/saveRepository.ts';
        const { SaveRepository } = await import(path);
        const repo = await SaveRepository.open();
        try { await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation); }
        finally { repo.close(); }
      }, { state: original, draft });
      const pregnancy = (saved: typeof original) => mode === 'harem'
        ? saved.harem?.members.partner?.pregnancy : saved.pureLove?.segments[target.segmentId]?.pregnancy;
      await page.goto('/#game/' + original.saveId);
      await waitForCommittedTurn(page, original.turnNumber);
      await nextTurn(page, original.turnNumber + 1, '谈谈近况并办理兑换。');
      await page.reload();
      await waitForCommittedTurn(page, original.turnNumber + 1);
      const saved = await state(page);
      if (gender === 'female') {
        expect(saved.economy).toEqual(original.economy);
        expect(pregnancy(saved)?.status).toBe('confirmed');
        expect(saved.appliedCommands.filter(row => row.exchange)).toHaveLength(0);
      } else {
        expect(saved.economy.balances).toMatchObject({ HKD: { cash: 5000 }, CNY: { cash: 4000, onlineBalance: 9200 } });
        expect(pregnancy(saved)).toBeUndefined();
        expect(saved.appliedCommands.filter(row => row.exchange)).toHaveLength(1);
      }
      if (mode === 'harem') expect(saved.harem?.members.partner?.changes.at(-1)?.to).toBe(100);
      else expect(saved.pureLove?.segments[target.segmentId]?.status).toBe('dating');
      expect(saved.npc.partner.relationshipText).toBe('恋人');
      expect(saved.journal.at(-1)?.story.narrative).toBe(narrative);
      expect(saved.protagonist.emotionText).toBe('踏实');
      expect(reply.calls).toEqual(stages);

      const dialog = page.getByRole('dialog', { name: '撤回上一回合', exact: true });
      await page.getByRole('button', { name: '撤回（1）', exact: true }).click();
      await dialog.getByRole('button', { name: '确认撤回', exact: true }).click();
      await waitForCommittedTurn(page, original.turnNumber);
      const restored = await state(page);
      expect(restored.economy).toEqual(original.economy);
      expect(restored.appliedCommands).toEqual(original.appliedCommands);
      expect(restored.pureLove).toEqual(original.pureLove);
      expect(restored.harem).toEqual(original.harem);
    });
  }
}
