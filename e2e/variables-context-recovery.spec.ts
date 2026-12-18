import { migrateSave } from '../src/services/storage/migrations';
import { test, expect } from './helpers/test';
import type { Page } from '@playwright/test';
import { closeWorkflowSheet, openWorkflowDiagnostics, openWorkflowStage } from './helpers/gameLayout';
import { variableReply } from '../src/tests/fixtures/variableReply';

const key = 'synthetic-context-browser-key';
const marker = 'SYNTHETIC_EXCEPTION_NEVER_REPORT';

async function snapshot(page: Page) {
  return page.evaluate(async () => {
    const { SaveRepository } = await import('/src/services/storage/saveRepository.ts' as string);
    const repository = await SaveRepository.open();
    try {
      return { raw: (await repository.exportRaw('save-a')).records.saves, draft: await repository.loadDraft('save-a') };
    } finally { repository.close(); }
  });
}

test('旧存档的 Variables 上下文失败安全上报，刷新后恢复同一正文与候选', { tag: '@ui-webkit' }, async ({ page, isMobile }) => {
  // Exercise the existing iOS 16 AbortSignal compatibility path on both browser engines.
  await page.addInitScript(() => {
    Reflect.deleteProperty(AbortSignal, 'any');
    Reflect.deleteProperty(AbortSignal, 'timeout');
  });
  await page.route('https://**', route => route.abort());
  const uploads: unknown[] = [];
  const receipt = '91fa45a1-2f76-4e31-9af7-b353519154aa';
  await page.route('**/api/feedback', route => {
    uploads.push(route.request().postDataJSON().feedback);
    return route.fulfill({ status: 201, json: { id: receipt } });
  });
  let posts = 0;
  await page.route('https://context-browser.mock.invalid/**', route => {
    posts++;
    return route.fulfill({ json: { choices: [{
      message: { content: variableReply({ commands: [], rejectedSuggestions: [], unresolved: [] }) }, finish_reason: 'stop',
    }] } });
  });

  await page.route('**/__variables-context-fixture', route => route.fulfill({
    contentType: 'text/html', body: '<!doctype html><title>Variables 回归夹具</title>',
  }));
  await page.goto('/__variables-context-fixture');
  const story = await page.evaluate(async key => {
    const [{ variableContextMemoryState, contextStory }, { SaveRepository }, { request, transaction },
      { createTurnDraft, rerollStory }, { saveFixtureStory }, { defaultSettings, settingsKey },
      { defaultAiConfig, saveAiConfig, newChannel }, { CredentialVault }] = await Promise.all([
      '/src/tests/fixtures/variableContextMemory.ts', '/src/services/storage/saveRepository.ts', '/src/services/storage/idb.ts',
      '/src/domain/drafts.ts', '/src/tests/fixtures/turn.ts', '/src/ui/settings/model.ts',
      '/src/services/ai/configuration.ts', '/src/services/ai/credentials.ts',
    ].map(path => import(path)));
    const settings = defaultSettings();
    settings.runtime.useEntityStage = false;
    settings.runtime.useWorldStage = false;
    settings.runtime.failureAutoRetry = true;
    for (const summary of Object.values(settings.memory.summaries) as { automatic: boolean }[])
      summary.automatic = false;
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    const config = defaultAiConfig();
    const channel = { ...newChannel(), baseUrl: 'https://context-browser.mock.invalid/v1', defaultModel: 'context-mock' };
    config.channels = [channel];
    config.routes.story = { channelId: channel.id, modelId: '' };
    saveAiConfig(localStorage, config);
    new CredentialVault(sessionStorage, localStorage).set(channel.id, key);
    const repository = await SaveRepository.open();
    try {
      const state = variableContextMemoryState();
      const database: IDBDatabase = await request(indexedDB.open('heijinwangchao'));
      try {
        const put = (value: unknown) => transaction(database, ['saves'], 'readwrite', (tx: IDBTransaction) =>
          request(tx.objectStore('saves').put(value)));
        await put(state);
        const initial = createTurnDraft(state.saveId, state.revision, 'next-turn', 'regular', '继续散步。', true, false, false);
        await repository.saveDraft(initial, null);
        const story = await saveFixtureStory(repository, rerollStory(initial, contextStory), initial.draftRevision);
        // The existing draft write migrates its save. Seed the historical format last.
        const legacyMoneyPath = '/src/tests/fixtures/legacyMoney.ts';
        const { legacyMoneyFixture } = await import(legacyMoneyPath);
        await put(legacyMoneyFixture({ ...await repository.load(state.saveId), schemaVersion: 15 }));
        return story.story;
      } finally { database.close(); }
    } finally { repository.close(); }
  }, key);

  await page.goto('/#game/save-a');
  await page.locator('.game-layout').waitFor();
  await openWorkflowStage(page, 'variables');
  const before = await snapshot(page);
  expect(before.raw[0].value.schemaVersion).toBe(15);
  await page.evaluate(marker => {
    const stringify = JSON.stringify;
    JSON.stringify = ((value: unknown, ...args: unknown[]) => {
      if (value && typeof value === 'object' && Object.hasOwn(value, 'TURN_CONTEXT') && Object.hasOwn(value, 'SAVE_STATE')) {
        JSON.stringify = stringify;
        throw new TypeError(marker);
      }
      return Reflect.apply(stringify, JSON, [value, ...args]);
    }) as typeof JSON.stringify;
  }, marker);
  await page.getByRole('button', { name: '生成变量候选', exact: true }).click();

  if (!isMobile) await openWorkflowDiagnostics(page);
  const log = isMobile ? page.getByRole('dialog', { name: '重试与变更详情', exact: true }).getByTestId('runtime-log')
    : page.getByTestId('runtime-log');
  const summary = log.locator(':scope > summary');
  await expect(summary).toContainText('错误 1 条');
  if (!(await log.evaluate(element => element.hasAttribute('open')))) await summary.click();
  await expect(log).toContainText('serialization · composer.dynamic_json · TypeError');
  expect(posts).toBe(0);
  const failed = await snapshot(page);
  const migrated = before.raw.map((row: { value: Record<string, unknown> }) => ({ ...row, value: migrateSave(row.value) }));
  expect(failed.raw).toEqual(migrated);
  expect(failed.draft).toMatchObject({ story, stageStatus: { variables: 'failed' } });
  expect(failed.draft.variables).toBeUndefined();

  await log.getByRole('button', { name: '上报错误', exact: true }).click();
  const form = page.getByRole('dialog', { name: '上报错误', exact: true });
  await form.getByText('预览上传内容', { exact: true }).click();
  const preview = JSON.parse(await form.getByRole('textbox', { name: '上传内容预览' }).inputValue());
  expect(preview.errors[0]).toMatchObject({ stage: 'variables', code: 'variable_runtime', variableStep: 'context',
    diagnostic: { variableContext: { phase: 'serialization', location: 'composer.dynamic_json', exception: 'TypeError' },
      retry: { attempt: 1, eligible: false, scheduled: false, stop: 'program' } } });
  expect(preview.attachments).toBeUndefined();
  for (const value of [key, marker, story.narrative, 'A的私人经历', 'next-turn']) expect(JSON.stringify(preview)).not.toContain(value);
  await form.getByRole('button', { name: '提交错误报告', exact: true }).click();
  await expect(form.getByRole('status')).toContainText(receipt);
  expect(uploads).toEqual([preview]);

  await page.reload();
  await expect(page.getByTestId('story-reader')).toContainText(story.narrative);
  expect(await snapshot(page)).toEqual(failed);
  expect(posts).toBe(0);
  await openWorkflowStage(page, 'variables');
  await page.getByRole('button', { name: '生成变量候选', exact: true }).click();
  await expect(page.getByRole('region', { name: '主角与现场详情', exact: true })).toContainText('已完成');
  await closeWorkflowSheet(page);
  const recovered = await snapshot(page);
  expect(recovered.draft).toMatchObject({ story, stageStatus: { variables: 'ready' } });
  expect(recovered.raw).toEqual(migrated);
  expect(posts).toBe(1);
  expect(await page.evaluate(() => [typeof AbortSignal.any, typeof AbortSignal.timeout])).toEqual(['function', 'function']);
});
