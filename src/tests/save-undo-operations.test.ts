import { IDBFactory } from 'fake-indexeddb';
import { expect, it, vi } from 'vitest';
import { request, transaction } from '../services/storage/idb';
import { openSaveDatabaseConnection } from '../services/storage/saveDatabaseConnection';
import { recentStoryActions, saveUndoInput, turnComparison, undoStatus, undoTurn } from '../services/storage/saveUndoOperations';
import { clearTurnReceipts } from '../services/storage/turnReceipts';
import { comparisonCheckpoint, turnChangesPair } from './fixtures/turnChanges';

it('五个撤回入口只使用传入连接，查询、恢复及回填各自只开原范围的一笔事务', async () => {
  const db = await openSaveDatabaseConnection('undo-connection', new IDBFactory(), connection => connection);
  const { before, after } = turnChangesPair();
  const { snapshot, control, draft } = comparisonCheckpoint(before, after);
  const { saveId } = after;
  try {
    await transaction(db, ['saves', 'drafts', 'saveControls', 'turnUndo'], 'readwrite', async tx => {
      await request(tx.objectStore('saves').add(after));
      await request(tx.objectStore('drafts').add(draft));
      await request(tx.objectStore('saveControls').add(control));
      await request(tx.objectStore('turnUndo').add(snapshot));
    });
    const opened = vi.spyOn(IDBFactory.prototype, 'open');
    const transactions = vi.spyOn(db, 'transaction');
    expect(await undoStatus(db, saveId)).toMatchObject({ available: 1, memoryPaused: false });
    expect(await recentStoryActions(db, after, 1)).toEqual({ [snapshot.turnId]: snapshot.input });
    expect(await turnComparison(db, after)).toEqual({ available: true, before });
    const result = await undoTurn(db, { saveId, expectedRevision: after.revision, expectedDraft: draft, operationId: 'undo' });
    expect(result.state).toMatchObject({ turnNumber: before.turnNumber, revision: after.revision + 1 });
    expect(result.input).toBe(snapshot.input);
    await saveUndoInput(db, result.draft, '再次编辑');
    expect(await undoStatus(db, saveId)).toMatchObject({ available: 0, memoryPaused: true, input: '再次编辑' });
    const statusRead = [['saves', 'saveControls', 'turnUndo'], 'readonly'];
    expect(transactions.mock.calls).toEqual([
      statusRead, statusRead,
      [['saves', 'drafts', 'saveControls', 'turnUndo'], 'readonly'],
      [['saves', 'drafts', 'turnReceipts', 'turnUndo', 'saveControls', 'workflowInspection'], 'readwrite'],
      [['saves', 'drafts', 'saveControls'], 'readwrite'],
      statusRead,
    ]);
    expect(opened).not.toHaveBeenCalled();
  } finally { vi.restoreAllMocks(); db.close(); }
});

it('回执清理只用调用方事务，按物理键隔离，外层中止后所有回执仍在', async () => {
  const db = await openSaveDatabaseConnection('receipt-keys', new IDBFactory(), connection => connection);
  const saveId = ['broken', 1];
  const other = { saveId: 'broken,1', turnId: 'same' };
  const rows = [other, { saveId, turnId: 'first' }, { saveId, turnId: 'same' }];
  const read = () => transaction(db, ['turnReceipts'], 'readonly', tx => request(tx.objectStore('turnReceipts').getAll()));
  try {
    await transaction(db, ['turnReceipts'], 'readwrite', async tx => {
      for (const row of rows) await request(tx.objectStore('turnReceipts').add(row));
    });
    const transactions = vi.spyOn(db, 'transaction');
    await expect(transaction(db, ['turnReceipts'], 'readwrite', async tx => {
      await clearTurnReceipts(tx, saveId);
      expect(await request(tx.objectStore('turnReceipts').getAll())).toStrictEqual([other]);
      tx.abort();
    })).rejects.toMatchObject({ code: 'TRANSACTION_ABORTED' });
    expect(transactions).toHaveBeenCalledTimes(1);
    expect(await read()).toStrictEqual(rows);
    await transaction(db, ['turnReceipts'], 'readwrite', tx => clearTurnReceipts(tx, saveId));
    expect(await read()).toStrictEqual([other]);
  } finally { vi.restoreAllMocks(); db.close(); }
});
