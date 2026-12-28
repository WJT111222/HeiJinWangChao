import { IDBFactory } from 'fake-indexeddb';
import { expect, it, vi } from 'vitest';
import { createTurnDraft } from '../domain/drafts';
import { request, transaction } from '../services/storage/idb';
import { openSaveDatabaseConnection } from '../services/storage/saveDatabaseConnection';
import { bindTurnAction, deleteDraft, loadDraft, saveDraft, saveRecoveredStory } from '../services/storage/saveDraftOperations';
import { issue194 } from './fixtures/issue194';

it('内部入口仅使用传入连接，重置后旧草稿不可恢复，显式物理删除不影响正式档', async () => {
  const factory = new IDBFactory();
  const db = await openSaveDatabaseConnection('draft-connection', factory, connection => connection);
  const { state, draft, source } = issue194();
  const { saveId } = state;
  try {
    await transaction(db, ['saves'], 'readwrite', tx => request(tx.objectStore('saves').add(state)));
    const opened = vi.spyOn(factory, 'open');
    const initial = createTurnDraft(saveId, state.revision, draft.turnId, 'regular', '');
    const saved = await saveDraft(db, initial, null);
    expect(saved).toStrictEqual(initial);
    const bound = await bindTurnAction(db, saved, ' 看消息 ', true, false, false);
    expect(bound).toMatchObject({ userInput: '看消息', turnId: draft.turnId, draftRevision: 1 });
    await deleteDraft(db, saveId, 1, bound);
    const reset = await loadDraft(db, saveId);
    expect(reset).toMatchObject({
      draftRevision: 2, userInput: '', useEntityStage: false, useVariableStage: true, useWorldStage: false,
    });
    expect(reset!.turnId).not.toBe(bound.turnId);
    await expect(saveRecoveredStory(db, draft, draft.story!, {
      eventId: source.id, entryId: source.protagonistEntry.id, notificationOnly: true, finishReading: true,
    })).rejects.toMatchObject({ code: 'DRAFT_CONFLICT', message: '草稿已被其他操作更新' });
    expect(await loadDraft(db, saveId)).toStrictEqual(reset);
    await deleteDraft(db, saveId, 2);
    expect(await loadDraft(db, saveId)).toBeUndefined();
    expect(await transaction(db, ['saves'], 'readonly', tx => request(tx.objectStore('saves').get(saveId))))
      .toStrictEqual(state);
    expect(opened).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
    db.close();
  }
});
