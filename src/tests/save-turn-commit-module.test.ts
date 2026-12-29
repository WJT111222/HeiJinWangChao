import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fingerprint } from '../domain/commands';
import { request, transaction } from '../services/storage/idb';
import { SaveRepository, type TurnCommitResult } from '../services/storage/saveRepository';
import { commitTurn } from '../services/storage/saveTurnCommit';
import { validateTurnCandidates } from '../services/validation/turnCommit';
import { completeDraft, elapsedVariables, submission } from './fixtures/turn';
import { worldState } from './fixtures/world';

const name = 'turn-commit-module', id = 'save-a';
let factory: IDBFactory, db: IDBDatabase, repo: SaveRepository;

beforeEach(async () => {
  factory = new IDBFactory();
  vi.stubGlobal('indexedDB', factory);
  repo = await SaveRepository.open(name, factory);
  await repo.create(worldState());
  db = await request(factory.open(name));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  db.close();
  repo.close();
});

it('使用传入连接，在写事务完成后、释放锁前清理。回执重放及冲突都不再清理', async () => {
  const input = submission(await completeDraft(repo));
  const events: string[] = [];
  const open = vi.spyOn(factory, 'open');
  const start = db.transaction.bind(db);
  const transactions = vi.spyOn(db, 'transaction').mockImplementation((...args) => {
    const tx = start(...args);
    tx.addEventListener('complete', () => events.push(tx.mode));
    tx.addEventListener('abort', () => events.push('abort'));
    return tx;
  });
  vi.stubGlobal('navigator', { locks: {
    async request(key: string, options: LockOptions, work: (lock: object) => Promise<unknown>) {
      expect(options).toEqual({ ifAvailable: true });
      events.push(key);
      try { return await work({}); } finally { events.push('unlock'); }
    },
  } });
  const retire = async (saveId: string) => { events.push('retire:' + saveId); };
  const result: TurnCommitResult = await commitTurn(db, validateTurnCandidates, retire, input, null);
  expect(result.replayed).toBe(false);
  expect(result.state.turnNumber).toBe(1);
  expect(result.draft.baseSaveRevision).toBe(result.state.revision);
  expect(transactions.mock.calls).toEqual([
    [['turnReceipts', 'saveControls'], 'readonly'],
    [['saves', 'drafts', 'turnReceipts', 'turnUndo', 'saveControls', 'workflowInspection'], 'readwrite'],
  ]);
  await expect(commitTurn(db, validateTurnCandidates, retire, input)).resolves.toEqual({ ...result, replayed: true });
  const changed = { ...input, nextAction: '改变计划' };
  await expect(commitTurn(db, validateTurnCandidates, retire, changed, 'old-instance')).rejects.toMatchObject({ code: 'DRAFT_CONFLICT' });
  await expect(commitTurn(db, validateTurnCandidates, retire, changed)).rejects.toMatchObject({ code: 'TURN_CONFLICT' });
  const lock = 'heijin.turn:' + id;
  expect(events).toEqual([
    lock, 'readonly', 'readwrite', 'retire:' + id, 'unlock',
    lock, 'readonly', 'readwrite', 'unlock',
    lock, 'readonly', 'abort', 'unlock',
    lock, 'readonly', 'abort', 'unlock',
  ]);
  expect(open.mock.calls.some(([key]) => key === name)).toBe(false);
});

it('旧请求按原草稿计算摘要，重开后核对历史回合及后继 ID', async () => {
  const input = submission(await completeDraft(repo));
  const first = await repo.commitTurn(input);
  repo.close();
  db.close();
  db = await request(factory.open(name));
  const retire = vi.fn(async () => {});
  const legacy = structuredClone(input);
  Reflect.deleteProperty(legacy.draft, 'useEntityStage');
  delete legacy.draft.entities;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(fingerprint(legacy)));
  const receipt = {
    saveId: id, turnId: input.draft.turnId, requestHash: Buffer.from(digest).toString('hex'),
    revision: first.state.revision, nextTurnId: first.draft.turnId,
  };
  const put = (value: typeof receipt) => transaction(db, ['turnReceipts'], 'readwrite',
    tx => request(tx.objectStore('turnReceipts').put(value)));
  await put(receipt);
  await expect(commitTurn(db, validateTurnCandidates, retire, legacy)).resolves.toEqual({ ...first, replayed: true });
  await expect(commitTurn(db, validateTurnCandidates, retire, input)).rejects.toMatchObject({ code: 'TURN_CONFLICT' });
  for (const wrong of [{ revision: 99 }, { nextTurnId: 'unknown' }]) {
    await put({ ...receipt, ...wrong });
    await expect(commitTurn(db, validateTurnCandidates, retire, legacy)).rejects.toMatchObject({ code: 'CORRUPT_RECEIPT' });
  }
  expect(retire).not.toHaveBeenCalled();
});

it('下一回合 ID 与本轮重复时不发布结算，原稿仍可提交', async () => {
  await repo.commitTurn(submission(await completeDraft(repo)));
  const input = submission(await completeDraft(repo, { variables: await elapsedVariables(repo, '经过一分钟', 60) }));
  const before = await repo.exportRaw(id);
  const retire = vi.fn(async () => {});
  vi.spyOn(crypto, 'randomUUID').mockReturnValueOnce(input.draft.turnId.slice('turn-'.length) as ReturnType<Crypto['randomUUID']>);
  await expect(commitTurn(db, validateTurnCandidates, retire, input)).rejects.toMatchObject({ code: 'DUPLICATE_TURN' });
  expect(await repo.exportRaw(id)).toStrictEqual(before);
  expect(retire).not.toHaveBeenCalled();
  await expect(commitTurn(db, validateTurnCandidates, retire, input)).resolves.toMatchObject({ replayed: false, state: { turnNumber: 2 } });
  expect(retire).toHaveBeenCalledTimes(1);
});
