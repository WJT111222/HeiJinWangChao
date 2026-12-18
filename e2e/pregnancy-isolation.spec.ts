import { createTurnDraft } from '../src/domain/drafts';
import { partnerAlbum } from '../src/tests/fixtures/partnerAlbum';
import { waitForCommittedTurn } from './helpers/gameLayout';
import { clock, cmd, configure, mockSystemModel, nextTurn, stages, state } from './helpers/systemFlow';
import { expect, test } from './helpers/test';

for (const mode of ['harem', 'pureLove'] as const) {
  test(`${mode === 'harem' ? '后宫' : '纯爱'}：无效妊娠和合法关系同批返回，正文及关系仍能结算和恢复`, async ({ page }) => {
    const original = partnerAlbum({ empty: true });
    original.relationshipMode = mode;
    if (mode === 'harem') delete original.pureLove;
    const { identityKey } = original.npc.partner;
    const target = { npcId: 'partner', identityKey, segmentId: 'new-partner' };
    const join = { op: 'join', npcId: 'partner', identityKey, to: 100, reason: '双方决定共同生活' };
    const establish = { ...target, op: 'establish', status: 'dating', mutual: true };
    const recordTarget = mode === 'harem' ? { npcId: 'partner', reason: '档案变更' } : target;
    const value = { visibility: 'player_known' };
    const narrative = '上午九点过了一分钟，两人在档案馆门口谈完话，决定今后以恋人的身份相处。';
    const reply = await mockSystemModel(page, {
      narrative: () => narrative,
      contacts: () => ['partner'],
      entities: () => [
        cmd('npc[partner].relationshipText', '恋人'),
        cmd(`${mode}.changes`, [
          mode === 'harem' ? join : establish,
          { ...recordTarget, op: 'pregnancy', value: { ...value, status: 'unsupported' } },
          { ...recordTarget, op: 'pregnancy', value: { ...value, status: 'confirmed', confirmedAt: '2099-11-08T09:02:00+08:00' } },
        ]),
      ],
      scene: () => [cmd('worldClock', clock(1)), cmd('protagonist.emotionText', '踏实')],
    });
    await configure(page, 'day');
    const draft = createTurnDraft(original.saveId, original.revision, 'pregnancy-isolation', 'regular', '');
    await page.evaluate(async entry => {
      const path = '/src/services/storage/saveRepository.ts';
      const { SaveRepository } = await import(path);
      const repo = await SaveRepository.open();
      try { await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation); }
      finally { repo.close(); }
    }, { state: original, draft });
    await page.goto('/#game/' + original.saveId);
    await waitForCommittedTurn(page, original.turnNumber);
    await nextTurn(page, original.turnNumber + 1, '和她好好谈谈。');
    expect(reply.calls).toEqual(stages);
    await page.reload();
    await waitForCommittedTurn(page, original.turnNumber + 1);
    await expect(page.getByTestId('story-reader').getByText(narrative, { exact: true })).toBeVisible();
    const saved = await state(page);
    expect(saved.journal.at(-1)?.story.narrative).toBe(narrative);
    expect(saved.npc.partner.relationshipText).toBe('恋人');
    expect(saved.protagonist.emotionText).toBe('踏实');
    if (mode === 'harem') {
      expect(saved.harem?.members.partner?.changes.at(-1)?.to).toBe(100);
      expect(saved.harem?.members.partner?.pregnancy).toBeUndefined();
    } else {
      expect(saved.pureLove?.segments[target.segmentId]?.status).toBe('dating');
      expect(saved.pureLove?.segments[target.segmentId]?.pregnancy).toBeUndefined();
    }
  });
}
