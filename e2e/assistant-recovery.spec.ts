import { calls, data, plan, send, stopped } from './helpers/actionRecovery';
import { ask, askTools, chat, credential, open, prepare, read, results } from './helpers/assistantActions';
import { waitForCommittedTurn } from './helpers/gameLayout';
import { expect, test } from './helpers/test';

test('助手根据场外 401 证据仅继续未完成阶段，按新委托撤回并核实回合', async ({ page, isMobile }) => {
  const repaired = '已继续场外阶段并结算，当前为第 2 回合。';
  const undone = '已撤回上一回合，当前为第 1 回合。';
  const wires = await prepare(page, (_, round) => {
    switch (round) {
      case 1: return askTools({ id: 'diagnose', name: 'diagnostics_get', args: { stage: 'world' } },
        { id: 'candidate', name: 'workflow_status', args: {} });
      case 2: return askTools({ id: 'resume', name: 'workflow_resume', args: {} });
      case 3: return askTools({ id: 'duplicate', name: 'workflow_resume', args: {} }, read('result', '/turnNumber'));
      case 4: return repaired;
      case 5: return askTools({ id: 'undo', name: 'workflow_undo', args: {} });
      case 6: return askTools(read('restored', '/turnNumber'));
      default: return undone;
    }
  });
  const original = await data(page);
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
  expect(failed.state).toEqual(original.state);
  expect(failed.draft.stageStatus).toEqual({ story: 'ready', entities: 'ready', variables: 'ready', world: 'failed' });
  expect(failed.draft.failures).toMatchObject([{ stage: 'world', errorCode: 'authorization' }]);
  const stages = ['story', 'entities', 'variables', 'world'];
  expect((await calls(page)).map(row => row.stage)).toEqual(stages);
  expect(wires).toHaveLength(0);

  await plan(page, 'ok', 'world');
  await open(page, isMobile);
  await ask(page, '请诊断场外与网络失败的原因，直接继续未完成阶段并结算，完成后核对当前回合。');
  await waitForCommittedTurn(page, 2);
  await expect(chat(page).locator('.assistant-answer')).toHaveText(repaired);
  const [diagnostic, workflow] = results(wires[1]);
  expect(diagnostic.data.requests).toContainEqual(expect.objectContaining({
    stage: 'world', httpStatus: 401, status: 'failed', errorCode: 'authorization',
  }));
  expect(workflow.data.draft).toMatchObject({ settled: false, stageStatus: failed.draft.stageStatus });
  expect(results(wires[2])[0].operation).toMatchObject({
    status: 'applied', changes: expect.arrayContaining([{ path: '/turnNumber', before: 1, after: 2 }]),
  });
  expect(results(wires[3])).toMatchObject([
    { operation: { replayed: true } }, { data: { path: '/turnNumber', value: 2 } },
  ]);
  const saved = await data(page);
  expect(saved.state.journal).toHaveLength(2);
  expect(saved.state.journal[1].story.narrative).toBe(failed.draft.story.narrative);
  expect(saved.state.journal[1].turnId).toBe(failed.draft.turnId);
  expect((await calls(page)).map(row => row.stage)).toEqual([...stages, 'world']);

  await ask(page, '请撤回刚刚结算的上一回合，核对当前回合。');
  await expect(chat(page).locator('.assistant-answer').last()).toHaveText(undone);
  expect(results(wires[5])[0].operation).toMatchObject({
    status: 'applied', changes: expect.arrayContaining([{ path: '/turnNumber', before: 2, after: 1 }]),
  });
  expect(results(wires[6])[0].data).toMatchObject({ path: '/turnNumber', value: 1 });
  const restored = await data(page);
  expect(restored.state.turnNumber).toBe(1);
  expect(restored.state.journal).toEqual(original.state.journal);
  expect((await calls(page)).map(row => row.stage)).toEqual([...stages, 'world']);
  expect(wires).toHaveLength(7);
  expect(JSON.stringify(wires)).not.toContain(credential);
  expect(JSON.stringify(wires)).not.toContain('synthetic-not-a-key');
});
