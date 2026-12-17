import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { configureTurnStages, rerollStory } from '../domain/drafts';
import { changeManualPartner } from '../domain/pureLove/apply';
import { lastDiaryAt, type DiaryRequest } from '../domain/pureLove/diaryRequest';
import { emptyPureLove, type PureLoveChange } from '../domain/pureLove/schema';
import { parseBackup, serializeBackup } from '../services/storage/backup';
import { SaveRepository } from '../services/storage/saveRepository';
import { game, npc } from './fixtures/game';
import { completeDraft, elapsedVariables, saveFixtureStory, submission } from './fixtures/turn';
import { worldResult } from './fixtures/world';

const dbName = 'diary-storage', saveId = 'save-a';
const first = { npcId: 'a', identityKey: 'identity-a' };
const other = { npcId: 'b', identityKey: 'identity-b' };
const reason = '借着雨声记下换工作后的感受。';
const body = '  回家时还下着雨。\r\n\r\n' + '我买了束栀子。'.repeat(180) + '\n';
let factory: IDBFactory, repo: SaveRepository;

beforeEach(async () => {
  factory = new IDBFactory();
  repo = await SaveRepository.open(dbName, factory);
});
afterEach(() => { repo.close(); vi.restoreAllMocks(); });

async function tab() {
  const connection = await SaveRepository.open(dbName, factory);
  onTestFinished(() => connection.close());
  return connection;
}

async function create(person = first) {
  const state = game();
  state.relationshipMode = 'pureLove';
  state.pureLove = emptyPureLove();
  state.haremGenderPreference = 'any';
  state.contactNpcIds = ['a', 'b'];
  state.npc.a = { ...npc('a'), name: '林青', age: 27, gender: 'female', appearedInStory: true };
  state.npc.b = { ...npc('b'), name: '周清', age: 28, gender: 'male', appearedInStory: true };
  changeManualPartner(state, person);
  await repo.create(state);
  return { ...person, segmentId: state.pureLove.activeSegmentId! };
}

type Relationship = Extract<PureLoveChange, { op: 'establish' | 'end' }>;
async function ready(diaryRequest?: DiaryRequest, change?: Relationship, narrative?: string) {
  const { state, draft } = await repo.loadGame(saveId);
  if (draft?.turnKind === 'regular' && !draft.userInput) await repo.bindTurnAction(draft, '继续散步', true, true);
  const variables = await elapsedVariables(repo, '经过一分钟', 60);
  const expectedRevision = state.revision, evidence = '双方的选择';
  return completeDraft(repo, {
    narrative,
    variables: change ? { ...variables, commands: [
      { type: 'UpdateNpc', commandId: change.relationshipCommandId, npcId: change.npcId, expectedRevision,
        changes: { relationshipText: change.op === 'end' ? '曾经同行' : '同行' }, evidence },
      { type: 'ApplyPureLoveChanges', commandId: 'love', expectedRevision, evidence, changes: [change] },
      ...variables.commands,
    ] } : variables,
    world: { ...worldResult(), diaryRequest },
  });
}
const turn = async (...args: Parameters<typeof ready>) => repo.commitTurn(submission(await ready(...args), ''));
const jobs = () => repo.diaries.list(saveId, null);

it.each([first, other])('未确立的 $npcId 只在正式结算后入队，重放、手动生成和两标签竞争均不重复', async person => {
  const target = await create(person);
  const draft = await ready({ ...target, reason });
  expect(await jobs()).toEqual([]);
  const accepted = await repo.commitTurn(submission(draft, ''));
  const [task] = await jobs();
  expect(task).toMatchObject({ ...target, turnId: draft.turnId, saveId, instance: null, at: accepted.state.worldClock, status: 'queued' });
  expect(task.context).toContain(reason);
  expect(JSON.stringify(accepted.state)).not.toContain(reason);
  expect((await repo.commitTurn(submission(draft, ''))).replayed).toBe(true);
  expect(await repo.diaries.manual(saveId, null)).toBeUndefined();
  const second = await tab();
  expect(await second.diaries.list(saveId, null)).toEqual([task]);
  const claims = await Promise.all([repo.diaries.claim(task), second.diaries.claim(task)]);
  const running = claims.filter(row => row !== undefined);
  expect(running).toHaveLength(1);
  expect(running[0]).toMatchObject({ id: task.id, status: 'running' });
  expect((await Promise.all([repo.diaries.complete(running[0], body), second.diaries.complete(running[0], body)])).sort())
    .toEqual([false, true]);
  expect(await jobs()).toEqual([]);
  const entry = { ...target, id: task.id, turnId: draft.turnId, at: task.at, body };
  const stored = await repo.load(saveId);
  expect(stored).toEqual({ ...accepted.state, pureLove: { ...accepted.state.pureLove, diaries: [entry] } });
  expect((await repo.commitTurn(submission(draft, ''))).state).toEqual(stored);
  expect(await repo.diaries.manual(saveId, null)).toBeUndefined();
  expect(await jobs()).toEqual([]);
});

it('回执写入失败与正文重 Roll 均不释放先前的候选请求', async () => {
  const target = await create();
  const draft = await ready({ ...target, reason });
  const add = IDBObjectStore.prototype.add;
  const failure = vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (this: IDBObjectStore, ...args) {
    if (this.name === 'turnReceipts') throw new DOMException('模拟回执写入失败', 'AbortError');
    return add.apply(this, args);
  });
  await expect(repo.commitTurn(submission(draft, ''))).rejects.toMatchObject({ name: 'AbortError' });
  failure.mockRestore();
  expect(await jobs()).toEqual([]);
  expect((await repo.load(saveId)).journal).toEqual([]);
  await saveFixtureStory(repo, rerollStory(draft, { ...draft.story!, narrative: '雨停了。' }), draft.draftRevision);
  const settled = await turn();
  expect(settled.state.turnNumber).toBe(1);
  expect(await jobs()).toEqual([]);
});

it('World 关闭时不消费缓存候选，自动开关在候选后关闭不阻塞回合，并允许同源一次手动请求', async () => {
  const target = await create();
  const draft = await ready({ ...target, reason });
  const disabled = await repo.saveDraft(configureTurnStages(draft, { useWorldStage: false }), draft.draftRevision);
  expect(disabled.inactiveCandidates?.world?.result.diaryRequest).toMatchObject(target);
  await repo.commitTurn(submission(disabled, ''));
  expect(await jobs()).toEqual([]);
  const enabled = await ready({ ...target, reason });
  await repo.diaries.setAutomatic(saveId, null, false);
  const settled = await repo.commitTurn(submission(enabled, ''));
  expect(settled.state.pureLove!.autoDiary).toBe(false);
  expect(await jobs()).toEqual([]);
  const second = await tab();
  const created = await Promise.all([repo.diaries.manual(saveId, null), second.diaries.manual(saveId, null)]);
  expect(created.filter(Boolean)).toHaveLength(1);
  const [task] = await jobs();
  expect(task).toMatchObject({ ...target, turnId: enabled.turnId, at: settled.state.worldClock });
  expect(task.context).not.toContain(reason);
});

it('旧档、无建议、错误身份、错误段落、简单解绑不派发任务，合法的回合照常推进', async () => {
  const target = await create();
  const a = await turn();
  await turn({ ...target, identityKey: other.identityKey, reason });
  const b = await turn({ ...target, segmentId: 'missing', reason });
  await repo.setManualPartner(b, null);
  const c = await turn({ ...target, reason });
  expect(c.state.turnNumber).toBe(a.state.turnNumber + 3);
  expect(await jobs()).toEqual([]);
  const legacy = await repo.create(game('legacy'));
  expect(await repo.diaries.list(legacy.saveId, null)).toEqual([]);
  expect(await repo.load(legacy.saveId)).toEqual(legacy);
});

it('失败和刷新保留来源快照，重试只认新尝试，跨回合归档不破坏下轮预设的行动历史', async () => {
  const target = await create();
  const source = await turn({ ...target, reason });
  const initial = (await repo.diaries.claim((await jobs())[0]))!;
  await repo.diaries.fail(initial, '连接中断');
  expect(lastDiaryAt(await repo.load(saveId), target)).toBeUndefined();
  repo.close();
  repo = await SaveRepository.open(dbName, factory);
  const [failed] = await jobs();
  expect(failed).toMatchObject({ id: initial.id, status: 'failed', error: '连接中断', context: initial.context });
  const later = await turn();
  const retry = (await repo.diaries.claim(failed))!;
  expect(retry).toMatchObject({ id: initial.id, context: initial.context, at: source.state.worldClock });
  expect(retry.at).not.toBe(later.state.worldClock);
  expect(retry.attempt).not.toBe(initial.attempt);
  expect(await repo.diaries.complete(initial, '迟到的旧响应')).toBe(false);
  await repo.diaries.fail(initial, '另一页的迟到失败');
  expect(await jobs()).toEqual([retry]);
  expect(await repo.diaries.complete(retry, '仅一行。')).toBe(true);
  expect(lastDiaryAt(await repo.load(saveId), target)).toBe(initial.at);
  expect(await repo.recentStoryActions(later.state, 5)).toEqual({ [later.state.journal.at(-1)!.turnId]: '继续散步' });
  expect(await repo.turnComparison(later.state)).toMatchObject({ available: true });
  await expect(repo.recentStoryActions(source.state, 5)).rejects.toMatchObject({ code: 'DRAFT_CONFLICT' });
  expect(await repo.loadDraft(saveId)).toEqual(later.draft);
});

it('仅放弃对应失败尝试，旧页的重试和回执不碰同回合按新设置建立的任务', async () => {
  const target = await create();
  const prior = await turn({ ...target, reason });
  await repo.diaries.complete((await repo.diaries.claim((await jobs())[0]))!, body);
  const draft = await ready({ ...target, reason }, undefined, '林青从书店回家。');
  const accepted = await repo.commitTurn(submission(draft, ''));
  const [queued] = await jobs();
  const second = await tab();
  expect(await second.diaries.discardFailed(saveId, null, queued)).toBe(false);
  const running = (await repo.diaries.claim(queued))!;
  expect(await second.diaries.discardFailed(saveId, null, running)).toBe(false);
  await repo.diaries.fail(running, '超出模型上下文');
  const [failed] = await jobs();
  expect(await second.diaries.discardFailed(saveId, 'other', failed)).toBe(false);
  expect(await second.diaries.discardFailed(saveId, null, { ...failed, segmentId: 'other' })).toBe(false);
  expect(await second.diaries.discardFailed(saveId, null, { ...failed, npcId: 'b' })).toBe(false);
  const retried = (await repo.diaries.claim(failed))!;
  expect(retried.context).toBe(failed.context);
  expect(await second.diaries.discardFailed(saveId, null, failed)).toBe(false);
  await repo.diaries.fail(retried, '再次超限');
  expect(await second.diaries.discardFailed(saveId, null, failed)).toBe(false);
  const view = await repo.diaries.status(accepted.state, null, {});
  expect(view.target).toBeUndefined();
  expect(view.jobs[0]).not.toHaveProperty('context');
  expect((await Promise.all([repo, second].map(tab => tab.diaries.discardFailed(saveId, null, view.jobs[0])))).sort())
    .toEqual([false, true]);
  expect((await repo.commitTurn(submission(draft, ''))).replayed).toBe(true);
  expect(await jobs()).toEqual([]);
  expect(await repo.load(saveId)).toEqual(accepted.state);
  expect(lastDiaryAt(accepted.state, target)).toBe(prior.state.worldClock);
  const current = (await repo.diaries.status(accepted.state, null, {})).target;
  expect(current).toEqual({ turnId: draft.turnId, segmentId: target.segmentId });
  const replacement = (await repo.diaries.manual(saveId, null, current, 0))!;
  expect(replacement.id).not.toBe(failed.id);
  expect(JSON.parse(replacement.context)).toMatchObject({ diaryReferenceTurns: 0, narrativeTurns: [] });
  expect(await second.diaries.claim(failed)).toBeUndefined();
  expect(await second.diaries.complete(retried, '迟到的旧响应')).toBe(false);
  expect(await second.diaries.discardFailed(saveId, null, view.jobs[0])).toBe(false);
  expect(await jobs()).toEqual([replacement]);
  expect(await repo.diaries.complete((await repo.diaries.claim(replacement))!, '新的日记')).toBe(true);
  expect((await repo.load(saveId)).pureLove!.diaries).toEqual([
    ...accepted.state.pureLove!.diaries, expect.objectContaining({ id: replacement.id, body: '新的日记' }),
  ]);
});

it('下一回合放弃旧失败任务不重开历史回合，也不清除新回合任务', async () => {
  const target = await create();
  await turn({ ...target, reason });
  const initial = (await repo.diaries.claim((await jobs())[0]))!;
  await repo.diaries.fail(initial, '连接中断');
  const [failed] = await jobs();
  const later = await turn({ ...target, reason });
  const current = (await jobs()).find(job => job.id !== failed.id)!;
  expect(await repo.diaries.discardFailed(saveId, null, failed)).toBe(true);
  expect(await repo.diaries.manual(saveId, null, failed)).toBeUndefined();
  expect(await jobs()).toEqual([current]);
  expect(await repo.load(saveId)).toEqual(later.state);
});

it('正式结算冻结正文、设置和作者资料，十回合后重试仍用原快照，新手动任务读取新设置', async () => {
  const target = await create();
  const long = '林青离开旧单位。\n\n' + '一路落雨。'.repeat(2500) + '\n最后，林青收好钥匙。';
  await turn(undefined, undefined, '林青在旧单位的第一天。');
  await turn(undefined, undefined, long);
  const previous = await turn(undefined, undefined, '整条街的路灯都亮了。');
  const current = '林青把新工牌放进抽屉。';
  const action = await repo.bindTurnAction(previous.draft, '林青的行动哨兵', true, true);
  const clock = await elapsedVariables(repo, '经过一分钟', 60);
  const person = { npcId: target.npcId, expectedRevision: previous.state.revision, evidence: current };
  const health = '刚淋过雨，有点冷', memory = '今天领到了新工牌，我把它放进办公桌的抽屉里。';
  const draft = await completeDraft(repo, {
    narrative: current, summary: '林青的摘要哨兵',
    variables: { ...clock, commands: [
      { type: 'UpdateNpc', ...person, commandId: 'health', changes: { healthText: health } },
      { type: 'RecordNpcMemory', ...person, commandId: 'record', knowledgeKind: 'observed', addToKnownInformation: false,
        memory: { id: 'badge', text: memory, knowledgeSource: '亲历', visibility: 'npc_private',
          createdAtGameTime: previous.state.worldClock, sourceTurnIds: [action.turnId],
          affectedEntityRefs: [{ kind: 'npc', id: target.npcId }] } },
      ...clock.commands,
    ] },
    world: { ...worldResult(), diaryRequest: { ...target, reason } },
  });
  const submitted = submission(draft, '');
  const { state } = await repo.commitTurn(submitted, null, 2);
  expect((await repo.commitTurn(submitted, null, 20)).replayed).toBe(true);
  const [queued] = await jobs();
  const initial = (await repo.diaries.claim(queued))!;
  expect(initial.context).not.toContain('哨兵');
  expect(JSON.parse(initial.context)).toMatchObject({
    diaryReferenceTurns: 2, sourceTurnId: draft.turnId, sourceTurnNumber: 4, worldClock: state.worldClock, reason,
    npc: { name: state.npc.a.name, health, memories: [{ text: memory }] },
    relationship: { status: 'unconfirmed', description: state.npc.a.relationshipText },
    narrativeTurns: [
      { turnId: state.journal[1].turnId, turnNumber: 2, worldClock: state.journal[1].scene!.worldClock, narrative: long },
      { turnId: draft.turnId, turnNumber: 4, worldClock: state.journal[3].scene!.worldClock, narrative: current },
    ],
  });
  await repo.diaries.fail(initial, '超时');
  await turn(undefined, { ...target, op: 'establish', status: 'dating', mutual: true, relationshipCommandId: 'confirm' },
    '林青约好了下次见面。');
  for (let n = 1; n <= 9; n++) await turn(undefined, undefined, `林青的新生活，第${n}天。`);
  repo.close();
  repo = await SaveRepository.open(dbName, factory);
  const manual = (await repo.diaries.manual(saveId, null, undefined, 1))!;
  expect(JSON.parse(manual.context)).toMatchObject({
    diaryReferenceTurns: 1, sourceTurnNumber: 14, relationship: { status: 'dating', description: '同行' },
    narrativeTurns: [{ turnNumber: 14, narrative: '林青的新生活，第9天。' }],
  });
  const failed = (await jobs()).find(job => job.id === initial.id)!;
  expect(failed.status).toBe('failed');
  const retry = (await repo.diaries.claim(failed))!;
  expect(retry.context).toBe(initial.context);
  expect(await repo.diaries.complete(retry, body)).toBe(true);
  const saved = await repo.load(saveId);
  expect(saved.turnNumber).toBe(14);
  expect(saved.pureLove!.diaries).toEqual([{ ...target, id: initial.id, turnId: draft.turnId, at: state.worldClock, body }]);
});

it('回滚重玩只检索本档的新时间线，排除其他存档、废弃重 Roll 和未结算候选', async () => {
  const target = await create();
  const firstText = '林青打开店门。';
  const opening = await turn(undefined, undefined, firstText);
  const fork = structuredClone(opening.state);
  fork.saveId = 'save-b';
  fork.journal[0].story.narrative = '林青在另一座城市。';
  await repo.importBackup({ state: fork }, (await repo.compareBackup({ state: fork })).confirmation);
  const abandoned = await turn({ ...target, reason }, undefined, '林青关店回家。');
  await repo.undoTurn({ saveId, expectedRevision: abandoned.state.revision, expectedDraft: abandoned.draft, operationId: 'back' });
  expect(await jobs()).toEqual([]);
  const rejected = await ready({ ...target, reason }, undefined, '林青招呼新顾客。');
  const finalText = '林青回到柜台前。';
  const replacement = await ready(undefined, undefined, finalText);
  expect(replacement.turnId).toBe(rejected.turnId);
  expect(replacement.storyRevision).toBeGreaterThan(rejected.storyRevision);
  await repo.commitTurn(submission(replacement, ''));
  await ready({ ...target, reason }, undefined, '林青擦干柜台。');
  expect(await jobs()).toEqual([]);
  const task = (await repo.diaries.manual(saveId, null))!;
  expect(JSON.parse(task.context)).toMatchObject({
    sourceTurnId: replacement.turnId, sourceTurnNumber: 2, diaryReferenceTurns: 10,
    narrativeTurns: [
      { turnId: opening.state.journal[0].turnId, turnNumber: 1, narrative: firstText },
      { turnId: replacement.turnId, turnNumber: 2, narrative: finalText },
    ],
  });
  expect(task.context).not.toMatch(/另一座城市|关店回家|招呼新顾客|擦干柜台/);
});

it.each(['breakup', 'divorce', 'bereavement'] as const)('%s 仅允许分手或离婚回合的最后一篇，换人后仍归原段落', async ending => {
  const target = await create();
  const base = { ...target, relationshipCommandId: 'npc-info' };
  await turn(undefined, { ...base, op: 'establish', status: ending === 'breakup' ? 'dating' : 'married', mutual: true });
  const ended = await turn({ ...target, reason }, { ...base, op: 'end', reason: ending });
  expect(ended.state.pureLove!.activeSegmentId).toBeUndefined();
  if (ending === 'bereavement') {
    expect(await jobs()).toEqual([]);
    return;
  }
  const task = (await repo.diaries.claim((await jobs())[0]))!;
  const selected = await repo.setManualPartner(ended, other);
  const later = await turn({ ...target, reason });
  expect(await jobs()).toEqual([task]);
  expect(await repo.diaries.complete(task, body)).toBe(true);
  const saved = await repo.load(saveId);
  const original = { ...target, id: task.id, turnId: ended.state.journal.at(-1)!.turnId, at: ended.state.worldClock, body };
  expect(saved).toEqual({ ...later.state, pureLove: { ...later.state.pureLove, diaries: [original] } });
  expect(saved.pureLove!.activeSegmentId).toBe(selected.state.pureLove!.activeSegmentId);
  expect(lastDiaryAt(saved, other)).toBeUndefined();
  const text = await serializeBackup(await repo.exportBackup([saveId]), 'test');
  const [imported] = (await parseBackup(text)).entries;
  if (!imported.ok) throw Error(imported.error);
  await repo.importBackup(imported, (await repo.compareBackup(imported)).confirmation, { overwrite: true });
  expect((await repo.load(saveId)).pureLove!.diaries).toEqual([original]);
});

it('多回合并发乱序完成按来源时间记录，撤回保留快照后补入的旧日记，移除已撤回的未来记录', async () => {
  const target = await create();
  const source = await turn({ ...target, reason });
  const earlier = (await repo.diaries.claim((await jobs())[0]))!;
  const later = await turn({ ...target, reason });
  const newer = (await repo.diaries.claim((await jobs()).find(t => t.turnId !== earlier.turnId)!))!;
  expect(await repo.diaries.complete(newer, '次日')).toBe(true);
  expect(await repo.diaries.complete(earlier, '前夜')).toBe(true);
  expect(lastDiaryAt(await repo.load(saveId), first)).toBe(later.state.worldClock);
  const undo = await repo.undoTurn({ saveId, expectedRevision: later.state.revision, expectedDraft: later.draft, operationId: 'back' });
  expect(undo.state.pureLove!.diaries).toEqual([{ ...target, id: earlier.id, turnId: earlier.turnId, at: source.state.worldClock, body: '前夜' }]);
  expect(await repo.diaries.complete(newer, '迟到')).toBe(false);
  expect(lastDiaryAt(await repo.load(saveId), first)).toBe(source.state.worldClock);
});

it('撤回有进行中任务的回合，先前合法任务仍可完成，同一时刻重玩也不接收已撤回的回执', async () => {
  const target = await create();
  await turn({ ...target, reason });
  const earlier = (await repo.diaries.claim((await jobs())[0]))!;
  const later = await turn({ ...target, reason });
  const removed = (await repo.diaries.claim((await jobs()).find(t => t.turnId !== earlier.turnId)!))!;
  await repo.undoTurn({ saveId, expectedRevision: later.state.revision, expectedDraft: later.draft, operationId: 'rewind' });
  expect(await jobs()).toEqual([earlier]);
  const replay = await turn();
  expect(replay.state.worldClock).toBe(removed.at);
  expect(await repo.diaries.complete(removed, '旧分支')).toBe(false);
  expect(await repo.diaries.complete(earlier, body)).toBe(true);
  expect((await repo.load(saveId)).pureLove!.diaries.map(row => row.id)).toEqual([earlier.id]);
});

it.each(['backup', 'history'] as const)('%s 替换相同回合的存档实例，旧任务及响应失效，其他存档保持原样', async kind => {
  const target = await create();
  await turn({ ...target, reason });
  const original = (await repo.diaries.claim((await jobs())[0]))!;
  const second = await tab();
  const different = await second.create(game('save-b'));
  if (kind === 'backup') {
    const entries = await repo.exportBackup([saveId]);
    expect(await serializeBackup(entries, 'test')).not.toContain(reason);
    await repo.importBackup(entries[0], (await repo.compareBackup(entries[0])).confirmation, { overwrite: true });
  } else {
    const node = await repo.history.create(saveId, '此前');
    const preview = await repo.history.preview(saveId, { kind: 'manual', id: node.id });
    await repo.history.restore(preview.confirmation, '重来', true, true);
  }
  const restored = await repo.loadGame(saveId);
  expect(restored.instance).toBeTruthy();
  expect(restored.state.journal.at(-1)!.turnId).toBe(original.turnId);
  expect(await repo.diaries.list(saveId, restored.instance!)).toEqual([]);
  expect(await second.diaries.complete(original, '旧档')).toBe(false);
  expect(await repo.loadGame(saveId)).toEqual(restored);
  expect(await second.load(different.saveId)).toEqual(different);
});

it('归档事务写完正文后清除任务失败会整体回滚，继续下一回合后仍能重试原任务', async () => {
  const target = await create();
  const accepted = await turn({ ...target, reason });
  const running = (await repo.diaries.claim((await jobs())[0]))!;
  const put = IDBObjectStore.prototype.put;
  const failure = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) {
    if (this.name === 'saveControls') throw new DOMException('模拟归档失败', 'QuotaExceededError');
    return put.apply(this, args);
  });
  await expect(repo.diaries.complete(running, body)).rejects.toMatchObject({ name: 'QuotaExceededError' });
  failure.mockRestore();
  expect(await repo.load(saveId)).toEqual(accepted.state);
  expect(await jobs()).toEqual([running]);
  await repo.diaries.fail(running, '存储空间不足');
  const next = await turn();
  const retry = (await repo.diaries.claim((await jobs())[0]))!;
  expect(retry.id).toBe(running.id);
  expect(await repo.diaries.complete(retry, body)).toBe(true);
  const saved = await repo.load(saveId);
  expect(saved.journal).toEqual(next.state.journal);
  expect(saved.pureLove!.diaries).toMatchObject([{ id: running.id, body, turnId: running.turnId }]);
});

it('刷新后原请求状态未明，手动重试竞争只有一个新尝试，切换至同段落同回合的另一存档也只写源档', async () => {
  const target = await create();
  const source = await turn({ ...target, reason });
  const initial = (await repo.diaries.claim((await jobs())[0]))!;
  repo.close();
  repo = await SaveRepository.open(dbName, factory);
  const second = await tab();
  const [pending] = await jobs();
  expect(pending).toEqual(initial);
  const attempts = await Promise.all([repo.diaries.claim(pending), second.diaries.claim(pending)]);
  const claims = attempts.filter(row => row !== undefined);
  expect(claims).toHaveLength(1);
  expect(claims[0].attempt).not.toBe(pending.attempt);
  const fork = { state: { ...source.state, saveId: 'save-b' } };
  const different = await repo.importBackup(fork, (await repo.compareBackup(fork)).confirmation);
  const current = await repo.loadGame(different.saveId);
  expect(await repo.diaries.complete(initial, '迟到的原结果')).toBe(false);
  expect(await second.diaries.complete(claims[0], body)).toBe(true);
  expect(await repo.loadGame(current.state.saveId)).toEqual(current);
  expect((await repo.load(saveId)).pureLove!.diaries).toMatchObject([{ ...target, id: initial.id, body }]);
});

it('关闭自动写作取消排队中的自动请求，另一页旧对象的手动操作不转给新伴侣', async () => {
  const target = await create();
  const settled = await turn({ ...target, reason });
  const [old] = await jobs();
  const second = await tab();
  await repo.diaries.setAutomatic(saveId, null, false);
  expect(await second.diaries.claim(old)).toBeUndefined();
  const selected = await repo.setManualPartner(settled, other);
  expect(await second.diaries.manual(saveId, null, old)).toBeUndefined();
  expect(await jobs()).toEqual([]);
  expect(await repo.diaries.manual(saveId, null)).toMatchObject({
    ...other, segmentId: selected.state.pureLove!.activeSegmentId, automatic: false,
  });
});

it('自动历史预览、节点导出及回溯均保留快照后才归档的早期日记，不带回后续回合', async () => {
  const target = await create();
  await turn({ ...target, reason });
  const earlier = (await repo.diaries.claim((await jobs())[0]))!;
  const later = await turn({ ...target, reason });
  const selection = { kind: 'automatic' as const, id: later.state.journal.at(-1)!.turnId };
  const future = (await repo.diaries.claim((await jobs()).find(t => t.turnId === selection.id)!))!;
  expect(await repo.diaries.complete(future, '后续的日记')).toBe(true);
  expect(await repo.diaries.complete(earlier, body)).toBe(true);
  const entries = [{ ...target, id: earlier.id, turnId: earlier.turnId, at: earlier.at, body }];
  const preview = await repo.history.preview(saveId, selection);
  expect(preview.state.pureLove!.diaries).toEqual(entries);
  const exported = await repo.history.exportNode(saveId, selection, 'test');
  const [backup] = (await parseBackup(exported.text)).entries;
  if (!backup.ok) throw Error(backup.error);
  expect(backup.state.pureLove!.diaries).toEqual(entries);
  const result = await repo.history.restore(preview.confirmation, '在家看书', true, true);
  expect(result.state.pureLove!.diaries).toEqual(entries);
  expect((await repo.load(saveId)).pureLove!.diaries).toEqual(entries);
});

it('仅自动撤回快照超额时，保留有效的日记任务且重复提交不再入队', async () => {
  const target = await create();
  await turn();
  const draft = await ready({ ...target, reason });
  const add = IDBObjectStore.prototype.add;
  vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (this: IDBObjectStore, ...args) {
    if (this.name === 'turnUndo') throw new DOMException('快照空间不足', 'QuotaExceededError');
    return add.apply(this, args);
  });
  const committed = await repo.commitTurn(submission(draft, ''));
  expect(committed.state.turnNumber).toBe(2);
  expect(committed.diarySkipped).toBeUndefined();
  expect(await repo.undoStatus(saveId)).toMatchObject({ available: 0, notice: 'quota' });
  expect((await repo.commitTurn(submission(draft, ''))).replayed).toBe(true);
  expect(await jobs()).toMatchObject([{ ...target, turnId: draft.turnId, status: 'queued' }]);
});

it('本地空间无法容纳日记任务时仍能完成正式回合，不留下半个任务或重新结算', async () => {
  const target = await create();
  await turn();
  const draft = await ready({ ...target, reason });
  const put = IDBObjectStore.prototype.put;
  const quota = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) {
    const control = args[0] as { diaryJobs?: unknown[] };
    if (this.name === 'saveControls' && control.diaryJobs?.length) throw new DOMException('任务空间不足', 'QuotaExceededError');
    return put.apply(this, args);
  });
  const result = await repo.commitTurn(submission(draft, ''));
  quota.mockRestore();
  expect(result.diarySkipped).toBe(true);
  expect(result.state.turnNumber).toBe(2);
  expect(result.state.journal.at(-1)!.turnId).toBe(draft.turnId);
  expect(await jobs()).toEqual([]);
  expect((await repo.commitTurn(submission(draft, ''))).replayed).toBe(true);
  expect(await repo.diaries.manual(saveId, null)).toMatchObject({ ...target, automatic: false, turnId: draft.turnId });
});
