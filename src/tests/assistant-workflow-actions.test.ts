import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { ActionContext } from '../assistant/actions';
import { type WorkflowActions, workflowActions } from '../assistant/actions/workflow';
import { registerTools } from '../assistant/tools';
import { rerollStory } from '../domain/drafts';
import { SaveRepository } from '../services/storage/saveRepository';
import { defaultSettings } from '../ui/settings/model';
import { completeDraft, elapsedVariables, saveFixtureStory, submission } from './fixtures/turn';
import { worldNarrative, worldState } from './fixtures/world';

const saveId = 'save-a';
const input = '沿江走一走';

async function start() {
  const repo = await SaveRepository.open('assistant-workflow', new IDBFactory());
  onTestFinished(() => repo.close());
  await repo.create(worldState());
  const first = await completeDraft(repo, { variables: await elapsedVariables(repo, input, 60) });
  await repo.commitTurn(submission(first, input));
  return repo;
}

async function settle(repo: SaveRepository) {
  const draft = await completeDraft(repo, { variables: await elapsedVariables(repo, input, 300) });
  return repo.commitTurn(submission(draft, ''));
}

async function page(repository: SaveRepository) {
  const basis = await repository.loadGame(saveId);
  const actions: WorkflowActions = { ...basis, stages: {} };
  const workflow = {
    diagnosticScope: { saveRef: saveId, turnRef: basis.draft!.turnId }, entries: [], workflowLabel: '',
    diagnosticRecovery: '', busy: false, actions,
  };
  const context: ActionContext = {
    scope: { saveId, createdAt: basis.state.createdAt, instance: basis.instance }, repository,
    settings: defaultSettings, game: async () => basis, workflow, question: '继续本回合',
    secrets: [], allowDiary: false, allowRequestContent: false, onVariablesSaved: vi.fn(), saveSettings: vi.fn(),
  };
  const controller = new AbortController();
  const tools = registerTools(workflowActions(context));
  const run = async (name = 'workflow_resume', args = {}) =>
    (await tools.find(name)!.run(args, controller.signal)).evidence.operation!;
  const story = () => saveFixtureStory(repository, rerollStory(basis.draft!, {
    turnKind: 'regular', narrative: worldNarrative, summary: '散步', variableGuide: [],
  }), basis.draft!.draftRevision);
  return { basis, workflow, actions, controller, run, story };
}

it('确认正式结算的实际回合，撤回走存档恢复点、取消记忆并回填原行动', async () => {
  const repo = await start();
  const first = await page(repo);
  first.actions.resume = { start: async receipt => { receipt.committed = await settle(repo); }, cancel: vi.fn() };
  expect(await first.run()).toMatchObject({ status: 'applied', changes: expect.arrayContaining([
    { path: '/turnNumber', before: 1, after: 2 },
  ]) });
  const second = await page(repo);
  const cancelMemory = vi.fn(), onUndone = vi.fn();
  second.actions.undo = { cancelMemory, onUndone };
  expect(await second.run('workflow_undo')).toMatchObject({ status: 'applied', changes: expect.arrayContaining([
    { path: '/turnNumber', before: 2, after: 1 },
  ]) });
  expect(cancelMemory).toHaveBeenCalledOnce();
  expect(onUndone).toHaveBeenCalledWith(expect.objectContaining({ input, replayed: false }));
  expect((await repo.load(saveId)).journal).toEqual(first.basis.state.journal);
  expect((await repo.undoStatus(saveId)).available).toBe(0);
});

it('仅补算指定候选不自动结算，也不回落到可计费的全流程', async () => {
  const repo = await start();
  const { actions, basis, run, story } = await page(repo);
  const startAll = vi.fn();
  actions.resume = { start: startAll, cancel: vi.fn() };
  actions.stages.story = { start: async receipt => { receipt.saved = await story(); }, cancel: vi.fn() };
  expect((await run('workflow_resume', { stage: 'world' })).status).toBe('failed');
  expect(await run('workflow_resume', { stage: 'story' })).toMatchObject({ status: 'applied', changes: expect.arrayContaining([
    { path: '/draft/stageStatus/story', before: 'pending', after: 'ready' },
  ]) });
  expect(startAll).not.toHaveBeenCalled();
  expect(await repo.load(saveId)).toEqual(basis.state);
  expect((await repo.loadDraft(saveId))?.story?.narrative).toBe(worldNarrative);
});

it('中止保留已保存候选，明确未完成正式结算', async () => {
  const repo = await start();
  const { actions, run, story, controller } = await page(repo);
  const cancel = vi.fn();
  actions.resume = { cancel, start: async receipt => {
    receipt.saved = await story();
    controller.abort();
    receipt.failure = '已停止';
  } };
  expect(await run()).toMatchObject({ status: 'partial', detail: expect.stringContaining('未正式结算') });
  expect(cancel).toHaveBeenCalledOnce();
  expect((await repo.load(saveId)).turnNumber).toBe(1);
});

it('停止发生在事务已提交后仍展示完成回执，其他标签页推进则不能冒领成功', async () => {
  const repo = await start();
  const good = await page(repo);
  const other = await page(repo);
  good.actions.resume = { cancel: vi.fn(), start: async receipt => {
    receipt.committed = await settle(repo);
    good.controller.abort();
  } };
  other.actions.resume = { cancel: vi.fn(), start: async receipt => { receipt.failure = '版本冲突'; } };
  expect((await good.run()).status).toBe('applied');
  expect((await other.run()).status).toBe('unknown');
});

it('页面切换、候选已变或已有玩家操作均不启动旧请求', async () => {
  const repo = await start();
  const { actions, workflow, run, basis } = await page(repo);
  const request = vi.fn();
  actions.resume = { start: request, cancel: vi.fn() };
  workflow.busy = true;
  expect((await run()).status).toBe('failed');
  workflow.busy = false;
  actions.instance = 'overwritten';
  expect((await run()).status).toBe('failed');
  actions.instance = basis.instance;
  actions.draft = { ...basis.draft!, userInput: '改为回家' };
  expect((await run()).status).toBe('failed');
  expect(request).not.toHaveBeenCalled();
});

it('撤回事务内再次核对同名存档实例、手动编辑版本及中止信号，不消耗恢复点', async () => {
  const repo = await start();
  const { state, draft } = await settle(repo);
  const request = { saveId, expectedRevision: state.revision, expectedDraft: draft, operationId: 'undo-mismatch' };
  await expect(repo.undoTurn({ ...request, expectedInstance: 'old' })).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
  await expect(repo.undoTurn({ ...request, expectedManagementRevision: (state.npcManagementRevision ?? 0) + 1 }))
    .rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
  await expect(repo.undoTurn({ ...request, signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' });
  expect(await repo.load(saveId)).toEqual(state);
  expect((await repo.undoStatus(saveId)).available).toBe(1);
});

it('撤回的草稿写入成功后、事务提交前中止，恢复点和原结算回执与存档一起保留', async () => {
  const repo = await start();
  const second = submission(await completeDraft(repo, { variables: await elapsedVariables(repo, input, 300) }), '');
  await repo.commitTurn(second);
  const { actions, basis, run, controller } = await page(repo);
  const before = await repo.undoStatus(saveId);
  const onUndone = vi.fn();
  actions.undo = { cancelMemory: vi.fn(), onUndone };
  const put = IDBObjectStore.prototype.put;
  const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: InstanceType<typeof IDBObjectStore>, ...args: Parameters<typeof put>
  ) {
    const request = put.apply(this, args);
    if (this.name === 'drafts') request.addEventListener('success', () => controller.abort(), { once: true });
    return request;
  });
  try {
    expect(await run('workflow_undo')).toMatchObject({
      status: 'failed', changes: [], detail: expect.stringContaining('未撤回'),
    });
  } finally { spy.mockRestore(); }
  expect(controller.signal.aborted).toBe(true);
  expect(onUndone).not.toHaveBeenCalled();
  expect(await repo.loadGame(saveId)).toEqual(basis);
  expect(await repo.undoStatus(saveId)).toEqual(before);
  expect((await repo.commitTurn(second)).replayed).toBe(true);
  const retry = await page(repo);
  retry.actions.undo = actions.undo;
  expect((await retry.run('workflow_undo')).status).toBe('applied');
  expect(onUndone).toHaveBeenCalledOnce();
  expect((await repo.load(saveId)).turnNumber).toBe(1);
});
