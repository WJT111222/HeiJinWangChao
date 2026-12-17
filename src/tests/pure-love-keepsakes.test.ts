import { IDBFactory } from 'fake-indexeddb';
import { expect, it, onTestFinished } from 'vitest';
import type { DomainCommand } from '../domain/commands';
import type { ImportantItem } from '../domain/items/schema';
import { emptyPureLove } from '../domain/pureLove/schema';
import { parseBackup, serializeBackup } from '../services/storage/backup';
import { SaveRepository } from '../services/storage/saveRepository';
import { game, gameTime, npc, story } from './fixtures/game';
import { completeDraft, elapsedVariables, submission } from './fixtures/turn';

const saveId = 'save-a';
const partner = { npcId: 'partner', identityKey: 'identity-partner' };
const source = { turnId: 'walk', at: gameTime, reason: '整理旧书时翻到车票' };
const keepsake = {
  ...source, id: 'ticket', name: '老车票', obtainedAt: '2024-10-18T08:00:00+08:00',
  description: '对折的纸质车票', meaning: '第一次结伴远行的回忆', status: '夹在旧相册里',
};
// 故意让背包物品与纪念物同名、同 ID，防止两个命名空间发生隐式联动。
const owner = { kind: 'protagonist', id: 'hero' } as const;
const item = { id: 'ticket', name: '老车票', category: 'document', quantity: 1, ownerRef: owner, conditionText: '完好' } as const;

async function database() {
  const repo = await SaveRepository.open('pure-love-keepsakes', new IDBFactory());
  onTestFinished(() => repo.close());
  return repo;
}

async function seed(withItem: boolean) {
  const state = game(saveId);
  state.relationshipMode = 'pureLove';
  state.npc.partner = { ...npc('partner'), gender: 'female', age: 30, phoneContact: { status: 'known' } };
  state.contactNpcIds = ['partner'];
  state.revision = state.turnNumber = 1;
  state.journal.push({ turnId: source.turnId, revision: 1, story, relatedActorRefs: [] });
  state.pureLove = emptyPureLove();
  state.pureLove.activeSegmentId = 'pair';
  state.pureLove.segments.pair = {
    ...partner, id: 'pair', origin: 'story', status: 'dating', history: [{ ...source, status: 'dating', reason: '约定交往' }],
    timeline: [], keepsakes: [{ ...keepsake }], promises: [], jointPlans: [],
  };
  if (withItem) state.items.ticket = { ...item };
  const repo = await database();
  await repo.importBackup({ state }, (await repo.compareBackup({ state })).confirmation);
  return repo;
}

async function turn(repo: SaveRepository, commands: DomainCommand[] = []) {
  const variables = await elapsedVariables(repo, '经过一分钟', 60);
  const draft = await completeDraft(repo, {
    narrative: '两人收拾完旧书，各自离开。', summary: '整理旧物',
    variables: { ...variables, commands: [...commands, ...variables.commands] },
  });
  return repo.commitTurn(submission(draft, ''));
}

it.each([['空背包', false], ['背包中有同名物品', true]] as const)('%s时纪念物状态变化不影响物品、资产或装备', async (_, withItem) => {
  const repo = await seed(withItem);
  const [snapshot] = await repo.exportBackup([saveId]);
  expect(snapshot.state.pureLove!.segments.pair.keepsakes).toEqual([keepsake]);
  // PR 1 仅提供档案结构，用备份模拟已记录的状态变化。
  const changed = { ...keepsake, status: '遗失，仍在寻找', reason: '相册里只剩下夹痕' };
  snapshot.state.pureLove!.segments.pair.keepsakes = [changed];
  await repo.importBackup(snapshot, (await repo.compareBackup(snapshot)).confirmation, { overwrite: true });
  await turn(repo);
  const state = await repo.load(saveId);
  expect(state.pureLove!.segments.pair.keepsakes).toEqual([changed]);
  expect(state.items).toEqual(withItem ? { ticket: item } : {});
  expect(state.economy).toEqual(game().economy);
  expect(state.protagonist.currentWear).toEqual(game().protagonist.currentWear);
});

it('手动删除同名背包物品后仍可正常结算，纪念物保留', async () => {
  const repo = await seed(true);
  await repo.removeListEntry(await repo.loadGame(saveId), { kind: 'item', id: item.id });
  await turn(repo);
  const state = await repo.load(saveId);
  expect(state.items).toEqual({});
  expect(state.pureLove!.segments.pair.keepsakes).toEqual([keepsake]);
});

const recipient = { kind: 'npc', id: partner.npcId } as const;
const operations = [
  { label: '消耗', command: {
    type: 'UpdateItem', commandId: 'consume', evidence: '用完最后一张车票', itemId: item.id, expectedRevision: 1,
    expectedQuantity: 1, quantityReason: 'consumption', changes: { quantity: 0 },
  }, expected: undefined },
  { label: '转移', command: {
    type: 'TransferItem', commandId: 'transfer', evidence: '把车票交给同事', itemId: item.id, from: owner, to: recipient,
  }, expected: { ...item, ownerRef: recipient } },
  { label: '遗失', command: {
    type: 'LoseItem', commandId: 'lose', evidence: '车票遗失', itemId: item.id, expectedRevision: 1,
    expectedOwner: owner, conditionText: '遗失，位置未确认',
  }, expected: { ...item, ownerRef: undefined, conditionText: '遗失，位置未确认' } },
] satisfies { label: string; command: DomainCommand; expected: ImportantItem | undefined }[];

it.each(operations)('回合内同名物品操作（$label）不影响纪念物', async ({ command, expected }) => {
  const repo = await seed(true);
  await turn(repo, [command]);
  const state = await repo.load(saveId);
  expect(state.items.ticket).toEqual(expected);
  expect(state.pureLove!.segments.pair.keepsakes).toEqual([keepsake]);
});

it('关系结束后纪念物留在原段落，跨库导入与历史恢复均保留来源和完整内容', async () => {
  const repo = await seed(false);
  const evidence = '两人决定各自出发';
  const { state } = await turn(repo, [
    { type: 'UpdateNpc', commandId: 'npc', expectedRevision: 1, evidence, npcId: partner.npcId,
      changes: { relationshipText: '旧友' } },
    { type: 'ApplyPureLoveChanges', commandId: 'end', expectedRevision: 1, evidence,
      changes: [{ op: 'end', ...partner, segmentId: 'pair', reason: 'breakup', relationshipCommandId: 'npc' }] },
  ]);
  expect(state.pureLove!.activeSegmentId).toBeUndefined();
  expect(state.pureLove!.segments.pair.status).toBe('ended');
  expect(state.pureLove!.segments.pair.keepsakes).toEqual([keepsake]);
  const portable = await serializeBackup(await repo.exportBackup([saveId]), 'test');
  const { entries: [entry] } = await parseBackup(portable);
  if (!entry.ok) throw Error(entry.error);
  const other = await database();
  await other.importBackup(entry, (await other.compareBackup(entry)).confirmation);
  expect((await other.load(saveId)).pureLove).toEqual(state.pureLove);

  const manual = await other.history.create(saveId, '保留旧车票');
  const next = await other.setManualPartner(await other.loadGame(saveId), partner);
  expect(next.state.pureLove!.segments[next.state.pureLove!.activeSegmentId!].keepsakes).toEqual([]);
  expect(next.state.pureLove!.segments.pair.keepsakes).toEqual([keepsake]);
  const { confirmation } = await other.history.preview(saveId, { kind: 'manual', id: manual.id });
  await other.history.restore(confirmation, '重新出发', true, true);
  expect((await other.load(saveId)).pureLove).toEqual(state.pureLove);
});
