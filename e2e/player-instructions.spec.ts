import { writeFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { expect, test } from './helpers/test';
import { openSettings } from './helpers/gameLayout';
import { replyToModelProbe } from './helpers/modelProbe';

const instructions = '  用具体动作代替重复描写。\n\n保留 {{字面文本}} 和自然的对白。  ';
const openingStory = '<正文>港口的雾散开了，沈砚沿着石阶下到水边。</正文><短期记忆>在港口下到水边。</短期记忆><变量规划>[]</变量规划>';

async function seed(page: Page) {
  await page.goto('/');
  await page.evaluate(async () => {
    const paths = ['/src/services/storage/saveRepository.ts', '/src/tests/fixtures/world.ts', '/src/domain/drafts.ts',
      '/src/ui/settings/model.ts', '/src/services/ai/configuration.ts', '/src/services/ai/credentials.ts'];
    const [{ SaveRepository }, { worldState }, { createTurnDraft }, { defaultSettings, settingsKey },
      { defaultAiConfig, newChannel, saveAiConfig }, { CredentialVault }] = await Promise.all(paths.map(path => import(path)));
    const settings = defaultSettings();
    delete settings.prompts.playerInstructions; // Match the serialized format of older settings documents.
    Object.assign(settings.runtime, { useEntityStage: false, useVariableStage: false, useWorldStage: false, streamStory: false });
    Object.assign(settings.prompts, { minNarrativeChars: 5, actionOptions: false });
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    const config = defaultAiConfig(), channel = newChannel('openai');
    channel.baseUrl = 'https://instructions.mock.invalid/v1';
    config.channels = [channel];
    config.routes.story = { channelId: channel.id, modelId: 'mock-story' };
    saveAiConfig(localStorage, config);
    new CredentialVault(sessionStorage, localStorage).set(channel.id, 'fixture-only');
    const repo = await SaveRepository.open();
    try {
      for (const saveId of ['save-a', 'save-b']) {
        const state = { ...worldState(), saveId };
        await repo.create(state);
        await repo.saveDraft(createTurnDraft(saveId, state.revision, saveId + '-opening', 'opening', '', false, false, false), null);
      }
    } finally { repo.close(); }
  });
  await page.goto('/?fixture=first#game/save-a');
}

async function openWriting(page: Page) {
  await openSettings(page);
  await page.getByRole('button', { name: /正文与风格/u }).click();
  await page.getByRole('button', { name: '编辑玩家长期指令', exact: true }).click();
}

test('行动区和设置共用长期指令，取消及清空由玩家确认，切档后原生开局只发送一次', { tag: '@core' }, async ({ page, context }, info) => {
  const wires: {role: string; content: string}[][] = [];
  await context.route('https://instructions.mock.invalid/**', async route => {
    if (await replyToModelProbe(route)) return;
    wires.push(route.request().postDataJSON().messages);
    await route.fulfill({ json: { choices: [{ message: { content: openingStory }, finish_reason: 'stop' }] } });
  });
  await seed(page);
  const trigger = page.getByRole('button', { name: '长期指令', exact: true });
  const editor = page.getByRole('dialog', { name: '玩家长期指令', exact: true });
  const text = editor.getByRole('textbox', { name: '长期指令内容', exact: true });
  const action = page.getByRole('textbox', { name: '你的行动', exact: true });
  await expect(trigger).toHaveAttribute('data-configured', 'false');
  await action.fill('在港口看一看');
  const actionBefore = await action.boundingBox(), sendBefore = await page.getByRole('button', { name: '发送', exact: true }).boundingBox();
  await trigger.click();
  await expect(text).toHaveValue('');
  await text.fill(instructions);
  await editor.getByRole('button', { name: '保存', exact: true }).click();
  await expect(trigger).toHaveAttribute('data-configured', 'true');
  await expect(action).toHaveValue('在港口看一看');
  expect(await action.boundingBox()).toEqual(actionBefore);
  expect(await page.getByRole('button', { name: '发送', exact: true }).boundingBox()).toEqual(sendBefore);

  await openWriting(page);
  await expect(text).toHaveValue(instructions);
  await editor.getByRole('button', { name: '清空', exact: true }).click();
  await expect(text).toHaveValue('');
  await editor.getByRole('button', { name: '取消', exact: true }).click();
  await page.getByRole('button', { name: '编辑玩家长期指令', exact: true }).click();
  await expect(text).toHaveValue(instructions);
  await text.fill(instructions + '\n继续保留段落。');
  await editor.getByRole('button', { name: '保存', exact: true }).click();
  const saved = instructions + '\n继续保留段落。';

  await page.goto('/?fixture=second#game/save-b');
  await trigger.click();
  await expect(text).toHaveValue(saved);
  expect(wires).toHaveLength(0);
  await editor.getByRole('button', { name: '关闭玩家长期指令', exact: true }).click();
  await page.getByRole('button', { name: '生成开局正文', exact: true }).click();
  await expect(page.getByTestId('story-reader')).toContainText('沈砚沿着石阶下到水边');
  expect(wires).toHaveLength(1);
  const sent = wires[0].filter(message => message.content.startsWith('【玩家长期指令】'));
  expect(sent).toEqual([{ role: 'user', content: expect.stringContaining('\n\n' + saved + '\n\n【玩家长期指令结束】') }]);
  expect(wires[0].at(-1)).toEqual(sent[0]);
  expect(JSON.stringify(wires)).not.toContain('例如：正文结尾自然收束');
  expect(JSON.stringify(wires[0].filter(message => message !== sent[0]))).not.toContain('playerInstructions');
  const inspected = await page.evaluate(async () => {
    const path = '/src/services/ai/inspection.ts';
    const { requestInspections } = await import(path);
    return requestInspections.getSnapshot().find((record: { stage: string }) => record.stage === 'story')?.messages.at(-1);
  });
  expect(inspected).toEqual(sent[0]);
  const wirePath = info.outputPath('native-opening-wire.json');
  await writeFile(wirePath, JSON.stringify(sent[0], null, 2) + '\n');
  await info.attach('原生开局实际请求中的独立消息', { contentType: 'application/json', path: wirePath });

  await trigger.click();
  await editor.getByRole('button', { name: '清空', exact: true }).click();
  await editor.getByRole('button', { name: '保存', exact: true }).click();
  await expect(trigger).toHaveAttribute('data-configured', 'false');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('heijin.settings.v1')!).prompts.playerInstructions)).toBe('');
  await trigger.click();
  await expect(text).toHaveValue('');
  expect(wires).toHaveLength(1);
});

test('日夜编辑器与跨标签同步', async ({ page, context, isMobile }, info) => {
  await seed(page);
  const other = await context.newPage();
  await other.goto('/#game/save-b');
  const trigger = page.getByRole('button', { name: '长期指令', exact: true });
  const otherTrigger = other.getByRole('button', { name: '长期指令', exact: true });
  await expect(otherTrigger).toHaveAttribute('data-configured', 'false');
  const editor = page.getByRole('dialog', { name: '玩家长期指令', exact: true });
  const text = editor.getByRole('textbox', { name: '长期指令内容', exact: true });
  for (const appearance of ['night', 'day'] as const) {
    await page.evaluate(appearance => {
      const key = 'heijin.settings.v1';
      const settings = JSON.parse(localStorage.getItem(key)!);
      settings.display.appearance = appearance;
      localStorage.setItem(key, JSON.stringify(settings));
    }, appearance);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-appearance', appearance);
    await trigger.click();
    if (isMobile) await expect(editor).toHaveClass(/mobile-sheet/u);
    else await expect(editor).not.toHaveClass(/mobile-sheet/u);
    await text.fill(instructions);
    await expect(editor.getByRole('button', { name: '保存', exact: true })).toBeInViewport();
    const screenshot = info.outputPath(appearance + '.png');
    await page.screenshot({ path: screenshot, animations: 'disabled' });
    await info.attach(appearance, { path: screenshot, contentType: 'image/png' });
    if (isMobile) {
      const viewport = page.viewportSize()!;
      await page.setViewportSize({ width: viewport.width, height: 400 });
      await text.fill(instructions.repeat(30));
      await expect(editor.getByRole('button', { name: '保存', exact: true })).toBeInViewport();
      expect(await text.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
      await text.fill(instructions);
      await page.setViewportSize(viewport);
    }
    await editor.getByRole('button', { name: '保存', exact: true }).click();
    await expect(otherTrigger).toHaveAttribute('data-configured', 'true');
    if (!isMobile) {
      const viewport = page.viewportSize()!;
      await page.setViewportSize({ ...viewport, width: 901 });
      await expect(trigger).toBeInViewport();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(901);
      await page.setViewportSize(viewport);
    }
  }
  await otherTrigger.click();
  await expect(other.getByRole('textbox', { name: '长期指令内容', exact: true })).toHaveValue(instructions);
});
