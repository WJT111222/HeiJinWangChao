import { expect, test } from './helpers/test';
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
    s.turnNumber = 1;
    s.revision = 1;
    s.npc['npc-a'] = {
      ...npc(),
      id: 'npc-a',
      name: '沈宁',
      aliases: ['阿宁'],
      onScene: true,
      phoneContact: { status: 'known' },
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

test('无需开启文生图即可上传、裁切、恢复并删除当前存档 NPC 头像，且同步显示在档案、对话与手机中', async ({
  page,
  isMobile,
}) => {
  test.setTimeout(90_000);
  const rectPngBase64 = await seedSave(page, isMobile);

  await expect(page.locator('.image-entry')).toHaveCount(0);

  const npcDialog = await openArchive(page, 'NPC');
  await npcDialog.getByRole('button', { name: '查看人物：沈宁', exact: true }).click();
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
  await expect(npcDialog.locator('.illustrated-person .thumb-avatar img')).toBeVisible();
  if (isMobile) {
    await npcDialog.getByRole('button', { name: '关闭资料界面', exact: true }).click();
  } else {
    await page.keyboard.press('Escape');
  }

  // Story dialogue bubble displays the uploaded NPC avatar.
  const storyAvatarImg = page.locator('.story-dialogue .story-avatar .thumb-avatar img');
  await expect(storyAvatarImg).toBeVisible();

  // Phone private chat row displays the uploaded NPC avatar and stays clickable without nested buttons.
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

  // Persists across reload and exports in save backup.
  await page.goto('/#game/save-avatar');
  await page.reload();
  await expect(page.getByTestId('story-reader')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.story-dialogue .story-avatar .thumb-avatar img')).toBeVisible();
  const backupCheck = await page.evaluate(async () => {
    const repoPath = '/src/services/storage/saveRepository.ts';
    const { SaveRepository } = await import(repoPath);
    const repo = await SaveRepository.open();
    try {
      const [backup] = await repo.exportBackup(['save-avatar']);
      return {
        count: backup.images?.files.length ?? 0,
        source: backup.images?.pictures[0]?.source,
      };
    } finally {
      repo.close();
    }
  });
  expect(backupCheck).toEqual({ count: 1, source: 'upload' });

  // Recovery path: revert to default text avatar, re-select from history, then delete permanently.
  const reopenedNpc = await openArchive(page, 'NPC');
  await reopenedNpc.getByRole('button', { name: '查看人物：沈宁', exact: true }).click();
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
  }
  await expect(page.locator('.story-dialogue .story-avatar .thumb-avatar img')).toHaveCount(0);
});
