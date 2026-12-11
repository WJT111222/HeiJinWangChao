import { goToCreationStep } from './creation';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, type Locator, type Page, type TestInfo } from '@playwright/test';
import { GameStateSchema } from '../../src/domain/state';
import { variableTextEnvelope } from '../../src/tests/fixtures/variableReply';
import { waitForCommittedTurn } from './gameLayout';
import { replyToModelProbe } from './modelProbe';

export const stages = ['story', 'entities', 'variables', 'world'];
export const clock = (minute: number) => `2026-11-08T09:${String(minute).padStart(2, '0')}:00+08:00`;
export const cmd = (path: string, value: unknown) => `set ${path} = ${JSON.stringify(value)}`;
const commandBlock = (lines: string[]) => variableTextEnvelope('<命令>\n' + lines.join('\n') + '\n</命令>');

type Messages = { role: string; content: string }[];
type Script = {
  narrative: (turn: number) => string;
  scene: (turn: number) => string[];
  entities?: (turn: number) => string[];
  contacts?: (turn: number) => string[];
  world?: (turn: number, messages: Messages) => object;
  shop?: string;
};

export async function mockSystemModel(page: Page, script: Script) {
  const calls: string[] = [], storyMessages: string[] = [];
  const plan: { shopText?: string } = {};
  await page.context().route('https://system-flow.mock.invalid/**', async route => {
    if (await replyToModelProbe(route)) return;
    const { messages, model } = route.request().postDataJSON() as { messages: Messages; model: string };
    const shop = messages.some(message => message.role === 'system' && message.content.includes('系统商城进货'));
    const stage = shop ? 'shop' : model;
    calls.push(stage);
    let text: string;
    if (shop) {
      expect(model).toBe('variables');
      text = plan.shopText ?? script.shop ?? '';
    } else if (stage === 'story') {
      storyMessages.push(messages.map(m => m.content).join('\n'));
      const turn = storyMessages.length, narrative = script.narrative(turn);
      const guide = turn === 1 ? [{ group: 'time', subjectHint: 'time:opening',
        observedFact: { startAt: clock(0), endAt: clock(1) }, textEvidence: '上午九点' }] : [];
      text = `<正文>${narrative}</正文><短期记忆>${narrative}</短期记忆><变量规划>${JSON.stringify(guide)}</变量规划>`;
      const chunk = JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: 'stop' }] });
      await route.fulfill({ contentType: 'text/event-stream', body: 'data: ' + chunk + '\n\ndata: [DONE]\n\n' });
      return;
    } else if (stage === 'entities') {
      const contacts = script.contacts?.(storyMessages.length) ?? [];
      text = '<接触者>' + JSON.stringify(contacts) + '</接触者>' + commandBlock(script.entities?.(storyMessages.length) ?? []);
    } else if (stage === 'variables') {
      text = commandBlock(script.scene(storyMessages.length));
    } else {
      expect(stage).toBe('world');
      text = JSON.stringify(script.world?.(storyMessages.length, messages) ?? { worldCommands: [], eventCommands: [], taskCommands: [], visibleHooks: [], unresolved: [] });
    }
    await route.fulfill({ json: { choices: [{ message: { content: text }, finish_reason: 'stop' }] } });
  });
  return { calls, storyMessages, plan };
}

export async function configure(page: Page, theme: 'day' | 'night', withCreationDraft = false) {
  // Configure the model and appearance before boot. The short core case restores a draft with the protagonist and profession already filled in.
  await page.goto('/prompts/manifest.json');
  await page.evaluate(async ({ theme, withCreationDraft }) => {
    const ai = '/src/services/ai/configuration.ts', key = '/src/services/ai/credentials.ts', ui = '/src/ui/settings/model.ts';
    const [{ defaultAiConfig, newChannel, saveAiConfig }, { CredentialVault }, { defaultSettings, settingsKey }] =
      await Promise.all([import(ai), import(key), import(ui)]);
    const channel = newChannel('openai'), config = defaultAiConfig();
    channel.baseUrl = 'https://system-flow.mock.invalid/v1';
    config.channels = [channel];
    config.routes.story = { channelId: channel.id, modelId: 'story' };
    for (const stage of ['entities', 'variables', 'world'])
      config.routes[stage] = { mode: 'independent', channelId: channel.id, modelId: stage };
    saveAiConfig(localStorage, config);
    new CredentialVault(sessionStorage, localStorage).set(channel.id, 'system-flow-mock');
    const settings = defaultSettings();
    settings.display.appearance = theme; settings.prompts.minNarrativeChars = 5; settings.prompts.actionOptions = false;
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    if (withCreationDraft) {
      const creation = '/src/ui/creation/model.ts';
      const { newCreation, creationKey, CreationSchema, selectProfession } = await import(creation);
      const form = selectProfession(newCreation(), '教师');
      Object.assign(form.person, { name: '林舟', age: '30', gender: '女性' });
      localStorage.setItem(creationKey, JSON.stringify(CreationSchema.parse(form)));
    }
  }, { theme, withCreationDraft });
  await page.goto('/');
  await page.getByRole('button', { name: /开始新游戏/ }).waitFor();
  await expect(page.locator('html')).toHaveAttribute('data-appearance', theme);
}

export async function shot(page: Page, info: TestInfo, theme: string, view: string, focus?: Locator) {
  if (!process.env.SYSTEM_FLOW_SCREENSHOTS) return;
  const directory = resolve(process.env.SYSTEM_FLOW_SCREENSHOTS);
  await mkdir(directory, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(0, 0);
  const path = resolve(directory, `${info.project.name}-${theme}-${view}.png`);
  await (focus ?? page).screenshot({ path, animations: 'disabled', scale: 'css' });
  await info.attach(view, { path, contentType: 'image/png' });
}

export async function createBoundGame(page: Page, radioName: string, edit?: (page: Page) => Promise<void>, capture?: () => Promise<void>, prefilled = false) {
  await page.getByRole('button', { name: /开始新游戏/ }).click();
  await expect(page.getByRole('radio', { name: '不绑定系统', exact: true })).toBeChecked();
  const radio = page.getByRole('radio', { name: radioName, exact: true });
  await radio.check();
  const editor = page.getByText('编辑系统设定', { exact: true });
  await editor.click();
  await edit?.(page);
  await editor.click();
  if (capture && process.env.SYSTEM_FLOW_SCREENSHOTS) {
    await page.getByRole('group', { name: '系统（可选）', exact: true })
      .evaluate(element => element.scrollIntoView({ block: 'center' }));
    await capture();
  }
  if (!prefilled) {
    await goToCreationStep(page, 3);
    await page.getByLabel('姓名', { exact: true }).fill('林舟');
    await page.getByLabel('年龄', { exact: true }).fill('30');
    await page.getByRole('radio', { name: '女性', exact: true }).check();
    await page.getByRole('button', { name: /下一步/ }).click();
    await page.getByRole('button', { name: '专业与公共服务', exact: true }).click();
    await page.getByRole('radio', { name: /^教师/ }).check();
    await page.getByRole('button', { name: /下一步/ }).click();
    await page.getByRole('button', { name: '跳过同伴，继续' }).click();
  } else {
    await goToCreationStep(page, 6);
  }
  await page.getByRole('button', { name: '确认并创建存档', exact: true }).click();
  await waitForCommittedTurn(page, 1);
  await expect(page.getByTestId('system-flow-entry')).toBeVisible();
}

export async function state(page: Page) {
  const saved = await page.evaluate(async () => {
    const path = '/src/services/storage/saveRepository.ts';
    const { SaveRepository } = await import(path), repo = await SaveRepository.open();
    try { return await repo.load(location.hash.slice('#game/'.length)); } finally { repo.close(); }
  });
  return GameStateSchema.parse(saved);
}

export async function nextTurn(page: Page, number: number, action: string) {
  await page.getByLabel('你的行动', { exact: true }).fill(action);
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await waitForCommittedTurn(page, number);
}
