import { IDBDatabase as FakeDatabase, IDBFactory, IDBIndex, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DataError } from '../domain/common';
import { createTurnDraft } from '../domain/drafts';
import { parseCompression, planCompression } from '../domain/memories/compression';
import { parseNpcSummary, planNpcSummary } from '../domain/memories/npcMemory';
import { emptyPureLove } from '../domain/pureLove/schema';
import { systemShopBasis } from '../domain/systemFlow/shop';
import { createSystemConfig, initializeSystem } from '../domain/systemFlow/templates';
import * as images from '../services/images/library';
import { request, transaction } from '../services/storage/idb';
import { SaveRepository } from '../services/storage/saveRepository';
import { createProfileSave, newCreation } from '../ui/creation/model';
import { defaultSettings } from '../ui/settings/model';
import { reserveStageSession, StageGuard } from '../workflows/stageGuard';
import { compressionState } from './fixtures/compression';
import { npcMemoryState, npcSummaryOutput } from './fixtures/npcMemory';
import { augustOpening } from './fixtures/openingAugust';
import { completeDraft, elapsedVariables, submission } from './fixtures/turn';
import { worldResult, worldState } from './fixtures/world';

const saveId = 'save-a';
const snapshotStores = ['saves', 'drafts', 'saveControls'];
const editorStores = [...snapshotStores, 'workflowInspection'];
const timelineStores = ['saves', 'drafts', 'turnReceipts', 'turnUndo', 'saveControls', 'workflowInspection'];
const memoryStores = ['saves', 'saveControls'];
const snapshotReads = ['saves.get', 'drafts.get', 'saveControls.get'];
const draftWrites = ['workflowInspection.get', 'drafts.put'];
function editorWrites(draft: boolean) {
  return ['saveControls.get', 'saves.put', ...(draft ? draftWrites : []), 'saveControls.put'];
}
type Run = (saves: SaveRepository, signal: AbortSignal) => Promise<unknown>;
type Path = {
  stores: string[];
  requests: string[];
  id?: string;
  readonly?: boolean;
  notify?: boolean;
  signal?: boolean;
  failures?: string[];
};
let repo: SaveRepository, control: SaveRepository, db: IDBDatabase, copy: IDBDatabase;

beforeEach(async () => {
  const factory = new IDBFactory();
  vi.stubGlobal('indexedDB', factory);
  repo = await SaveRepository.open('abort', factory);
  await repo.create({ ...worldState(), saveId: 'save-b' });
  control = await SaveRepository.open('success', factory);
  db = await request(factory.open('abort'));
  copy = await request(factory.open('success'));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  db.close();
  copy.close();
  repo.close();
  control.close();
});

function snapshot(database: IDBDatabase) {
  const names = Array.from(database.objectStoreNames);
  return transaction(database, names, 'readonly', tx => Promise.all(names.map(async name => {
    const store = tx.objectStore(name);
    return { name, keys: await request(store.getAllKeys()), values: await request(store.getAll()) };
  })));
}

// 只给中途的错误请求注入队列异常。末笔中止必须来自真实 IDBRequest 的成功事件。
function failedRequest(store: IDBObjectStore, error: DOMException) {
  const tx = store.transaction as IDBTransaction & {
    _execRequestAsync(input: { source: IDBObjectStore; operation: () => never }): IDBRequest;
  };
  return tx._execRequestAsync({ source: store, operation: () => { throw error; } });
}

async function observe(saves: SaveRepository, run: Run, path: Path, fault?: 'abort' | { fail: number }) {
  const id = path.id ?? saveId;
  const locked = path.stores === editorStores || path.stores === timelineStores;
  const signal = new AbortController().signal;
  const added = vi.spyOn(signal, 'addEventListener'), removed = vi.spyOn(signal, 'removeEventListener');
  const events: string[] = [], requests: string[] = [];
  const lock = vi.fn(async (_name: string, _options: LockOptions, work: (lock: object) => Promise<unknown>) => {
    events.push('lock');
    try { return await work({}); }
    finally { events.push('release'); }
  });
  vi.stubGlobal('navigator', { locks: { request: lock } });
  const transactions = vi.spyOn(FakeDatabase.prototype, 'transaction');
  const changed = vi.spyOn(images, 'notifyImages').mockImplementation(() => { events.push('notify'); });
  const failure = new DOMException('模拟存储请求失败', 'UnknownError');
  const failAt = typeof fault === 'object' ? fault.fail : -1;

  function track(tx: IDBTransaction, name: string, op: IDBRequest) {
    const index = requests.push(name) - 1;
    if (index === 0) {
      tx.addEventListener('abort', () => events.push('abort'));
      tx.addEventListener('complete', () => events.push('complete'));
    }
    op.addEventListener('error', () => events.push(name + ':error'));
    op.addEventListener('success', () => {
      events.push(name + ':success');
      if (fault === 'abort' && index === path.requests.length - 1) tx.abort();
    });
    return op;
  }
  const count = IDBIndex.prototype.count;
  vi.spyOn(IDBIndex.prototype, 'count').mockImplementation(function (this: IDBIndex, key) {
    const store = this.objectStore;
    return track(store.transaction, [store.name, this.name, 'count'].join('.'), count.call(this, key));
  });
  for (const method of ['get', 'put', 'delete'] as const) {
    const original = IDBObjectStore.prototype[method] as (this: IDBObjectStore, ...args: unknown[]) => IDBRequest;
    vi.spyOn(IDBObjectStore.prototype, method).mockImplementation(function (this: IDBObjectStore, ...args: unknown[]) {
      const op = requests.length === failAt ? failedRequest(this, failure) : original.apply(this, args);
      return track(this.transaction, this.name + '.' + method, op);
    });
  }
  const result = run(saves, signal).then(() => { events.push('resolved'); }, error => {
    events.push('rejected');
    throw error;
  });
  if (fault === 'abort') {
    await expect(result).rejects.toBeInstanceOf(DataError);
    await expect(result).rejects.toMatchObject({ code: 'TRANSACTION_ABORTED', message: '事务已回滚' });
  } else if (fault) await expect(result).rejects.toBe(failure);
  else await result;

  const notify = path.notify && !fault;
  expect(requests).toEqual(failAt < 0 ? path.requests : path.requests.slice(0, failAt + 1));
  expect(events).toEqual([
    ...(locked ? ['lock'] : []),
    ...requests.map((name, index) => name + (index === failAt ? ':error' : ':success')),
    fault ? 'abort' : 'complete',
    ...(locked ? ['release'] : []),
    ...(notify ? ['notify'] : []),
    fault ? 'rejected' : 'resolved',
  ]);
  expect(transactions.mock.calls).toEqual([[path.stores, path.readonly ? 'readonly' : 'readwrite']]);
  expect(lock.mock.calls.map(([key, options]) => [key, options])).toEqual(locked ? [['heijin.turn:' + id, { ifAvailable: true }]] : []);
  expect(changed.mock.calls).toEqual(notify ? [[images.imageTimelineChange]] : []);
  expect(added).toHaveBeenCalledTimes(path.signal ? 1 : 0);
  expect(removed.mock.calls).toEqual(added.mock.calls.map(([type, listener]) => [type, listener]));
  reserveStageSession(id).release();
  vi.restoreAllMocks();
  return requests;
}

// 成功对照先在相同原始键值的副本上完成。用实测请求序号区分多次写入同一对象存储的路径。
async function compare(path: Path, run: Run) {
  const before = await snapshot(db);
  expect(before).toHaveLength(17);
  await transaction(copy, before.map(row => row.name), 'readwrite', async tx => {
    for (const { name, keys, values } of before) {
      const store = tx.objectStore(name);
      for (const [i, value] of values.entries())
        await request(store.keyPath === null ? store.add(value, keys[i]) : store.add(value));
    }
  });
  expect(await snapshot(copy)).toStrictEqual(before);
  const requests = await observe(control, run, path);
  await observe(repo, run, { ...path, requests }, 'abort');
  expect(await snapshot(db)).toStrictEqual(before);
  for (const name of path.failures ?? []) {
    const fail = requests.lastIndexOf(name);
    expect(fail).toBeGreaterThan(0);
    await observe(repo, run, path, { fail });
    expect(await snapshot(db)).toStrictEqual(before);
  }
}

it.each([false, true])('loadVariableSnapshot 已有控制记录=%s，末笔成功后中止', async existing => {
  await repo.create(worldState());
  if (existing) await repo.loadVariableSnapshot(saveId);
  await compare({ stores: snapshotStores, requests: existing ? snapshotReads : [...snapshotReads, 'saveControls.put'] },
    saves => saves.loadVariableSnapshot(saveId));
});

async function removeDraft(id = saveId) {
  await transaction(db, ['drafts'], 'readwrite', tx => request(tx.objectStore('drafts').delete(id)));
}

it.each([
  ['savePlayerVariables', '无变化'], ['savePlayerVariables', '有草稿'], ['savePlayerVariables', '无草稿'],
  ['removeListEntry', '有草稿'], ['removeListEntry', '无草稿'],
])('%s %s 末笔成功后中止，正式写入失败不通知', async (method, kind) => {
  await repo.create(worldState());
  await repo.commitTurn(submission(await completeDraft(repo), ''));
  if (kind === '无草稿') await removeDraft();
  const base = await repo.loadVariableSnapshot(saveId);
  const edited = structuredClone(base.state);
  const change = kind !== '无变化';
  if (change) delete edited.npc['npc-a'];
  await compare({ stores: editorStores, notify: change, signal: method === 'savePlayerVariables',
    requests: change ? [...snapshotReads, ...editorWrites(!!base.draft)] : snapshotReads,
    failures: kind === '有草稿' ? ['drafts.put', 'saveControls.put'] : [] },
    (saves, signal) => method === 'removeListEntry'
      ? saves.removeListEntry(base, { kind: 'npc', id: 'npc-a' })
      : saves.savePlayerVariables(base, edited, undefined, signal));
});

it.each([false, true])('updateSystemShop 有草稿=%s，复用调用方的锁，末笔成功后中止', async draft => {
  const state = worldState();
  state.system = initializeSystem(createSystemConfig('faction'));
  await repo.create(state);
  if (draft) await repo.saveDraft(createTurnDraft(saveId, 0, 'turn-a', 'opening', ''), null);
  const basis = systemShopBasis(await repo.loadGame(saveId));
  await compare({ stores: editorStores, requests: [...snapshotReads, ...editorWrites(draft)] },
    saves => new StageGuard().run(saveId, () => saves.updateSystemShop(basis, { kind: 'restock', products: [
      { id: 'note', name: '口袋本', description: '记事用', price: 10, delivery: { kind: 'item', name: '口袋本', quantity: 1 } },
    ] }, 'operation')));
});

it.each(['无变化', '有草稿', '无草稿'])('setManualPartner %s 末笔成功后中止', async kind => {
  const change = kind !== '无变化';
  const state = worldState();
  state.relationshipMode = 'pureLove';
  state.pureLove = emptyPureLove();
  state.haremGenderPreference = 'any';
  state.contactNpcIds = ['npc-a'];
  Object.assign(state.npc['npc-a'], { age: 25, gender: 'female', phoneContact: { status: 'known' } });
  await repo.create(state);
  const variables = await elapsedVariables(repo, '经过一分钟', 60);
  await repo.commitTurn(submission(await completeDraft(repo, { variables }), ''));
  if (kind === '无草稿') await removeDraft();
  const base = await repo.loadGame(saveId);
  await compare({ stores: editorStores, requests: change ? [...snapshotReads, ...editorWrites(!!base.draft)] : snapshotReads },
    saves => saves.setManualPartner(base, change ? { npcId: 'npc-a', identityKey: 'identity-npc-a' } : null));
});

async function management(kind: '无草稿' | '草稿' | '诊断') {
  const state = await repo.create(worldState());
  if (kind === '草稿') await repo.saveDraft(createTurnDraft(saveId, 0, 'turn-a', 'opening', ''), null);
  if (kind === '诊断') await completeDraft(repo, {
    world: { ...worldResult(), settlement: { accepted: 0, skipped: [
      { commandIndex: 0, groupIndex: 0, group: 'worldCommands', reason: 'permission', category: 'person',
        detail: { action: 'edit', rule: 'actor_permission', partial: false } },
    ] } },
  });
  const draft = await repo.loadDraft(saveId);
  return { saveId, expectedRevision: 0, expectedManagementRevision: 0,
    expectedDraftRevision: draft?.draftRevision, expectedTurnId: draft?.turnId, operationId: 'once',
    npcId: 'scene', identityKey: state.npc.scene.identityKey, choice: 'special' as const };
}

it.each(['无草稿', '草稿', '诊断', '重放'] as const)('setNpcImportance %s 末笔成功后中止，正式请求失败完整回滚', async kind => {
  const input = await management(kind === '重放' ? '草稿' : kind);
  if (kind === '重放') await repo.setNpcImportance(input);
  const persist = kind === '无草稿' ? [] : kind === '草稿' ? draftWrites : [
    'workflowInspection.get', 'saveControls.get', 'drafts.get', 'drafts.put', 'saveControls.get', 'drafts.get', 'workflowInspection.put',
  ];
  await compare({ stores: timelineStores,
    requests: kind === '重放' ? snapshotReads : [...snapshotReads, 'saves.put', ...persist, 'saveControls.put'],
    failures: kind === '诊断' ? ['drafts.put', 'saveControls.put'] : [] }, saves => saves.setNpcImportance(input));
});

it.each([false, true])('setHaremGenderPreference 有草稿=%s，末笔成功后中止', async draft => {
  const { expectedDraftRevision, expectedTurnId } = await management(draft ? '草稿' : '无草稿');
  await compare({ stores: timelineStores, requests: [...snapshotReads, 'saves.put', ...(draft ? draftWrites : []), 'saveControls.put'] },
    saves => saves.setHaremGenderPreference({ saveId, expectedRevision: 0, expectedDraftRevision, expectedTurnId, preference: 'any' }));
});

it.each(['setNpcImportance', 'setNpcImportance 重放', 'setHaremGenderPreference'])('%s 的旧档补写与末笔中止一起回滚', async method => {
  const input = await management('草稿');
  const replay = method === 'setNpcImportance 重放';
  if (replay) await repo.setNpcImportance(input);
  const state = await repo.load(saveId);
  delete state.openingCityId;
  await transaction(db, ['saves'], 'readwrite', tx => request(tx.objectStore('saves').put(state)));
  const { expectedDraftRevision, expectedTurnId } = input;
  await compare({ stores: timelineStores, failures: ['saves.put'],
    requests: ['saves.get', 'saves.put', 'drafts.get', 'saveControls.get',
      ...(replay ? [] : ['saves.put', ...draftWrites, 'saveControls.put'])] },
    saves => method !== 'setHaremGenderPreference' ? saves.setNpcImportance(input)
      : saves.setHaremGenderPreference({ saveId, expectedRevision: 0, expectedDraftRevision, expectedTurnId, preference: 'any' }));
});

it.each(['none', 'repair', 'change', 'change-no-draft'])('setOpeningTimeZone %s 末笔成功后中止，草稿写入异常完整回滚', async kind => {
  const form = { ...newCreation(), ...structuredClone(augustOpening.form) };
  const state = await createProfileSave(repo, form, defaultSettings());
  if (kind === 'repair') {
    const profile = state.openingCityProfile!;
    if (!('geography' in profile)) throw new Error('缺少国际快照');
    profile.geography.timeZone = 'US/Pacific';
    state.locations[state.protagonist.locationId].timeZone = augustOpening.timeZone;
    await transaction(db, ['saves'], 'readwrite', tx => request(tx.objectStore('saves').put(state)));
  }
  if (kind === 'change-no-draft') await removeDraft(state.saveId);
  const base = await repo.loadVariableSnapshot(state.saveId);
  const writes = kind === 'none' ? [] : editorWrites(kind === 'change');
  await compare({ stores: timelineStores, id: state.saveId, requests: [...snapshotReads, 'turnReceipts.saveId.count', ...writes],
    failures: kind === 'change' ? ['drafts.put', 'saveControls.put'] : [] },
    saves => saves.setOpeningTimeZone(base, kind.startsWith('change') ? 'UTC' : augustOpening.timeZone));
});

it.each(['loadMemoryStatus', 'checkMemoryLineage', 'loadMemoryContext 初始化', 'loadMemoryContext 已有控制行'])('%s 末笔成功后中止', async kind => {
  await repo.create(worldState());
  const path = { stores: memoryStores, requests: ['saves.get', 'saveControls.get'] };
  if (kind === 'loadMemoryStatus') return compare({ ...path, readonly: true }, saves => saves.loadMemoryStatus(saveId));
  if (kind === 'loadMemoryContext 初始化') path.requests.push('saveControls.put');
  else {
    const { lineage } = await repo.loadMemoryContext(saveId);
    if (kind === 'checkMemoryLineage') return compare({ ...path, readonly: true }, saves => saves.checkMemoryLineage(lineage));
  }
  await compare(path, saves => saves.loadMemoryContext(saveId));
});

it.each([
  ['saveMemoryCompression', false], ['saveMemoryCompression', true],
  ['saveNpcSummary', false], ['saveNpcSummary', true],
] as const)('%s 兼容补写=%s 末笔成功后中止或写回失败均不留部分修改', async (kind, legacy) => {
  const state = kind === 'saveNpcSummary' ? npcMemoryState() : compressionState();
  await transaction(db, ['saves'], 'readwrite', tx => request(tx.objectStore('saves').put({
    ...state, openingCityId: legacy ? undefined : 'chongqing',
  })));
  const { lineage, state: current } = await repo.loadMemoryContext(saveId);
  const path = { stores: memoryStores, signal: true, failures: ['saves.put'],
    requests: ['saveControls.get', 'saves.get', ...(legacy ? ['saves.put'] : []), 'saves.put'] };
  if (kind === 'saveNpcSummary') {
    const batch = planNpcSummary(current, 'npc-a')!;
    const output = parseNpcSummary(JSON.stringify(npcSummaryOutput(batch)), batch, 'npc-summary');
    await compare(path, (saves, signal) => saves.saveNpcSummary(batch, output, lineage, signal));
  } else {
    const batch = planCompression(current)!;
    const output = parseCompression(JSON.stringify({ summary: '已经发生的事实、承诺和修正过程已按先后保留。',
      importantEvents: ['一次有来源的约定与后续。'] }), batch, 'new-summary');
    await compare(path, (saves, signal) => saves.saveMemoryCompression(batch, output, lineage, signal));
  }
});

it.each([
  ['get', '请求失败'], ['put', '请求失败'], ['get', '中断'], ['put', '中断'],
] as const)('setNpcImportance 可选诊断 %s %s，仅诊断中断导致回滚时去掉诊断库重做', async (method, mode) => {
  const input = await management('诊断');
  const before = await repo.exportRaw(saveId);
  expect(before.records.workflowInspection).toHaveLength(1);
  const tx = vi.spyOn(FakeDatabase.prototype, 'transaction');
  const original = IDBObjectStore.prototype[method] as (this: IDBObjectStore, ...args: unknown[]) => IDBRequest;
  let injected = 0;
  vi.spyOn(IDBObjectStore.prototype, method).mockImplementation(function (this: IDBObjectStore, ...args: unknown[]) {
    if (this.name !== 'workflowInspection') return original.apply(this, args);
    injected++;
    if (mode === '请求失败') return failedRequest(this, new DOMException('模拟诊断请求失败', 'UnknownError'));
    const pending = original.apply(this, args);
    this.transaction.abort();
    return pending;
  });
  const result = await repo.setNpcImportance(input);
  expect(injected).toBe(1);
  expect(tx.mock.calls).toEqual([
    [timelineStores, 'readwrite'],
    ...(mode === '中断' ? [[timelineStores.filter(name => name !== 'workflowInspection'), 'readwrite']] : []),
  ]);
  vi.restoreAllMocks();
  reserveStageSession(saveId).release();
  expect(result.replayed).toBe(false);
  expect(result.state.npcManagementRevision).toBe(1);
  expect(result.draft!.draftRevision).toBe(input.expectedDraftRevision! + 1);
  expect((await repo.loadGame(saveId)).state).toStrictEqual(result.state);
  expect((await repo.exportRaw(saveId)).records.workflowInspection).toStrictEqual(before.records.workflowInspection);
});

it('savePlayerVariables 可选诊断读取中主动取消，不降级、不通知、整笔回滚', async () => {
  await repo.create(worldState());
  await repo.commitTurn(submission(await completeDraft(repo), ''));
  const base = await repo.loadVariableSnapshot(saveId);
  const edited = structuredClone(base.state);
  delete edited.npc['npc-a'];
  const before = await snapshot(db);
  const controller = new AbortController();
  const tx = vi.spyOn(FakeDatabase.prototype, 'transaction');
  const changed = vi.spyOn(images, 'notifyImages');
  const original = IDBObjectStore.prototype.get;
  vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (this: IDBObjectStore, key) {
    const pending = original.call(this, key);
    if (this.name === 'workflowInspection') controller.abort();
    return pending;
  });
  await expect(repo.savePlayerVariables(base, edited, undefined, controller.signal)).rejects.toMatchObject({
    name: 'InvalidStateError', code: 11,
  });
  expect(controller.signal.aborted).toBe(true);
  expect(tx.mock.calls).toEqual([[editorStores, 'readwrite']]);
  expect(changed).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  reserveStageSession(saveId).release();
  expect(await snapshot(db)).toStrictEqual(before);
});

it('快照键校验同步抛错，商城、变量和记忆输入错误仍异步拒绝，均不打开事务', async () => {
  const state = worldState();
  const tx = vi.spyOn(FakeDatabase.prototype, 'transaction');
  expect(() => repo.loadVariableSnapshot('')).toThrow();
  await expect(repo.savePlayerVariables({ state: { ...state, saveId: '' } }, state)).rejects.toThrow();
  await expect(repo.updateSystemShop(systemShopBasis({ state }), { kind: 'convertAttention' }, '')).rejects.toThrow();
  const lineage = { saveId, epoch: 'epoch' };
  const batch = planCompression(compressionState())!;
  const entry = parseCompression(JSON.stringify({ summary: '旧约定', importantEvents: ['保管钥匙。'] }), batch, 'summary');
  await expect(repo.saveMemoryCompression({ ...batch, saveId: '' }, entry, lineage)).rejects.toThrow();
  await expect(repo.saveNpcSummary({ ...planNpcSummary(npcMemoryState(), 'npc-a')!, saveId: '' }, [], lineage)).rejects.toThrow();
  expect(tx).not.toHaveBeenCalled();
});
