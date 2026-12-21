import type { Page } from '@playwright/test';
import { settingsCategory } from './helpers/aiSettings';
import { openPaperSettings } from './helpers/mobileArchives';
import { expect, test } from './helpers/test';

async function seed(page: Page) {
  await page.goto('/');
  await page.evaluate(async () => {
    const paths = [
      '/src/services/storage/saveRepository.ts', '/src/tests/fixtures/world.ts', '/src/tests/fixtures/turn.ts',
      '/src/services/ai/configuration.ts', '/src/services/ai/credentials.ts', '/src/ui/settings/model.ts',
    ];
    const [{ SaveRepository }, { worldState }, { completeDraft }, { defaultAiConfig, newChannel, saveAiConfig },
      { CredentialVault }, { defaultSettings, settingsKey }] = await Promise.all(paths.map(path => import(path)));
    const settings = defaultSettings();
    settings.prompts.minNarrativeChars = 5;
    settings.prompts.actionOptions = false;
    Object.assign(settings.runtime, { useEntityStage: false, useVariableStage: false, useWorldStage: false, streamStory: false });
    for (const summary of Object.values(settings.memory.summaries) as { automatic: boolean }[]) summary.automatic = false;
    delete settings.actionSendShortcut; // 保存此设置上线前的格式。
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    const config = defaultAiConfig();
    const channel = newChannel();
    channel.baseUrl = 'https://action-shortcut.mock.invalid/v1';
    config.channels = [channel];
    config.routes.story = { channelId: channel.id, modelId: 'story' };
    saveAiConfig(localStorage, config);
    new CredentialVault(sessionStorage, localStorage).set(channel.id, 'mock-action-shortcut-key');
    const repo = await SaveRepository.open();
    try {
      await repo.create(worldState());
      await repo.commitTurn({ draft: await completeDraft(repo), nextAction: '', useVariableStage: true, useWorldStage: true });
    } finally {
      repo.close();
    }
  });
  await page.goto('/#game/save-a');
  await page.reload();
}

test('主线发送方式即时生效并持久化，中文选词和生成期间的快捷键不会误发送', { tag: '@core' }, async ({ page, isMobile }) => {
  const actions: string[] = [];
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  await page.route('https://action-shortcut.mock.invalid/**', async route => {
    const body = route.request().postDataJSON() as { messages: { content: string }[] };
    const messages = body.messages.map(row => row.content).join('\n');
    const context = messages.match(/<GAME_CONTEXT>\n([\s\S]*?)\n<\/GAME_CONTEXT>/u);
    if (!context) throw new Error('missing game context');
    actions.push(JSON.parse(context[1]).PLAYER_ACTION);
    const number = actions.length;
    if (number === 2) await hold;
    await route.fulfill({ json: { choices: [{ message: { content:
      `<正文>第 ${number} 次，主角走到渡口查看河面。</正文><短期记忆>主角在渡口观察河面。</短期记忆><变量规划>[]</变量规划>`,
    }, finish_reason: 'stop' }] } });
  });
  await seed(page);
  const input = page.getByRole('textbox', { name: '你的行动', exact: true });
  const send = page.getByRole('button', { name: '发送', exact: true });
  const reader = page.getByTestId('story-reader');
  const shortcut = page.locator('.composer-footer .kbd');
  const waitForTurn = async (number: number) => {
    await expect(reader).toContainText(`第 ${number} 次，主角走到渡口查看河面。`);
    await expect(page.locator('.composer-workflow-action')).toHaveAttribute('data-kind', 'idle');
  };

  if (isMobile) {
    await expect(shortcut).toHaveCount(0);
    await expect(input).not.toHaveAttribute('aria-describedby', /action-send-shortcut/);
  } else {
    await expect(shortcut).toBeVisible();
    await expect(shortcut).toContainText('Ctrl + Enter');
    await expect(input).toHaveAttribute('aria-describedby', /action-send-shortcut/);
    const buttonBox = (await send.boundingBox())!;
    expect((await shortcut.boundingBox())!.y).toBeGreaterThanOrEqual(buttonBox.y + buttonBox.height - 1);
  }
  await input.fill('走向渡口');
  await input.press('Enter');
  await expect(input).toHaveValue('走向渡口\n');
  await page.keyboard.insertText('查看水位');
  await reader.press('Control+Enter');
  await expect(input).toHaveValue('走向渡口\n查看水位');
  expect(actions).toEqual([]);
  await input.press('Control+Enter');
  await waitForTurn(1);
  expect(actions).toEqual(['走向渡口\n查看水位']);

  const panel = await openPaperSettings(page);
  await settingsCategory(page, '发送方式');
  const modes = panel.getByRole('radiogroup', { name: '发送方式' });
  await expect(modes.getByRole('radio', { name: /^Ctrl \+ Enter 发送/u })).toBeChecked();
  await modes.getByRole('radio', { name: /^Enter 发送/u }).check();
  await expect(panel.getByText('发送方式已保存。', { exact: true })).toBeVisible();
  await settingsCategory(page, '正文与风格');
  await panel.getByRole('button', { name: '编辑玩家长期指令', exact: true }).click();
  const instructions = page.getByRole('textbox', { name: '长期指令内容' });
  await instructions.fill('保留段落');
  await instructions.press('Enter');
  await expect(instructions).toHaveValue('保留段落\n');
  await page.getByRole('button', { name: '关闭玩家长期指令', exact: true }).click();
  await panel.getByRole('button', { name: '关闭资料界面', exact: true }).click();
  if (isMobile) await expect(shortcut).toHaveCount(0);
  else await expect(shortcut).toHaveText('Enter 发送');
  await page.reload();
  if (isMobile) await expect(shortcut).toHaveCount(0);
  else await expect(shortcut).toHaveText('Enter 发送');

  await input.fill('   ');
  await input.press('Enter');
  await expect(send).toBeDisabled();
  expect(actions).toHaveLength(1);

  const ime = await page.context().newCDPSession(page);
  await input.fill('');
  await input.focus();
  await ime.send('Input.imeSetComposition', { text: 'kan', selectionStart: 3, selectionEnd: 3 });
  await expect(input).toHaveValue('kan');
  // 组字期间，Enter 留给选词，即使 keydown 没有携带 isComposing。
  const confirmationAllowed = await input.evaluate(element => element.dispatchEvent(new KeyboardEvent('keydown', {
    key: 'Enter', bubbles: true, cancelable: true, isComposing: false,
  })));
  expect(confirmationAllowed).toBe(true);
  await ime.send('Input.insertText', { text: '看' });
  await expect(input).toHaveValue('看');
  await ime.detach();
  await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
  // Safari 等浏览器可能先派发 compositionend，再派发带 229 的确认键。
  const legacyConfirmationAllowed = await input.evaluate(element => element.dispatchEvent(new KeyboardEvent('keydown', {
    key: 'Enter', bubbles: true, cancelable: true, keyCode: 229,
  })));
  expect(legacyConfirmationAllowed).toBe(true);
  expect(actions).toHaveLength(1);

  await input.press('Shift+Enter');
  await page.keyboard.insertText('观察船只');
  await expect(input).toHaveValue('看\n观察船只');
  await input.dispatchEvent('keydown', { key: 'Enter', repeat: true });
  expect(actions).toHaveLength(1);
  try {
    await input.press('Enter');
    await expect.poll(() => actions.slice()).toEqual(['走向渡口\n查看水位', '看\n观察船只']);
    await expect(send).toBeDisabled();
    await input.fill('等待回合结束');
    await input.press('Enter');
    await input.press('Control+Enter');
    await input.press('Meta+Enter');
    await expect(input).toHaveValue('等待回合结束');
    expect(actions).toHaveLength(2);
  } finally {
    release();
  }
  await waitForTurn(2);
  await input.press('Meta+Enter');
  await waitForTurn(3);
  await input.fill('继续沿河走');
  await input.press('Control+Enter');
  await waitForTurn(4);
  expect(actions).toEqual(['走向渡口\n查看水位', '看\n观察船只', '等待回合结束', '继续沿河走']);
});
