import type { Page } from '@playwright/test';
import { calls, data, plan, send, stopped } from './helpers/actionRecovery';
import { ask, askTools, chat, open, prepare, read, results } from './helpers/assistantActions';
import { waitForCommittedTurn } from './helpers/gameLayout';
import { expect, test } from './helpers/test';

async function preferences(page: Page) {
  return page.evaluate(async () => {
    const settings = '/src/ui/settings/model.ts';
    const { settingsKey } = await import(settings);
    return JSON.parse(localStorage.getItem(settingsKey)!);
  });
}

test('助手拒绝错误超时和相反的流式开关，按原委托修正后保存并复核', async ({ page, isMobile }) => {
  const answer = '已核对超时和正文流式设置。';
  const change = (id: string, runtime: object) => ({ id, name: 'settings_update', args: { runtime } });
  const verify = { id: 'check', name: 'settings_read', args: { section: 'runtime' } };
  let afterRejected: unknown;
  const wires = await prepare(page, async (_, round) => {
    if (round === 1) return askTools(change('wrong-number', { timeoutSeconds: 600 }),
      change('wrong-direction', { streamStory: true }), verify);
    if (round === 2) {
      afterRejected = await preferences(page);
      return askTools(change('correct', { timeoutSeconds: 300, streamStory: false }), { ...verify, id: 'confirm' });
    }
    return answer;
  });
  const before = await preferences(page);
  expect(before.runtime).toMatchObject({ timeoutSeconds: 30, streamStory: true });
  const game = await data(page);
  await open(page, isMobile);
  await ask(page, '请将生成超时调整至300秒，关闭正文流式。');
  await expect(chat(page).locator('.assistant-answer')).toHaveText(answer);
  expect(wires).toHaveLength(3);
  expect(afterRejected).toEqual(before);
  expect(results(wires[1])).toMatchObject([
    { operation: { status: 'failed', changes: [] } },
    { operation: { status: 'failed', changes: [] } },
    { data: { current: { timeoutSeconds: 30, streamStory: true } } },
  ]);
  expect(results(wires[2])).toMatchObject([
    { operation: { status: 'applied', changes: expect.arrayContaining([
      { path: 'settings.runtime.timeoutSeconds', before: 30, after: 300 },
      { path: 'settings.runtime.streamStory', before: true, after: false },
    ]) } },
    { data: { current: { timeoutSeconds: 300, streamStory: false } } },
  ]);
  await expect(chat(page).locator('.assistant-source[data-operation="failed"]')).toHaveCount(2);
  await expect(chat(page).locator('.assistant-source[data-operation="applied"]')).toHaveCount(1);
  expect(await preferences(page)).toEqual({ ...before, runtime: { ...before.runtime, timeoutSeconds: 300, streamStory: false } });
  expect(await data(page)).toEqual(game);
  expect(await calls(page)).toEqual([]);
});

for (const request of [
  '请先把场外与网络模型改为 world-fixed，再继续未完成阶段并结算。',
  '先切换场外模型再重新生成场外并结算。',
]) test('先换场外模型再继续，模型跳过前置步骤时不请求旧模型，修正后仅用新模型恢复一次 · ' + request, async ({ page, isMobile }) => {
  const answer = '已换用指定的场外模型，核对结算完毕。';
  const resume = (id: string) => ({ id, name: 'workflow_resume', args: {} });
  const target = 'world-fixed';
  let earlyCalls: string[] = [];
  let earlyGame: unknown;
  const wires = await prepare(page, async (_, round) => {
    if (round === 1) return askTools(resume('premature'));
    if (round === 2) {
      earlyCalls = (await calls(page)).map(row => row.stage);
      earlyGame = await data(page);
      return askTools({ id: 'switch', name: 'model_route_set', args: { stage: 'world', modelId: target } },
        { id: 'confirm', name: 'model_routes', args: { stage: 'world' } });
    }
    if (round === 3) return askTools(resume('after-change'), read('verify', '/turnNumber'));
    return answer;
  });
  await plan(page, '401', 'world');
  await send(page);
  await expect.poll(async () => (await data(page)).draft?.stageStatus.world).toBe('failed');
  await stopped(page);
  if (isMobile) {
    const sheet = page.locator('dialog.mobile-diagnostics-sheet[open]');
    await sheet.getByRole('button', { name: '关闭资料界面', exact: true }).click();
    await expect(sheet).toHaveCount(0);
  }
  const failed = await data(page);
  expect(failed.draft.failures).toMatchObject([{ stage: 'world', errorCode: 'authorization' }]);
  const stages = ['story', 'entities', 'variables', 'world'];
  expect((await calls(page)).map(row => row.stage)).toEqual(stages);
  expect(wires).toHaveLength(0);
  // The old model can respond again. Any premature recovery would actually commit here.
  await plan(page, 'ok', 'world');
  await open(page, isMobile);
  await ask(page, request);
  await expect(chat(page).locator('.assistant-answer')).toHaveText(answer);
  expect(wires).toHaveLength(4);
  expect(earlyCalls).toEqual(stages);
  expect(earlyGame).toEqual(failed);
  expect(results(wires[1])[0].operation).toMatchObject({ status: 'skipped', changes: [] });
  expect(results(wires[2])).toMatchObject([
    { operation: { status: 'applied' } }, { data: { routes: [{ stage: 'world', model: target }] } },
  ]);
  expect(results(wires[3])).toMatchObject([
    { operation: { status: 'applied', changes: expect.arrayContaining([{ path: '/turnNumber', before: 1, after: 2 }]) } },
    { data: { path: '/turnNumber', value: 2 } },
  ]);
  await waitForCommittedTurn(page, 2);
  const saved = await data(page);
  expect(saved.state.journal).toHaveLength(2);
  expect(saved.state.journal[1].turnId).toBe(failed.draft.turnId);
  expect(saved.state.journal[1].story.narrative).toBe(failed.draft.story.narrative);
  expect((await calls(page)).map(row => row.stage)).toEqual([...stages, target]);
});
