import type { Page } from '@playwright/test';
import { waitForCommittedTurn } from './helpers/gameLayout';
import { replyToModelProbe } from './helpers/modelProbe';
import { expect, test } from './helpers/test';

const assistant = (page: Page) => page.getByRole('dialog', { name: '智能助手', exact: true });
const question = (page: Page) => assistant(page).getByRole('textbox', { name: '向助手提问' });
const answer = (n: number) => `第${n}份假设推演，海岛开设新码头。`;

async function seed(page: Page, home = false) {
  const wires: { model: string; messages: { role: string; content: string }[] }[] = [];
  let replies = 0;
  await page.route('https://chat-isolation.mock.invalid/**', async route => {
    if (await replyToModelProbe(route)) return;
    const body = route.request().postDataJSON();
    wires.push(body);
    const content = body.model === 'mock-assistant' ? answer(++replies) :
      '<正文>渔船驶入渡口，岸边的灯笼映红了河面。</正文><短期记忆>渡口有渔船靠岸。</短期记忆><变量规划>[]</变量规划>';
    await route.fulfill({ json: { choices: [{ message: { content }, finish_reason: 'stop' }] } });
  });
  await page.goto('/');
  await page.evaluate(async () => {
    const paths = [
      '/src/services/storage/saveRepository.ts', '/src/tests/fixtures/world.ts', '/src/tests/fixtures/turn.ts',
      '/src/services/ai/configuration.ts', '/src/services/ai/credentials.ts', '/src/ui/settings/model.ts',
      '/src/domain/drafts.ts',
    ];
    const [{ SaveRepository }, { worldState }, { completeDraft }, { defaultAiConfig, newChannel, saveAiConfig },
      { CredentialVault }, { defaultSettings, settingsKey }, { createTurnDraft }] = await Promise.all(paths.map(path => import(path)));
    const settings = defaultSettings();
    Object.assign(settings.prompts, { minNarrativeChars: 5, actionOptions: false });
    const stages = { useEntityStage: false, useVariableStage: false, useWorldStage: false };
    Object.assign(settings.runtime, stages, { streamStory: false });
    settings.memory.automaticMaintenance = false;
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    const config = defaultAiConfig();
    const channel = { ...newChannel(), baseUrl: 'https://chat-isolation.mock.invalid/v1' };
    config.channels = [channel];
    config.routes.story = { channelId: channel.id, modelId: 'mock-story' };
    config.routes.assistant = { mode: 'independent', channelId: channel.id, modelId: 'mock-assistant' };
    saveAiConfig(localStorage, config);
    new CredentialVault(sessionStorage, localStorage).set(channel.id, 'fixture-assistant-credential');
    const repo = await SaveRepository.open();
    try {
      await repo.create(worldState());
      await repo.commitTurn({ draft: await completeDraft(repo), nextAction: '', ...stages });
      const other = { ...worldState(), saveId: 'save-b' };
      await repo.create(other);
      await repo.saveDraft(createTurnDraft(other.saveId, other.revision, 'opening-b', 'opening', '', false, false, false), null);
    } finally { repo.close(); }
  });
  await page.goto('/?assistant-isolation' + (home ? '' : '#game/save-a'));
  return wires;
}

async function openAssistant(page: Page, mobile: boolean) {
  if (new URL(page.url()).hash.startsWith('#game/')) {
    await page.locator('.game-layout').waitFor();
    if (mobile) await page.getByRole('button', { name: '打开游戏菜单', exact: true }).click();
  }
  await page.getByRole('button', { name: '智能助手', exact: true }).click();
  await expect(question(page)).toBeEditable();
}

async function ask(page: Page, text: string, number: number) {
  await question(page).fill(text);
  await assistant(page).getByRole('button', { name: '发送', exact: true }).click();
  await expect(assistant(page)).toContainText(answer(number));
}

async function closeAssistant(page: Page) {
  await assistant(page).getByRole('button', { name: '关闭智能助手', exact: true }).click();
  await expect(assistant(page)).toBeHidden();
}

async function game(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/services/storage/saveRepository.ts';
    const { SaveRepository } = await import(path);
    const repo = await SaveRepository.open();
    try { return await repo.loadGame('save-a'); }
    finally { repo.close(); }
  });
}

test('未使用助手时只有正文请求，假设推演不修改创作输入、存档或下一回合', async ({ page, isMobile }) => {
  const wires = await seed(page);
  const action = page.getByRole('textbox', { name: '你的行动', exact: true });
  const send = page.getByRole('button', { name: '发送', exact: true });
  await action.fill('走到渡口');
  await send.click();
  await waitForCommittedTurn(page, 2);
  expect(wires.map(item => item.model)).toEqual(['mock-story']);

  const before = await game(page);
  const hypothetical = '假如转行当岛主呢？';
  await action.fill('看看岸边的灯笼');
  await openAssistant(page, isMobile);
  await ask(page, hypothetical, 1);
  await closeAssistant(page);
  await expect(action).toHaveValue('看看岸边的灯笼');
  // 包括正式 journal、各层记忆、NPC 和尚未提交的草稿。
  expect(await game(page)).toEqual(before);
  expect(wires[1].model).toBe('mock-assistant');
  expect(JSON.stringify(wires[1])).toContain(hypothetical);
  expect(JSON.stringify(wires[1])).not.toContain('fixture-assistant-credential');
  expect(JSON.stringify(wires[1])).not.toContain('渔船驶入渡口');

  await send.click();
  await waitForCommittedTurn(page, 3);
  expect(wires.map(item => item.model)).toEqual(['mock-story', 'mock-assistant', 'mock-story']);
  expect(JSON.stringify(wires[2].messages)).toContain('看看岸边的灯笼');
  for (const text of [hypothetical, answer(1)]) {
    expect(JSON.stringify(wires[2])).not.toContain(text);
    expect(JSON.stringify(await game(page))).not.toContain(text);
  }
});

test('首页和两个存档的对话相互独立，刷新后能继续原会话', async ({ page, isMobile }) => {
  const wires = await seed(page, true);
  await openAssistant(page, isMobile);
  await ask(page, '首页如何查看说明？', 1);

  await page.goto('/?assistant-isolation#game/save-a');
  await expect(assistant(page)).toBeHidden();
  await openAssistant(page, isMobile);
  await ask(page, '甲档怎样管理人物？', 2);
  await expect(assistant(page)).not.toContainText(answer(1));
  await closeAssistant(page);
  await page.reload();
  await openAssistant(page, isMobile);
  await expect(assistant(page)).toContainText(answer(2));
  await ask(page, '接着说一下', 3);

  await page.goto('/?assistant-isolation#game/save-b');
  await expect(assistant(page)).toBeHidden();
  await openAssistant(page, isMobile);
  await ask(page, '乙档如何管理资产？', 4);
  await expect(assistant(page)).not.toContainText(answer(2));
  expect(wires.map(item => item.model)).toEqual(Array(4).fill('mock-assistant'));
  expect(JSON.stringify(wires[1])).not.toContain(answer(1));
  expect(JSON.stringify(wires[2])).toContain(answer(2));
  expect(JSON.stringify(wires[3])).not.toContain('甲档怎样管理人物');
  expect(JSON.stringify(wires[3])).not.toContain(answer(3));
});

test('使用原备份覆盖同名同 ID 存档后，新实例不继承旧助手对话', async ({ page, isMobile }) => {
  const wires = await seed(page);
  await openAssistant(page, isMobile);
  await ask(page, '覆盖前的远航计划', 1);
  await closeAssistant(page);
  const original = await game(page);
  await page.goto('/?assistant-isolation');
  await page.evaluate(async () => {
    const path = '/src/services/storage/saveRepository.ts';
    const { SaveRepository } = await import(path);
    const repo = await SaveRepository.open();
    try {
      const { state, draft } = await repo.loadGame('save-a');
      const entry = { state, draft };
      await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation, { overwrite: true });
    } finally { repo.close(); }
  });
  const replaced = await game(page);
  expect(replaced.state.createdAt).toBe(original.state.createdAt);
  expect(replaced.instance).not.toBe(original.instance);
  await page.goto('/?assistant-isolation#game/save-a');
  await openAssistant(page, isMobile);
  await ask(page, '覆盖后的田园计划', 2);
  await expect(assistant(page)).not.toContainText(answer(1));
  expect(wires).toHaveLength(2);
  expect(JSON.stringify(wires[1])).not.toContain('覆盖前的远航计划');
  expect(JSON.stringify(wires[1])).not.toContain(answer(1));
});
