import { openStoredSave } from './helpers/home';
import { openWorldArchive, openSettings, openWorkflowDiagnostics } from './helpers/gameLayout';
import { openGameTools } from './helpers/gameLayout';
import { expect, test } from './helpers/test';
import type { Page } from '@playwright/test';
import { array, record, string } from '../src/services/ai/protocols';
import { GameStateSchema } from '../src/domain/state';
// 电脑端流程测试：只在 desktop 项目运行。三阶段、存档、校验等逻辑两端共用，手机界面由 mobile-* 专项覆盖。
test.skip(({ isMobile }) => isMobile, '电脑端流程测试，手机界面由 mobile-* 专项覆盖');

async function seed(page: Page) {
  await page.goto('/');
  await page.evaluate(async () => {
    const fixturePath = '/src/tests/fixtures/history.ts', repoPath = '/src/services/storage/saveRepository.ts',
      draftPath = '/src/domain/drafts.ts', settingsPath = '/src/ui/settings/model.ts',
      configPath = '/src/services/ai/configuration.ts', vaultPath = '/src/services/ai/credentials.ts';
    const { historyState } = await import(fixturePath), { SaveRepository } = await import(repoPath),
      { createTurnDraft } = await import(draftPath), { defaultSettings, settingsKey } = await import(settingsPath),
      { defaultAiConfig, newChannel, saveAiConfig } = await import(configPath), { CredentialVault } = await import(vaultPath);
    const state = historyState();
    state.memories.immediateWindowSize = 20;
    const secret = { id: 'private', text: '保密调查口令', sourceTurnIds: [], affectedEntityRefs: [], createdAtGameTime: state.worldClock, visibility: 'npc_private' };
    state.memories.short = [secret];
    state.npc['npc-a'].memories = [{ ...secret, id: 'npc-private', knowledgeSource: '未公开调查' }];
    const statePath = '/src/domain/state.ts', { GameStateSchema } = await import(statePath);
    GameStateSchema.parse(state); // Fail at the fixture source if its IDs or references are invalid.
    const repo = await SaveRepository.open(); repo.close();
    await new Promise<void>((resolve, reject) => {
      const operation = indexedDB.open('heijinwangchao');
      operation.onerror = () => reject(operation.error);
      operation.onsuccess = () => {
        const db = operation.result, tx = db.transaction(['saves', 'drafts'], 'readwrite');
        tx.objectStore('saves').put(state);
        tx.objectStore('drafts').put(createTurnDraft(state.saveId, state.revision, 'memory-71', 'regular', '询问同事陈宁下周的约定', false, false));
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = () => { db.close(); reject(tx.error); };
      };
    });
    const settings = defaultSettings();
    settings.memory.immediateWindowSize = 1;
    settings.prompts.minNarrativeChars = 1; settings.prompts.actionOptions = false;
    // With all stages on, the Story button generates only the Story candidate.
    // Disabled stages use automatic settlement through the same button.
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    const channel = newChannel(), config = defaultAiConfig();
    channel.baseUrl = 'https://memory.mock.invalid/v1'; config.channels = [channel];
    config.routes.story = { channelId: channel.id, modelId: 'memory-story' };
    saveAiConfig(localStorage, config);
    new CredentialVault(sessionStorage, localStorage).set(channel.id, 'mock-memory-only');
  });
  await page.reload(); await openGameTools(page);
  await openStoredSave(page); await openGameTools(page);
}
async function load(page: Page) {
  const state: unknown = await page.evaluate(async () => {
    const path = '/src/services/storage/saveRepository.ts', { SaveRepository } = await import(path), repo = await SaveRepository.open();
    try { return await repo.load('save-a'); } finally { repo.close(); }
  });
  return GameStateSchema.parse(state);
}
async function memoryPanel(page: Page) {
  await openGameTools(page);
  await openWorldArchive(page); await page.getByRole('complementary', { name: '世界资料' }).getByRole('button', { name: /记忆/ }).click();
  return page.getByRole('dialog', { name: '记忆', exact: true });
}
async function windowSize(page: Page, size: number) {
  await openSettings(page);
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: '记忆', exact: true }).click();
  await dialog.getByLabel('即时记忆完整回合数').fill(String(size));
  await dialog.getByRole('button', { name: '保存记忆设置', exact: true }).click();
  await expect(dialog).toContainText('记忆设置已保存');
  await dialog.getByRole('button', { name: '关闭资料界面' }).click();
}

test('旧M4七十回合档案：搜索约定、读取来源原文、分页和窗口显示，不泄露或改写', async ({ page }) => {
  let requests = 0;
  await page.route('https://memory.mock.invalid/**', async (route) => { requests++; await route.abort(); });
  await seed(page);
  const before = await load(page);
  const panel = await memoryPanel(page);
  await expect(panel).toContainText('即时窗口：最近 1 回合');
  await expect(panel).toContainText('短期 71'); // 70条journal只读摘要和1条实际保存的私有短期记录。
  await expect(panel).toContainText('历史回合时间未记录');
  await expect(panel).not.toContainText('保密调查口令');
  await panel.getByRole('button', { name: '人物记忆', exact: true }).click();
  await expect(panel.getByRole('region', { name: '人物记忆', exact: true })).toContainText('保密调查口令');
  await expect(panel).toContainText('人物私有记录 · 不代表主角已知');
  await panel.getByLabel('搜索历史回合').fill('蓝色钥匙');
  const result = panel.locator('details').filter({ hasText: '第 3 回合' });
  await expect(result).toHaveCount(1);
  await result.locator('summary').click();
  await expect(result).toContainText('同事陈宁在社区诊所约定下周三再次见面');
  await panel.getByRole('button', { name: '查看第 3 回合原文', exact: true }).click();
  await expect(panel.getByRole('region', { name: '摘要来源原文' })).toContainText(before.journal.find((entry) => entry.turnId === 'history-3')!.story.narrative);
  await expect(panel.getByRole('region', { name: '摘要来源原文' })).not.toContainText('history-3');
  await expect(panel.getByRole('region', { name: '摘要来源原文' })).toContainText('蓝色钥匙');
  await panel.getByLabel('搜索历史回合').fill('保密调查口令');
  await expect(panel).toContainText('未找到相关的已提交历史');
  await panel.getByLabel('搜索历史回合').fill('');
  await panel.getByRole('button', { name: '查看更早回合' }).click();
  await expect(panel).toContainText('第 2 页');
  await panel.getByRole('button', { name: '关闭资料界面' }).click();
  await windowSize(page, 20);
  await expect(await memoryPanel(page)).toContainText('即时窗口：最近 20 回合');
  await page.reload(); await openGameTools(page);
  await expect(await memoryPanel(page)).toContainText('即时窗口：最近 20 回合');
  expect(await load(page)).toEqual(before);
  expect(requests).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

for (const size of [1, 10, 20]) test(`真实正文请求使用设置 N=${size}，并独立召回第3回合；查看记忆不中断生成`, async ({ page }) => {
  test.setTimeout(60000);
  const contexts: Record<string, unknown>[] = [];
  let release: (() => void) | undefined;
  await page.route('https://memory.mock.invalid/**', async (route) => {
    const body: unknown = route.request().postDataJSON();
    const messages = array(record(body).messages).map((message) => string(record(message).content));
    expect(messages.some((message) => message.replace(/\s/g, '').includes('目标约100～200汉字'))).toBe(true);
    const text = messages.join('\n').match(/<GAME_CONTEXT>\n([\s\S]*?)\n<\/GAME_CONTEXT>/)![1];
    contexts.push(record(JSON.parse(text)));
    await new Promise<void>((resolve) => { release = resolve; });
    const output = '<thinking>本轮创作提纲：保持人物与场景连续，按行动呈现事实。</thinking><正文>主角阅读先前留下的约定，等待对方回复。</正文><短期记忆>查看约定</短期记忆><变量规划>[]</变量规划>';
    await route.fulfill({ contentType: 'text/event-stream', body: `data: ${JSON.stringify({ choices: [{ delta: { content: output } }] })}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n` });
  });
  await seed(page);
  if (size !== 1) await windowSize(page, size);
  const before = await load(page);
  await page.getByRole('button', { name: '生成本回合正文', exact: true }).click();
  await expect.poll(() => contexts.length).toBe(1);
  const memory = record(contexts.at(-1)!.MEMORY_CONTEXT);
  expect(memory.immediateWindowSize).toBe(size);
  expect(array(memory.recentTurns).map((entry) => record(entry).turnId)).toEqual(before.journal.slice(-size).map((entry) => entry.turnId));
  expect(array(memory.recalledTurns).map((entry) => record(entry).turnId)).toEqual(['history-3']);
  const context = contexts.at(-1)!;
  const state = record(context.SAVE_STATE), npc = record(record(state.npc)['npc-a']);
  expect(array(npc.memories).map(entry => record(entry).text)).toContain('保密调查口令');
  expect(context).not.toHaveProperty('NPC_KNOWLEDGE');
  expect(array(npc.memories).filter(entry => record(entry).id === 'npc-private')).toHaveLength(1);
  expect(array(memory.recentTurns).map(entry => record(entry).narrative).join('')).not.toContain('保密调查口令');
  const panel = await memoryPanel(page);
  await expect(panel).toContainText(`即时窗口：最近 ${size} 回合`);
  await panel.getByLabel('搜索历史回合').fill('社区诊所');
  await expect(panel.locator('details')).toHaveCount(1);
  await panel.getByRole('button', { name: '关闭资料界面' }).click();
  await openGameTools(page);
  release?.();
  const reader = page.getByTestId('story-reader');
  await expect(reader.locator('article').filter({hasText:'正文草稿 · 世界状态尚未确认'})).toContainText('主角阅读先前留下的约定');
  await expect(page.getByRole('button', { name: '重新 Roll', exact: true })).toHaveCount(0);
  await openWorkflowDiagnostics(page);
  await expect(page.getByTestId('summary-length')).toBeVisible();
  await expect(page.getByTestId('summary-length')).toContainText('4 汉字');
  await expect(page.getByTestId('summary-length')).toContainText('可继续');
  expect(await load(page)).toEqual(before);
  expect(contexts).toHaveLength(1);
  await page.reload(); await openGameTools(page);
  expect(await load(page)).toEqual(before);
});
