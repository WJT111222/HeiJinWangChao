import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ZodError } from 'zod';
import { request, transaction } from '../services/storage/idb';
import { SaveRepository } from '../services/storage/saveRepository';
import type { SaveControl } from '../services/storage/turnUndo';
import { legacyMoneyFixture } from './fixtures/legacyMoney';
import { completeDraft, elapsedVariables, submission } from './fixtures/turn';
import { worldState } from './fixtures/world';

const saveId = 'save-a';
let repo: SaveRepository, db: IDBDatabase;

beforeEach(async () => {
  const factory = new IDBFactory();
  repo = await SaveRepository.open('undo-contracts', factory);
  db = await request(factory.open('undo-contracts'));
  await repo.create(worldState());
});
afterEach(() => {
  vi.restoreAllMocks();
  db.close();
  repo.close();
});

function put(store: string, row: unknown) {
  return transaction(db, [store], 'readwrite', tx => request(tx.objectStore(store).put(row)));
}

async function timeline() {
  for (const action of ['', '甲', '乙']) {
    if (action) await repo.bindTurnAction((await repo.loadDraft(saveId))!, action, true, true);
    const variables = await elapsedVariables(repo, '整理资料', 60);
    await repo.commitTurn(submission(await completeDraft(repo, { variables }), ''));
  }
  const { state, draft } = await repo.loadGame(saveId);
  return { state, undo: { saveId, expectedRevision: state.revision, expectedDraft: draft, operationId: 'undo-1' } };
}

it('行动窗口按原后缀取值，单个坏行只跳过该行，索引断链则整组返回无原型空表', async () => {
  const { state } = await timeline();
  const [, a, b] = state.journal;
  expect(await repo.recentStoryActions(state, 0)).toEqual({ [a.turnId]: '甲', [b.turnId]: '乙' });
  const { records } = await repo.exportRaw(saveId);
  const row = records.turnUndo!.find(item => Array.isArray(item.key) && item.key[1] === b.turnId)!;
  await put('turnUndo', { ...row.value as object, beforeTurnId: 'unrelated' });
  expect(await repo.recentStoryActions(state, 2)).toEqual({ [a.turnId]: '甲' });
  expect(await repo.recentStoryActions(state, 1)).toEqual({});
  const control = records.saveControls![0].value as SaveControl;
  control.records[1].beforeTurnId = 'unrelated';
  await put('saveControls', control);
  const actions = await repo.recentStoryActions(state, 2);
  expect(Object.getPrototypeOf(actions)).toBeNull();
  expect(Object.keys(actions)).toEqual([]);
  expect(await repo.turnComparison(state)).toEqual({ available: false, reason: 'chain' });
});

it('控制行损坏时比较返回 corrupt，状态、行动和撤回仍抛解析异常，不修复原记录', async () => {
  const { state, undo } = await timeline();
  const control = (await repo.exportRaw(saveId)).records.saveControls![0].value as SaveControl;
  await put('saveControls', { ...control, memoryPaused: 'false' });
  const before = await repo.exportRaw(saveId);
  expect(await repo.turnComparison(state)).toEqual({ available: false, reason: 'corrupt' });
  await expect(repo.undoStatus(saveId)).rejects.toBeInstanceOf(ZodError);
  await expect(repo.recentStoryActions(state, 2)).rejects.toBeInstanceOf(ZodError);
  await expect(repo.undoTurn(undo)).rejects.toBeInstanceOf(ZodError);
  expect(await repo.exportRaw(saveId)).toStrictEqual(before);
});

it('只有撤回待输入时可回填，同一草稿连续编辑保留顺序、空白和长度边界', async () => {
  const { undo } = await timeline();
  await expect(repo.saveUndoInput(undo.expectedDraft!, '抢写')).rejects.toMatchObject({
    code: 'DRAFT_CONFLICT', message: '不是撤回后的待输入状态',
  });
  const { draft } = await repo.undoTurn(undo);
  const before = await repo.loadGame(saveId);
  const input = ' \n' + '字'.repeat(99996) + '\t ';
  await Promise.all([repo.saveUndoInput(draft, '先写'), repo.saveUndoInput(draft, input)]);
  await expect(repo.saveUndoInput(draft, input + '字')).rejects.toBeInstanceOf(ZodError);
  expect((await repo.undoStatus(saveId)).input).toBe(input);
  expect(await repo.loadGame(saveId)).toStrictEqual(before);
  const bound = await repo.bindTurnAction(draft, '新行动', true, true);
  await expect(repo.saveUndoInput(bound, '覆盖')).rejects.toMatchObject({
    code: 'DRAFT_CONFLICT', message: '输入草稿已经变化',
  });
  expect(await repo.loadDraft(saveId)).toStrictEqual(bound);
});

it('旧档只读不落盘，回填指纹冲突回滚同笔存档补写，成功时才一同提交', async () => {
  const { undo } = await timeline();
  const { state, draft } = await repo.undoTurn(undo);
  const legacy = legacyMoneyFixture({ ...state, schemaVersion: 14 });
  delete legacy.openingCityId;
  await put('saves', legacy);
  const before = await repo.exportRaw(saveId);
  const projected = await repo.load(saveId);
  expect((await repo.undoStatus(saveId)).input).toBe('乙');
  expect(await repo.recentStoryActions(projected, 1)).toEqual({ [state.journal[1].turnId]: '甲' });
  expect((await repo.turnComparison(projected)).available).toBe(true);
  expect(await repo.exportRaw(saveId)).toStrictEqual(before);
  const writes = vi.spyOn(IDBObjectStore.prototype, 'put');
  await expect(repo.saveUndoInput({ ...draft, useWorldStage: !draft.useWorldStage }, '冲突'))
    .rejects.toMatchObject({ code: 'DRAFT_CONFLICT' });
  expect(writes.mock.calls).toStrictEqual([[projected]]);
  expect(await repo.exportRaw(saveId)).toStrictEqual(before);
  await repo.saveUndoInput(draft, '成功');
  const { records } = await repo.exportRaw(saveId);
  expect(records.saves[0].value).toStrictEqual(projected);
  expect(records.saveControls![0].value).toMatchObject({ input: '成功' });
});

it('重放先核对实例，读取当前回填且不重复撤回，改绑后旧操作失效', async () => {
  const { undo } = await timeline();
  const result = await repo.undoTurn(undo);
  await repo.saveUndoInput(result.draft, '已编辑');
  const before = await repo.exportRaw(saveId);
  await expect(repo.undoTurn({ ...undo, expectedInstance: 'stale' })).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
  const replay = await repo.undoTurn({ ...undo, expectedManagementRevision: 999 });
  expect(replay).toStrictEqual({ state: result.state, draft: result.draft, input: '已编辑', replayed: true });
  expect(await repo.exportRaw(saveId)).toStrictEqual(before);
  const bound = await repo.bindTurnAction(result.draft, '继续', true, true);
  await expect(repo.undoTurn(undo)).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
  expect(await repo.loadDraft(saveId)).toStrictEqual(bound);
  expect((await repo.undoStatus(saveId)).available).toBe(1);
});

it('备份覆盖保持相同 revision 时，旧实例先于草稿和恢复点检查失效', async () => {
  const { undo } = await timeline();
  const [entry] = await repo.exportBackup([saveId]);
  await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation, { overwrite: true });
  const current = await repo.loadGame(saveId);
  expect(current.state.revision).toBe(undo.expectedRevision);
  expect(current.instance).toBeTruthy();
  const before = await repo.exportRaw(saveId);
  await expect(repo.undoTurn({ ...undo, expectedInstance: null })).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
  await expect(repo.undoTurn(undo)).rejects.toMatchObject({ code: 'DRAFT_CONFLICT' });
  expect(await repo.exportRaw(saveId)).toStrictEqual(before);
});
