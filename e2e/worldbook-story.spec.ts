import { readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { brotliDecompressSync } from 'node:zlib';
import { test, expect } from './helpers/test';
import { openGameTools, openSettings } from './helpers/gameLayout';
import { replyToModelProbe } from './helpers/modelProbe';
import type { Page } from '@playwright/test';
import type { AiMessage } from '../src/services/ai/protocols';

const action = '去水塔找值班员';
const note = '玻璃徽章属于值班员，{{user}} 保留原样。';
const narrative = '林舟在水塔找到值班员，记下玻璃徽章的来历。';
const file = Buffer.from(JSON.stringify({ name: '水塔档案', entries: {
  '1': { uid: 1, key: ['水塔'], content: note },
  '2': { uid: 2, key: ['PRIVATE_FIXTURE'], content: '私人词不应使条目触发' },
  '3': { uid: 3, key: ['水塔'], position: 7, outletName: 'hidden', content: 'Outlet 不应出站' },
} }));

async function openWorldbooks(page: Page) {
  await openSettings(page);
  await page.getByRole('button', { name: /^世界书/ }).click();
  await expect(page.getByRole('button', { name: '导入世界书', exact: true })).toBeVisible();
}

test('@ui-webkit 实际导入世界书后仅公开行动触发，关闭后另一存档的 Story 不再发送资料', async ({ page }, info) => {
  test.setTimeout(60_000);
  const sent: AiMessage[][] = [];
  await page.route('**/*', async route => {
    const u = new URL(route.request().url());
    if (u.hostname === 'worldbook-story.mock.invalid') {
      if (await replyToModelProbe(route)) return;
      sent.push(route.request().postDataJSON().messages);
      return route.fulfill({ json: { choices: [{ message: {
        content: '<正文>' + narrative + '</正文><短期记忆>找到水塔值班员。</短期记忆>',
      }, finish_reason: 'stop' }] } });
    }
    return u.hostname === '127.0.0.1' || u.hostname === 'localhost' ? route.continue() : route.abort();
  });
  await page.goto('/');
  await page.evaluate(async action => {
    const paths = ['/src/services/storage/saveRepository.ts', '/src/tests/fixtures/game.ts', '/src/domain/drafts.ts',
      '/src/ui/settings/model.ts', '/src/services/ai/configuration.ts', '/src/services/ai/credentials.ts'];
    const [{ SaveRepository }, { game }, { createTurnDraft }, { defaultSettings, settingsKey },
      { defaultAiConfig, newChannel, saveAiConfig }, { CredentialVault }] = await Promise.all(paths.map(path => import(path)));
    const config = defaultAiConfig(), channel = { ...newChannel(), baseUrl: 'https://worldbook-story.mock.invalid/v1', defaultModel: 'mock' };
    config.channels = [channel];
    config.routes.story = { channelId: channel.id, modelId: 'mock' };
    saveAiConfig(localStorage, config);
    new CredentialVault(sessionStorage, localStorage).set(channel.id, 'synthetic-worldbook-key');

    const settings = defaultSettings();
    settings.prompts.minNarrativeChars = 5;
    settings.prompts.actionOptions = false;
    settings.runtime.streamStory = false;
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    const repository = await SaveRepository.open();
    try {
      for (const saveId of ['worldbook-story-a', 'worldbook-story-b']) {
        const state = game(saveId);
        state.protagonist.background = 'PRIVATE_FIXTURE';
        await repository.create(state);
        await repository.saveDraft(createTurnDraft(saveId, 0, 'opening-' + saveId, 'opening', action), null);
      }
    } finally { repository.close(); }
  }, action);
  await page.reload();
  await openWorldbooks(page);
  await expect(page.getByText(/启用的世界书暂时不会带入正文/)).toHaveCount(0);
  await page.getByLabel('选择世界书文件').setInputFiles({ name: 'water-tower.json', mimeType: 'application/json', buffer: file });
  await expect(page.getByText(/已导入「水塔档案」/)).toBeVisible();
  await expect(page.getByRole('checkbox', { name: '启用整本「水塔档案」', exact: true })).toBeChecked();
  await page.getByRole('dialog', { name: '设置', exact: true }).getByRole('button', { name: '关闭资料界面' }).click();
  await page.reload();
  expect(sent).toHaveLength(0);

  async function generate(saveId: string) {
    await page.goto('/#game/' + saveId);
    await openGameTools(page, true);
    await page.getByRole('button', { name: '生成开局正文', exact: true }).click();
    await expect.poll(() => page.evaluate(async id => {
      const path = '/src/services/storage/saveRepository.ts';
      const { SaveRepository } = await import(path), repository = await SaveRepository.open();
      try {
        const { state, draft } = await repository.loadGame(id);
        return { narrative: draft?.story?.narrative, revision: state.revision };
      } finally { repository.close(); }
    }, saveId)).toEqual({ narrative, revision: 0 });
  }

  await generate('worldbook-story-a');
  expect(sent).toHaveLength(1);
  const messages = sent[0], index = messages.findIndex(m => m.content.startsWith('<PLAYER_WORLDBOOK>'));
  expect(index).toBeGreaterThan(0);
  expect(messages.slice(index).some(m => m.role === 'system')).toBe(false);
  expect(messages[index]).toMatchObject({ role: 'user', content: expect.stringContaining(note) });
  expect(messages[index].content).not.toMatch(/私人词不应使条目触发|Outlet 不应出站/);

  await openWorldbooks(page);
  await page.getByText('触发与注入诊断', { exact:true }).click();
  const report = page.locator('.worldbook-library .wb-report');
  await report.locator('summary').click();
  await expect(report).toContainText('正文 · 最近请求');
  await expect(report).toContainText('实际最远扫描 1 条消息');
  await expect(report).toContainText('已注入');
  await expect(report).toContainText('未命中主关键词');
  await expect(report).toContainText('无可用注入位置');
  await expect(report).not.toContainText(/PRIVATE_FIXTURE|玻璃徽章|synthetic-worldbook-key/);
  await report.evaluate(el => el.scrollIntoView({block:'center'}));
  if (process.env.WORLDBOOK_SHOTS)
    await page.screenshot({path:process.env.WORLDBOOK_SHOTS+'/'+info.project.name+'-diagnostics.png'});
  await page.getByRole('dialog', { name:'设置', exact:true }).getByRole('button', {name:'关闭资料界面'}).click();
  expect(sent).toHaveLength(1);

  await page.goto('/');
  await openWorldbooks(page);
  const enabled = page.getByRole('checkbox', { name: '启用「水塔档案」', exact: true });
  await expect(enabled).toBeChecked();
  await enabled.click();
  await expect(enabled).not.toBeChecked();
  await page.getByRole('dialog', { name: '设置', exact: true }).getByRole('button', { name: '关闭资料界面' }).click();
  await generate('worldbook-story-b');
  expect(sent).toHaveLength(2);
  expect(sent[1].some(m => m.content.includes('PLAYER_WORLDBOOK'))).toBe(false);
});

test('@ui-webkit 冒险开局与普通回合使用原规划和 V2/V3 世界书完整请求', async ({ page }, info) => {
  const archive = new URL('../src/tests/fixtures/native-request-baseline.json.br', import.meta.url);
  const { records } = JSON.parse(brotliDecompressSync(readFileSync(archive)).toString('utf8'));
  await page.clock.setFixedTime('2026-10-18T00:00:00.000Z');
  await page.route('https://**', route => route.abort());
  await page.goto('/prompts/manifest.json');
  const results = await page.evaluate(async () => {
    const [{ organizationDomainFixture }, { talentAi }, { createTurnDraft }, { defaultSettings },
      { loadMainWorldview }, { runStageRequest }, { AiClient }, { defaultUrls }] = await Promise.all([
      '/src/tests/fixtures/organizationDomainScenarios.ts', '/src/tests/fixtures/talentAi.ts',
      '/src/domain/drafts.ts', '/src/ui/settings/model.ts', '/src/services/worldbook/mainWorldview.ts',
      '/src/services/ai/runtime.ts', '/src/services/ai/client.ts', '/src/services/ai/configuration.ts',
    ].map(path => import(path)));
    const results = [];
    for (const [turns, edition] of [[0, 'v2'], [3, 'v3']] as const) {
      const { state, draft } = organizationDomainFixture('adventure', turns, [], []);
      const { turnId, turnKind: mode, userInput } = draft;
      const settings = defaultSettings();
      const { useVariableStage, useWorldStage, useEntityStage } = settings.runtime;
      const input = { state, settings, mode, userInput, stage: 'story', worldview: await loadMainWorldview(edition),
        draft: createTurnDraft(state.saveId, state.revision, turnId, mode, userInput, useVariableStage, useWorldStage, useEntityStage) };
      const { config, vault } = talentAi('openai');
      // Match #471's parameter names. The injected transport never contacts the provider.
      config.channels[0].baseUrl = defaultUrls.openai;
      config.channels[0].parameters = { temperature: 0.7, maxOutputTokens: 8192 };
      config.channels[0].compatibility.cotMode = 'confirmation';
      const calls: string[] = [], sends: string[] = [];
      const client = new AiClient(async (url: string, init: RequestInit) => {
        const path = new URL(url).pathname;
        calls.push(init.method + ' ' + path);
        if (init.method === 'GET' && path === '/v1/models') return Response.json({ data: [] });
        sends.push(String(init.body));
        return Response.json({}, { status: 401 });
      });
      const failure = await runStageRequest(input, config, vault,
        { stream: false, presetSelection: null, recordInspection: false }, client).catch((error: { code: string }) => error.code);
      results.push({ mode, edition, calls, sends, failure });
    }
    return results;
  });
  expect(results).toHaveLength(2);
  for (const { mode, edition, calls, sends, failure } of results) {
    const key = `core/adventure/${mode}/${edition}/story/openai`;
    expect(failure).toBe('authorization');
    expect(calls).toEqual(['GET /v1/models', 'POST /v1/chat/completions']);
    expect(sends).toHaveLength(1);
    await writeFile(info.outputPath(`${mode}-${edition}.body`), sends[0]);
    expect(Buffer.from(sends[0]).equals(Buffer.from(records[key].body)), key).toBe(true);
  }
});
