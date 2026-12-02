import { expect, test } from './helpers/test';
import { openNpcRoster, selectNpc } from './helpers/npcRoster';

test('灵偶的正式人物档从备份恢复后保留专属标记与人物图库', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const paths = ['/src/tests/fixtures/game.ts', '/src/domain/systemFlow/templates.ts', '/src/domain/systemFlow/doll.ts',
      '/src/services/storage/saveRepository.ts', '/src/services/images/config.ts', '/src/services/images/model.ts'];
    const [{ game }, { createSystemConfig, initializeSystem }, { initializeSystemDoll, systemDollId },
      { SaveRepository }, { config, saveConfig }, { targetFor }] = await Promise.all(paths.map(path => import(path)));
    const state = game('doll-images');
    state.system = initializeSystem(createSystemConfig('doll'));
    state.system.specialFeatures.doll.name = '映雪';
    initializeSystemDoll(state);
    const target = targetFor(state, 'npc', systemDollId(state));
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 16;
    const data = canvas.toDataURL('image/png').split(',')[1];
    const entry = { state, images: {
      saveId: state.saveId, createdAt: state.createdAt, anchors: [],
      pictures: [{ id: 'portrait', target, slot: 'bust', current: true, created: state.createdAt,
        mime: 'image/png', bytes: atob(data).length }],
      files: [{ id: 'portrait', data }],
    } };
    const repository = await SaveRepository.open();
    try { await repository.importBackup(entry, (await repository.compareBackup(entry)).confirmation); }
    finally { repository.close(); }
    await saveConfig(config(), { ...config(), enabled: true });
  });
  await page.goto('/?restored-doll-gallery#game/doll-images');
  await page.getByRole('button', { name: '打开系统面板' }).waitFor();
  const roster = await openNpcRoster(page);
  await expect(roster.getByRole('button', { name: '查看人物：映雪' })).toHaveAccessibleDescription('灵偶 · 仅你可见');
  const detail = await selectNpc(page, '映雪');
  await expect(detail).toContainText('灵偶 · 仅你可见');
  await detail.getByRole('button', { name: 'NPC图片', exact: true }).click();
  const gallery = page.getByRole('dialog', { name: '映雪 · 图片', exact: true });
  await expect(gallery).toBeVisible();
  await gallery.getByLabel('图片用途').selectOption('bust');
  await expect(gallery.getByRole('link', { name: '导出图片' })).toBeVisible();
});
