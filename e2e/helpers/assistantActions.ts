import type { Page } from '@playwright/test';
import { setup } from './actionRecovery';
import { replyToModelProbe } from './modelProbe';
import { expect } from './test';

export const assistantEndpoint = 'https://assistant-actions.mock.invalid';
export const channelId = 'assistant-action-channel';
export const credential = 'synthetic-assistant-action-secret';
export const chat = (page: Page) => page.getByRole('dialog', { name: '智能助手', exact: true });
export type Wire = { model: string; messages: { content: string }[] };
export type Call = { id: string; name: string; args: object };
export const askTools = (...calls: Call[]) => JSON.stringify({ kind: 'calls', calls });
export const read = (id: string, path: string): Call => ({ id, name: 'save_query', args: { path } });
export function results(request: Wire) {
  const response = JSON.parse(request.messages.at(-1)!.content);
  return response.results.map((item: { content: string }) => JSON.parse(item.content));
}

export async function open(page: Page, mobile: boolean) {
  if (mobile) await page.getByRole('button', { name: '打开游戏菜单', exact: true }).click();
  await page.getByRole('button', { name: '智能助手', exact: true }).click();
  await expect(chat(page).getByRole('textbox', { name: '向助手提问' })).toBeEditable();
  await chat(page).getByRole('checkbox', { name: '流式', exact: true }).uncheck();
}

export async function ask(page: Page, question: string) {
  await chat(page).getByRole('textbox', { name: '向助手提问' }).fill(question);
  await chat(page).getByRole('button', { name: '发送', exact: true }).click();
}

// The existing fixture handles all four game stages. The assistant has a different
// host so extra game requests cannot be mistaken for tool results.
export async function prepare(page: Page, reply: (body: Wire, round: number) => string | Promise<string>) {
  await setup(page);
  return mockAssistant(page, reply);
}

export async function mockAssistant(page: Page, reply: (body: Wire, round: number) => string | Promise<string>) {
  const wires: Wire[] = [];
  const endpoint = assistantEndpoint;
  await page.route(endpoint + '/**', async route => {
    if (await replyToModelProbe(route)) return;
    const body: Wire = route.request().postDataJSON();
    wires.push(body);
    const content = await reply(body, wires.length);
    await route.fulfill({ json: { choices: [{ message: { content }, finish_reason: 'stop' }] } });
  });
  await page.evaluate(async ({ endpoint, channelId, credential }) => {
    const ai = '/src/services/ai/configuration.ts', keys = '/src/services/ai/credentials.ts';
    const { newChannel, readAiConfig, saveAiConfig } = await import(ai);
    const { CredentialVault } = await import(keys);
    const config = readAiConfig(localStorage);
    config.channels.push({ ...newChannel(), id: channelId, baseUrl: endpoint + '/v1', generationRoute: 'direct' });
    config.routes.assistant = { mode: 'independent', channelId, modelId: 'action-assistant' };
    saveAiConfig(localStorage, config);
    new CredentialVault(sessionStorage, localStorage).set(channelId, credential);
  }, { endpoint, channelId, credential });
  return wires;
}
