import { expect, test } from './helpers/test';
import { openSettings } from './helpers/gameLayout';
import { openArchive } from './helpers/mobileArchives';
import type { Page } from '@playwright/test';

async function seedSave(page: Page, mobile: boolean) {
  await page.goto('/');
  const rectPngBase64 = await page.evaluate(async (mobile) => {
    const [
      { SaveRepository },
      { game, npc },
      { defaultSettings, settingsKey },
      { recordPhone },
    ] = await Promise.all(
      [
        '/src/services/storage/saveRepository.ts',
        '/src/tests/fixtures/game.ts',
        '/src/ui/settings/model.ts',
        '/src/domain/phone.ts',
      ].map((p) => import(p)),
    );
    const s = game('save-avatar');
    s.title = '头像验收';
    s.openingTimePending = undefined;
    s.openingInitializationPending = undefined;
    s.turnNumber = 3;
    s.revision = 3;
    s.npc['npc-a'] = {
      ...npc('npc-a'),
      id: 'npc-a',
      name: '沈宁',
      aliases: ['阿宁'],
      onScene: false,
      phoneContact: { status: 'known' },
    };
    // Same-name NPC who is currently onScene=true, testing that historical chapters never follow current onScene.
    s.npc['npc-b'] = {
      ...npc('npc-b'),
      id: 'npc-b',
      name: '沈宁',
      aliases: [],
      onScene: true,
    };
    recordPhone(
      s,
      'npc-a',
      { messageId: 'm-1', medium: 'text', sender: 'npc', text: '到路口给我发消息。' },
      'turn-1',
      true,
    );
    s.journal = [
      {
        turnId: 'turn-1',
        revision: 1,
        relatedActorRefs: [{ kind: 'npc', id: 'npc-a' }],
        scene: { worldClock: s.worldClock, locationId: 'chongqing' },
        story: {
          turnKind: 'opening',
          narrative: '【沈宁】“到路口记得给我发消息。”\n【旁白】江风吹过站台。',
          summary: '在路口告别。',
          variableGuide: [],
        },
      },
      {
        turnId: 'turn-2',
        revision: 2,
        relatedActorRefs: [{ kind: 'npc', id: 'npc-b' }],
        scene: { worldClock: s.worldClock, locationId: 'chongqing' },
        story: {
          turnKind: 'regular',
          narrative: '【沈宁】“我是后来刚认识的同名同事。”',
          summary: '遇见同名同事。',
          variableGuide: [],
        },
      },
      {
        turnId: 'turn-3',
        revision: 3,
        relatedActorRefs: [],
        scene: { worldClock: s.worldClock, locationId: 'chongqing' },
        story: {
          turnKind: 'regular',
          narrative: '【沈宁】“身份未绑定时回退文字头像。”',
          summary: '未绑定人物回合。',
          variableGuide: [],
        },
      },
    ];
    const repo = await SaveRepository.open();
    try {
      await repo.importBackup({ state: s }, (await repo.compareBackup({ state: s })).confirmation);
    } finally {
      repo.close();
    }
    const settings = defaultSettings();
    settings.display.appearance = mobile ? 'day' : 'night';
    localStorage.setItem(settingsKey, JSON.stringify(settings));

    const canvas = document.createElement('canvas');
    canvas.width = 96;
    canvas.height = 48;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#c9a961';
    ctx.fillRect(0, 0, 96, 48);
    return canvas.toDataURL('image/png').split(',')[1];
  }, mobile);

  await page.goto('/#game/save-avatar');
  await page.reload();
  await expect(page.getByTestId('story-reader')).toBeVisible({ timeout: 20_000 });
  return rectPngBase64;
}

test('无需开启文生图即可管理当前存档 NPC 头像、独立调整图片备份选项，且历史对白不因同名或在场状态串用', async ({
  page,
  isMobile,
}) => {
  test.setTimeout(90_000);
  const rectPngBase64 = await seedSave(page, isMobile);

  await expect(page.locator('.image-entry')).toHaveCount(0);

  const npcDialog = await openArchive(page, 'NPC');
  await npcDialog.locator('[data-npc-id="npc-a"]').click();
  await expect(npcDialog.locator('.image-entry')).toHaveCount(0);
  await npcDialog.getByRole('button', { name: '自定义头像', exact: true }).click();

  const avatarDialog = page.getByRole('dialog', { name: '沈宁 · 头像', exact: true });
  await expect(avatarDialog).toBeVisible();

  // Failure path: invalid format shows clear alert and preserves text avatar fallback.
  await avatarDialog.getByLabel('上传本地头像').setInputFiles({
    name: 'bad.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
  });
  await expect(avatarDialog.getByRole('alert')).toContainText('PNG');

  // Normal path: upload non-square PNG -> auto-cropped to 1:1 square.
  await avatarDialog.getByLabel('上传本地头像').setInputFiles({
    name: 'shenning.png',
    mimeType: 'image/png',
    buffer: Buffer.from(rectPngBase64, 'base64'),
  });
  await expect(avatarDialog.getByText('当前使用自定义头像')).toBeVisible();
  await expect(avatarDialog.locator('.image-record')).toHaveCount(1);
  const previewImg = avatarDialog.locator('.npc-avatar-preview img');
  await expect(previewImg).toBeVisible();
  const dims = await previewImg.evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight]);
  expect(dims[0]).toBeGreaterThan(0);
  expect(dims[0]).toBe(dims[1]);

  await page.keyboard.press('Escape');
  await expect(npcDialog.getByRole('button', { name: '更换头像', exact: true })).toBeVisible();
  if (isMobile) {
    await npcDialog.getByRole('button', { name: '← 返回人物名录', exact: true }).click();
  }
  await expect(npcDialog.locator('.illustrated-person .thumb-avatar img')).toHaveCount(1);
  if (isMobile) {
    await npcDialog.getByRole('button', { name: '关闭资料界面', exact: true }).click();
  } else {
    await page.keyboard.press('Escape');
  }

  // Historical chapters match by reliable turn identity (turn-1 -> npc-a even though onScene=false),
  // while turn-2 (npc-b) and turn-3 (ambiguous unlinked) stay on default letter avatars.
  const settledEntries = page.locator('.settled-story-content');
  await settledEntries.nth(0).scrollIntoViewIfNeeded();
  await expect(settledEntries.nth(0).locator('.story-dialogue .story-avatar .thumb-avatar img')).toBeVisible();
  await settledEntries.nth(1).scrollIntoViewIfNeeded();
  await expect(settledEntries.nth(1).locator('.story-dialogue .story-avatar .thumb-avatar img')).toHaveCount(0);
  await settledEntries.nth(2).scrollIntoViewIfNeeded();
  await expect(settledEntries.nth(2).locator('.story-dialogue .story-avatar .thumb-avatar img')).toHaveCount(0);

  // Phone private chat row displays npc-a's uploaded avatar and stays clickable without nested buttons.
  await page.locator('[data-phone-entry]:visible').click();
  const phone = page.getByRole('dialog', { name: '林舟的手机 · 游戏内' });
  await expect(phone).toBeVisible();
  const unlock = phone.getByRole('button', { name: '点按进入', exact: true });
  if (await unlock.isVisible()) await unlock.click();
  await phone.getByRole('button', { name: /^信息/ }).click();
  const chatRow = phone.locator('.ph-chat-row', { hasText: '沈宁' });
  await expect(chatRow.locator('.ph-avatar img')).toBeVisible();
  await chatRow.click();
  await expect(phone.getByText('到路口给我发消息。')).toBeVisible();
  await page.keyboard.press('Escape');

  // Image backup option is independent from AI text-to-image toggle and persists immediately when AI is OFF.
  await openSettings(page);
  await page.getByRole('button', { name: '文生图', exact: true }).click();
  await expect(page.getByLabel('启用文生图')).not.toBeChecked();
  await expect(page.getByRole('combobox', { name: '图片模型', exact: true })).toHaveCount(0);
  const includeImagesBox = page.getByLabel('普通存档备份包含图片（取消可导出轻量备份）');
  await expect(includeImagesBox).toBeVisible();
  await expect(includeImagesBox).toBeChecked();
  await includeImagesBox.uncheck();
  await expect(page.getByText('设置已保存')).toBeVisible();
  await page.keyboard.press('Escape');

  // Lightweight backup honors includeImages=false while keeping AI off; re-enabling includes avatar again.
  const lightCheck = await page.evaluate(async () => {
    const cfgPath = '/src/services/images/config.ts';
    const repoPath = '/src/services/storage/saveRepository.ts';
    const [{ config }, { SaveRepository }] = await Promise.all([import(cfgPath), import(repoPath)]);
    const repo = await SaveRepository.open();
    try {
      const [light] = await repo.exportBackup(['save-avatar'], config().includeImages);
      return { includeImages: config().includeImages, enabled: config().enabled, hasImages: Boolean(light.images) };
    } finally {
      repo.close();
    }
  });
  expect(lightCheck).toEqual({ includeImages: false, enabled: false, hasImages: false });

  await openSettings(page);
  await page.getByRole('button', { name: '文生图', exact: true }).click();
  await expect(page.getByLabel('普通存档备份包含图片（取消可导出轻量备份）')).not.toBeChecked();
  await page.getByLabel('普通存档备份包含图片（取消可导出轻量备份）').check();
  await expect(page.getByText('设置已保存')).toBeVisible();
  await page.keyboard.press('Escape');

  // Mixed-source backup round-trip: self-compare, direct exported object overwrite, file serialization overwrite, and browser reload recovery.
  await page.goto('/#game/save-avatar');
  await page.reload();
  await expect(page.getByTestId('story-reader')).toBeVisible({ timeout: 20_000 });
  await settledEntries.nth(0).scrollIntoViewIfNeeded();
  await expect(settledEntries.nth(0).locator('.story-dialogue .story-avatar .thumb-avatar img')).toBeVisible();
  const backupCheck = await page.evaluate(async (pngBase64) => {
    const cfgPath = '/src/services/images/config.ts';
    const repoPath = '/src/services/storage/saveRepository.ts';
    const backupPath = '/src/services/storage/backup.ts';
    const modelPath = '/src/services/images/model.ts';
    const rasterPath = '/src/services/images/raster.ts';
    const [{ config }, { SaveRepository }, { serializeBackup, readBackupFile }, { targetFor }, { decode }] =
      await Promise.all([
        import(cfgPath),
        import(repoPath),
        import(backupPath),
        import(modelPath),
        import(rasterPath),
      ]);
    const repo = await SaveRepository.open();
    try {
      const { state, instance } = await repo.loadGame('save-avatar');
      const scope = { saveId: state.saveId, createdAt: state.createdAt, instance };
      const rawBytes = decode(pngBase64);
      const playerTarget = targetFor(state, 'player', state.protagonist.id)!;
      const storyTarget = targetFor(state, 'story', 'turn-1')!;
      const placeTarget = targetFor(state, 'place', 'chongqing')!;

      // Add manual upload (player bust), AI generated (story illustration), and legacy unknown-source (place location)
      await repo.images.save(scope, playerTarget, 'bust', rawBytes, undefined, undefined, 'upload');
      const aiJob = {
        id: 'e2e-story-job',
        saveId: state.saveId,
        target: storyTarget,
        slot: 'illustration',
        phase: '等待',
        message: '',
        time: 1,
        automatic: false,
        scope,
      };
      await repo.images.enqueue(aiJob);
      await repo.images.phase(aiJob, '图片保存');
      await repo.images.save(scope, storyTarget, 'illustration', rawBytes, undefined, aiJob);
      await repo.images.save(scope, placeTarget, 'location', rawBytes);

      const [backup] = await repo.exportBackup(['save-avatar'], config().includeImages);
      const selfCompareBefore = (await repo.compareBackup(backup)).kind;

      // Modify local images, then overwrite-import directly using the exported BackupEntry object
      const currentPics = (await repo.images.read('save-avatar')).library.pictures;
      const npcAvatarId = currentPics.find((p: { target: { kind: string } }) => p.target.kind === 'npc')!.id;
      await repo.images.edit(scope, npcAvatarId, 'clear');
      const diffCompare = await repo.compareBackup(backup);
      await repo.importBackup(backup, diffCompare.confirmation, { overwrite: true });
      const selfCompareAfterDirect = (await repo.compareBackup(backup)).kind;

      // Modify again, then overwrite-import from serialized .heijin.json file
      const serialized = await serializeBackup([backup], 'heijinwangchao');
      const afterDirectLoad = await repo.loadGame('save-avatar');
      await repo.images.edit(
        { saveId: state.saveId, createdAt: state.createdAt, instance: afterDirectLoad.instance },
        npcAvatarId,
        'delete',
      );
      const parsed = await readBackupFile(
        new File([serialized], 'avatar.heijin.json', { type: 'application/json' }),
      );
      const entry = parsed.entries[0];
      if (!entry.ok) throw new Error(entry.code);
      const fileCompare = await repo.compareBackup(entry);
      await repo.importBackup(entry, fileCompare.confirmation, { overwrite: true });

      return {
        count: backup.images?.files.length ?? 0,
        allStrippedInExport: backup.images?.pictures.every((p: Record<string, unknown>) => !Object.hasOwn(p, 'source')) ?? false,
        imageSourcesCount: Object.keys(backup.imageSources ?? {}).length,
        selfCompareBefore,
        diffKind: diffCompare.kind,
        selfCompareAfterDirect,
        checksum: parsed.checksum,
        fileCompareKind: fileCompare.kind,
      };
    } finally {
      repo.close();
    }
  }, rectPngBase64);
  expect(backupCheck).toEqual({
    count: 4,
    allStrippedInExport: true,
    imageSourcesCount: 3,
    selfCompareBefore: 'same',
    diffKind: 'overwrite',
    selfCompareAfterDirect: 'same',
    checksum: 'valid',
    fileCompareKind: 'overwrite',
  });

  // Reload browser after file overwrite import and verify both rendered avatar (with AI disabled) and all 4 stored source states.
  await page.reload();
  await expect(page.getByTestId('story-reader')).toBeVisible({ timeout: 20_000 });
  await settledEntries.nth(0).scrollIntoViewIfNeeded();
  await expect(settledEntries.nth(0).locator('.story-dialogue .story-avatar .thumb-avatar img')).toBeVisible();
  const reloadedSources = await page.evaluate(async () => {
    const repoPath = '/src/services/storage/saveRepository.ts';
    const { SaveRepository } = await import(repoPath);
    const repo = await SaveRepository.open();
    try {
      const { library } = await repo.images.read('save-avatar');
      return library.pictures.map((p: { target: { kind: string }; slot: string; source?: string }) => ({
        kind: p.target.kind,
        slot: p.slot,
        hasSource: Object.hasOwn(p, 'source'),
        source: p.source ?? null,
      }));
    } finally {
      repo.close();
    }
  });
  expect(reloadedSources).toEqual([
    { kind: 'npc', slot: 'avatar', hasSource: true, source: 'upload' },
    { kind: 'player', slot: 'bust', hasSource: true, source: 'upload' },
    { kind: 'story', slot: 'illustration', hasSource: true, source: 'generated' },
    { kind: 'place', slot: 'location', hasSource: false, source: null },
  ]);

  // Recovery path: revert to default text avatar, re-select from history, then delete permanently.
  const reopenedNpc = await openArchive(page, 'NPC');
  await reopenedNpc.locator('[data-npc-id="npc-a"]').click();
  await reopenedNpc.getByRole('button', { name: '更换头像', exact: true }).click();
  const reopenedAvatar = page.getByRole('dialog', { name: '沈宁 · 头像', exact: true });
  await reopenedAvatar.getByRole('button', { name: '恢复默认头像', exact: true }).click();
  await expect(reopenedAvatar.getByText('当前使用默认文字头像')).toBeVisible();
  await expect(reopenedAvatar.locator('.image-record')).toHaveCount(1);

  await reopenedAvatar.getByRole('button', { name: '选为当前', exact: true }).click();
  await expect(reopenedAvatar.getByText('当前使用自定义头像')).toBeVisible();

  await reopenedAvatar.getByRole('button', { name: '删除', exact: true }).click();
  await page.getByRole('button', { name: '确认删除图片', exact: true }).click();
  await expect(reopenedAvatar.getByText('还没有为这位人物上传过头像。')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(reopenedNpc.getByRole('button', { name: '自定义头像', exact: true })).toBeVisible();
  if (isMobile) {
    await reopenedNpc.getByRole('button', { name: '关闭资料界面', exact: true }).click();
  } else {
    await page.keyboard.press('Escape');
  }
  await expect(page.locator('.story-dialogue .story-avatar .thumb-avatar img')).toHaveCount(0);
});
