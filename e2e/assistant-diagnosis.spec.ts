import type { Page } from '@playwright/test';
import { waitForCommittedTurn } from './helpers/gameLayout';
import { replyToModelProbe } from './helpers/modelProbe';
import { expect, test } from './helpers/test';

const endpoint = 'https://assistant-diagnosis.mock.invalid';
const credential = 'synthetic-diagnosis-channel-key';
const requestMarker = '留意渡口的银色船票';
const responseMarker = '码头已挂起蓝色信旗';
const chat = (page: Page) => page.getByRole('dialog', { name: '智能助手', exact: true });
const answers = ['正文过短，只有诊断摘要。[K1]', '已核对原文，正文只有一个字。[K3]', '刷新后只剩草稿里的失败记录。[K1]'];
type Wire = { model: string; tools?: unknown; messages: { role: string; content: string }[] };

async function seed(page: Page) {
  await page.goto('/');
  await page.evaluate(async ({ endpoint, credential, requestMarker }) => {
    const paths = [
      '/src/services/storage/saveRepository.ts', '/src/tests/fixtures/world.ts', '/src/tests/fixtures/turn.ts',
      '/src/services/ai/configuration.ts', '/src/services/ai/credentials.ts', '/src/ui/settings/model.ts',
    ];
    const [{ SaveRepository }, { worldState }, { completeDraft }, { defaultAiConfig, newChannel, saveAiConfig },
      { CredentialVault }, { defaultSettings, settingsKey }] = await Promise.all(paths.map(path => import(path)));
    const settings = defaultSettings();
    Object.assign(settings.prompts, {
      minNarrativeChars: 5, actionOptions: false, playerInstructions: requestMarker + '。Bearer mock-request-token',
    });
    Object.assign(settings.runtime, { streamStory: false, failureAutoRetry: false });
    for (const summary of Object.values(settings.memory.summaries) as { automatic: boolean }[]) summary.automatic = false;
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    const config = defaultAiConfig();
    const channel = { ...newChannel(), baseUrl: endpoint + '/v1', generationRoute: 'direct' };
    config.channels = [channel];
    config.routes.story = { channelId: channel.id, modelId: 'diagnosis-story' };
    config.routes.assistant = { mode: 'independent', channelId: channel.id, modelId: 'diagnosis-assistant' };
    saveAiConfig(localStorage, config);
    new CredentialVault(sessionStorage, localStorage).set(channel.id, credential);
    const repo = await SaveRepository.open();
    try {
      await repo.create(worldState());
      await repo.commitTurn({ draft: await completeDraft(repo), nextAction: '', useVariableStage: true, useWorldStage: true });
    } finally { repo.close(); }
  }, { endpoint, credential, requestMarker });
  await page.goto('/?assistant-diagnosis#game/save-a');
  await waitForCommittedTurn(page, 1);
  await expect(page.getByTestId('story-reader')).toBeVisible();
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

async function open(page: Page, mobile: boolean) {
  if (mobile) await page.getByRole('button', { name: '打开游戏菜单', exact: true }).click();
  await page.getByRole('button', { name: '智能助手', exact: true }).click();
  await expect(chat(page).getByRole('textbox', { name: '向助手提问' })).toBeEditable();
  await expect(chat(page).getByLabel('工具协议')).toHaveValue('text');
}

async function ask(page: Page, question: string, answer: string) {
  await chat(page).getByRole('textbox', { name: '向助手提问' }).fill(question);
  await chat(page).getByRole('button', { name: '发送', exact: true }).click();
  await expect(chat(page).locator('.assistant-answer').last()).toHaveText(answer);
}

function results(wire: Wire) {
  const envelope = JSON.parse(wire.messages.at(-1)!.content);
  return envelope.results.map(({ content }: { content: string }) => JSON.parse(content));
}

function reply(wire: Wire, round: number) {
  if ([1, 4, 7].includes(round))
    return JSON.stringify({ kind: 'calls', calls: [{ id: 'diagnose', name: 'diagnostics_get', args: { stage: 'story' } }] });
  if (round === 2 || round === 5) {
    // 两次都让模型主动索取原文。请求标识与消息序号只取自上一轮实际返回的摘要。
    const row = results(wire)[0].data.requests[0];
    return JSON.stringify({ kind: 'calls', calls: [
      { id: 'input', name: 'request_read', args: { id: row.id, part: 'request', message: row.messageCount - 1 } },
      { id: 'output', name: 'request_read', args: { id: row.id, part: 'response' } },
    ] });
  }
  return round === 3 ? answers[0] : round === 6 ? answers[1] : answers[2];
}

test('助手区分正文请求成功与校验失败，按玩家要求读取脱敏原文，刷新后只剩失败摘要', async ({ page, isMobile }) => {
  const story: Wire[] = [], assistant: Wire[] = [];
  await page.route(endpoint + '/**', async route => {
    if (await replyToModelProbe(route)) return;
    const body: Wire = route.request().postDataJSON();
    let content: string;
    if (body.model === 'diagnosis-assistant') {
      assistant.push(body);
      content = reply(body, assistant.length);
    } else {
      story.push(body);
      content = '<正文>短</正文><短期记忆>' + responseMarker + '。Bearer mock-response-token</短期记忆><变量规划>[]</变量规划>';
    }
    await route.fulfill({ json: { choices: [{ message: { content }, finish_reason: 'stop' }] } });
  });
  await seed(page);
  await page.getByRole('textbox', { name: '你的行动', exact: true }).fill('到渡口等船');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await expect(page.locator('.composer-workflow-action')).toHaveAttribute('data-kind', 'continue');
  if (isMobile) {
    const sheet = page.locator('dialog.mobile-diagnostics-sheet[open]');
    await sheet.getByRole('button', { name: '关闭资料界面', exact: true }).click();
    await expect(sheet).toHaveCount(0);
  }
  const failed = await game(page);
  expect(failed.draft.stageStatus.story).toBe('failed');
  expect(failed.draft.failures).toMatchObject([{ stage: 'story', attempt: 1, errorCode: 'invalid_output' }]);
  expect(story[0].messages.at(-1)?.content).toContain(requestMarker);
  expect(assistant).toHaveLength(0);

  await open(page, isMobile);
  await ask(page, '刚才为什么失败？', answers[0]);
  const first = results(assistant[1])[0].data;
  expect(first.requests).toMatchObject([{
    id: expect.any(String), stage: 'story', status: 'failed', httpStatus: 200, finishReasons: ['stop'],
    protocol: 'openai', model: 'diagnosis-story', failureLayer: 'story_validation', errorCode: 'invalid_output',
    hasRequest: true, hasResponse: true, messageCount: story[0].messages.length,
  }]);
  expect(first.logs).toContainEqual(expect.objectContaining({ stage: 'story', code: 'invalid_output', storyRule: 'narrative_short' }));
  expect(first.failures).toMatchObject([{ stage: 'story', errorCode: 'invalid_output' }]);
  expect(results(assistant[2])).toMatchObject([{ kind: 'missing' }, { kind: 'missing' }]);
  expect(JSON.stringify(assistant)).not.toContain(requestMarker);
  expect(JSON.stringify(assistant)).not.toContain(responseMarker);

  await ask(page, '请分析本次请求和响应原文', answers[1]);
  expect(results(assistant[4])[0].data.requests[0].id).toBe(first.requests[0].id);
  const [input, output] = results(assistant[5]);
  expect(input.data.text).toContain(requestMarker);
  expect(output.data.text).toContain(responseMarker);
  expect(output.data.text).toContain('<正文>短</正文>');
  expect(await game(page)).toEqual(failed);

  await page.reload();
  await waitForCommittedTurn(page, 1);
  await expect(page.getByTestId('story-reader')).toBeVisible();
  await open(page, isMobile);
  await ask(page, '刷新后还能看到本次运行日志吗？', answers[2]);
  const refreshed = results(assistant[7])[0].data;
  expect(refreshed.requests).toEqual([]);
  expect(refreshed.logs).toEqual([]);
  expect(refreshed.failures).toEqual(first.failures);
  expect(refreshed.gaps.length).toBeGreaterThan(0);
  expect(assistant).toHaveLength(8);
  expect(assistant.every(body => !body.tools)).toBe(true);
  for (const secret of [credential, 'mock-request-token', 'mock-response-token']) {
    expect(JSON.stringify(assistant)).not.toContain(secret);
    await expect(chat(page)).not.toContainText(secret);
  }
  expect(story.map(body => body.model)).toEqual(['diagnosis-story']);
  expect(await game(page)).toEqual(failed);
});
