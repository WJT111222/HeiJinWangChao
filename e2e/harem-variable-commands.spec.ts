import { createTurnDraft } from '../src/domain/drafts';
import { npc } from '../src/tests/fixtures/game';
import { partnerAlbum } from '../src/tests/fixtures/partnerAlbum';
import { waitForCommittedTurn } from './helpers/gameLayout';
import { openArchive } from './helpers/mobileArchives';
import { clock, cmd, configure, mockSystemModel, nextTurn, stages, state } from './helpers/systemFlow';
import { expect, test } from './helpers/test';

test('现场阶段补登两名已有成员，刷新后后宫保留地位与来源', { tag: '@core' }, async ({ page }, info) => {
  const initial = partnerAlbum({ empty: true });
  initial.relationshipMode = 'harem';
  delete initial.pureLove;
  initial.npc.companion = { ...npc('companion'), age: 28, gender: 'female', name: '林澄', affinity: 0, locationId: 'school' };
  initial.npc.partner.gender = 'female';
  initial.initialCompanionId = 'companion';
  const narrative = '上午九点过了一分钟。林舟在窗边翻阅手边的工作笔记。';
  const reply = await mockSystemModel(page, {
    narrative: () => narrative,
    scene: () => [
      cmd('worldClock', clock(1)),
      'push harem.members = {"npcId":"companion","identityKey":"identity-companion","statusValue":100}',
      cmd('harem.changes', [
        { op: 'join', npcId: 'partner', identityKey: initial.npc.partner.identityKey, to: 92, reason: '玩家要求登记' },
        { op: 'join', npcId: 'missing', identityKey: 'nonexistent', to: 99, reason: '无效引用' },
      ]),
      cmd('npc[companion].statusValue', 96),
      cmd('protagonist.emotionText', '平静地整理资料'),
    ],
  });
  await configure(page, 'day');
  const draft = createTurnDraft(initial.saveId, initial.revision, 'harem-backfill', 'regular', '');
  await page.evaluate(async entry => {
    const { SaveRepository } = await import('/src/services/storage/saveRepository.ts' as string);
    const repo = await SaveRepository.open();
    try { await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation); }
    finally { repo.close(); }
  }, { state: initial, draft });
  await page.goto('/#game/' + initial.saveId);
  await waitForCommittedTurn(page, initial.turnNumber);
  await nextTurn(page, initial.turnNumber + 1, '把林澄和沈知微登记为后宫成员，林澄的最终地位为96，沈知微为92。');
  const saved = await state(page);
  expect(Object.keys(saved.harem?.members ?? {}).sort()).toEqual(['companion', 'partner']);
  expect(saved.harem?.members.companion.changes.map(row => [row.from, row.to])).toEqual([[null, 100], [100, 96]]);
  expect(saved.harem?.members.partner.changes.map(row => [row.from, row.to])).toEqual([[null, 92]]);
  expect(saved.npc).toEqual(initial.npc);
  expect(saved.protagonist.emotionText).toBe('平静地整理资料');
  expect(saved.journal.at(-1)?.story.narrative).toBe(narrative);
  await page.reload();
  const panel = await openArchive(page, '后宫');
  await expect(page.getByText(/^无法读取此存档/u)).toHaveCount(0);
  await expect(panel.locator('.household-card')).toHaveCount(2);
  await expect(panel.locator('.household-card').filter({ hasText: '林澄' })).toContainText('96 分');
  await expect(panel.locator('.household-card').filter({ hasText: '沈知微' })).toContainText('92 分');
  const restored = await state(page);
  expect(restored.harem).toEqual(saved.harem);
  expect(restored.appliedCommands).toEqual(saved.appliedCommands);
  expect(reply.calls).toEqual(stages);
  if (process.env.HAREM_SCREENSHOTS) await panel.screenshot({ path: info.outputPath('harem-settled.png'), scale:'css' });
});
