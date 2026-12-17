import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { expect, it, onTestFinished, vi } from 'vitest';
import { createTurnDraft } from '../domain/drafts';
import { emptyPureLove } from '../domain/pureLove/schema';
import { SaveRepository } from '../services/storage/saveRepository';
import { game } from './fixtures/game';
import { partnerAlbum } from './fixtures/partnerAlbum';

const body = '  灯塔旁的海风。\r\n\r\n　　明天，再去一趟。 \n';

async function tabs() {
  const factory = new IDBFactory();
  const open = async () => {
    const tab = await SaveRepository.open('variable-diary', factory);
    onTestFinished(() => tab.close());
    return tab;
  };
  const editor = await open(), writer = await open();
  const state = partnerAlbum();
  const id = state.saveId;
  const backup = { state, draft: createTurnDraft(id, state.revision, 'next', 'regular', '') };
  await editor.importBackup(backup, (await editor.compareBackup(backup)).confirmation);
  const base = await editor.loadVariableSnapshot(id);
  const instance = base.instance!;
  const edited = structuredClone(base.state);
  edited.npc.partner.name = '沈清';
  const running = async () => {
    const queued = await writer.diaries.manual(id, instance);
    return (await writer.diaries.claim(queued!))!;
  };
  return { editor, writer, id, instance, base, edited, running, open };
}

it('玩家编辑期间另一标签归档并关闭自动日记，保存后重开仍完整保留两端修改', async () => {
  const { editor, writer, id, instance, base, edited, running, open } = await tabs();
  const task = await running();
  expect(await writer.diaries.complete(task, body)).toBe(true);
  await writer.diaries.setAutomatic(id, instance, false);
  const latest = await writer.load(id);
  expect(latest.pureLove!.diaries).toEqual([...base.state.pureLove!.diaries, {
    id: task.id, turnId: task.turnId, at: task.at, body, segmentId: task.segmentId,
    npcId: task.npcId, identityKey: task.identityKey,
  }]);
  const saved = await editor.savePlayerVariables(base, edited);
  expect(saved.state.pureLove).toEqual(latest.pureLove);
  expect(saved.state.pureLove!.autoDiary).toBe(false);
  expect(saved.state.npc.partner.name).toBe('沈清');
  expect(edited.pureLove).toEqual(base.state.pureLove);
  expect(saved.draft?.draftRevision).toBe(base.draft!.draftRevision + 1);
  expect(saved.epoch).not.toBe(base.epoch);
  expect(await (await open()).loadVariableSnapshot(id)).toEqual(saved);
});

it('仅日记变化不触发业务改写，变量先保存也不会丢失在途日记任务', async () => {
  const { editor, writer, id, instance, base, edited, running } = await tabs();
  const task = await running();
  await writer.diaries.setAutomatic(id, instance, false);
  const live = await writer.loadVariableSnapshot(id);
  expect(await editor.savePlayerVariables(base, base.state)).toEqual(live);
  const saved = await editor.savePlayerVariables(base, edited);
  expect(await writer.diaries.list(id, instance)).toEqual([task]);
  expect(await writer.diaries.complete(task, body)).toBe(true);
  const current = await editor.loadVariableSnapshot(id);
  expect(current.state.pureLove!.diaries.at(-1)).toMatchObject({ id: task.id, body });
  expect(current.state.npc).toEqual(saved.state.npc);
  expect(current.epoch).toBe(saved.epoch);
});

it.each(['归档', '变量'] as const)('%s先保存，主角、NPC、伴侣关系及共同记录纠错与日记原文同时保留', async first => {
  const { editor, writer, id, instance, base, edited, running, open } = await tabs();
  const task = await running();
  const segment = edited.pureLove!.segments.reunion;
  edited.protagonist.name = '林平';
  segment.status = 'engaged';
  segment.keepsakes[0].meaning = '那天没赶上渡船。';
  segment.timeline[0].text = '在校门口第一次见面。';
  await writer.diaries.setAutomatic(id, instance, false);
  if (first === '归档') expect(await writer.diaries.complete(task, body)).toBe(true);
  await editor.savePlayerVariables(base, edited);
  if (first === '变量') {
    expect(await writer.diaries.list(id, instance)).toEqual([task]);
    expect(await writer.diaries.complete(task, body)).toBe(true);
  }
  const latest = await (await open()).load(id);
  expect(latest.protagonist.name).toBe(edited.protagonist.name);
  expect(latest.npc).toEqual(edited.npc);
  const saved = latest.pureLove!.segments.reunion;
  expect(saved.status).toBe('engaged');
  expect(saved.keepsakes[0].meaning).toBe(segment.keepsakes[0].meaning);
  expect(saved.timeline[0].text).toBe(segment.timeline[0].text);
  expect(latest.pureLove!.autoDiary).toBe(false);
  expect(latest.pureLove!.diaries.slice(0, -1)).toEqual(base.state.pureLove!.diaries);
  expect(latest.pureLove!.diaries.at(-1)).toMatchObject({ id: task.id, body, segmentId: segment.id });
  expect(await writer.diaries.list(id, instance)).toEqual([]);
});

it('首回合前首次切换日记开关不改变已捕获的时间线，仍核验过期 epoch', async () => {
  const { editor, writer } = await tabs();
  const { saveId } = await editor.create({ ...game('opening'), relationshipMode: 'pureLove', pureLove: emptyPureLove() });
  const base = await editor.loadVariableSnapshot(saveId);
  await writer.diaries.setAutomatic(saveId, null, false);
  expect((await writer.loadVariableSnapshot(saveId)).epoch).toBe(base.epoch);
  const edited = { ...base.state, title: '初见' };
  await expect(editor.savePlayerVariables({ ...base, epoch: 'stale' }, edited)).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
  expect((await editor.savePlayerVariables(base, edited)).state).toMatchObject({ title: '初见', pureLove: { autoDiary: false } });
});

it('日记并发合并不允许通过变量提交覆写原文或开关，事务失败也不撤销已归档内容', async () => {
  const { editor, writer, id, instance, base, edited, running } = await tabs();
  expect(await writer.diaries.complete(await running(), body)).toBe(true);
  await writer.diaries.setAutomatic(id, instance, false);
  const latest = await writer.loadVariableSnapshot(id);
  for (const patch of [{ autoDiary: false }, { diaries: [] }]) {
    await expect(editor.savePlayerVariables(base, { ...edited, pureLove: { ...edited.pureLove, ...patch } })).rejects.toThrow(/只读/);
  }
  const put = IDBObjectStore.prototype.put;
  const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: InstanceType<typeof IDBObjectStore>, ...args: Parameters<typeof put>
  ) {
    if (this.name === 'saveControls') throw new DOMException('mock quota', 'QuotaExceededError');
    return put.apply(this, args);
  });
  try {
    await expect(editor.savePlayerVariables(base, edited)).rejects.toMatchObject({ name: 'QuotaExceededError' });
  } finally { spy.mockRestore(); }
  expect(await writer.loadVariableSnapshot(id)).toEqual(latest);
});

it.each(['draft', 'business', 'instance'])('日记已归档时仍拒绝过期的 %s，保留最新完整数据', async kind => {
  const { editor, writer, id, base, edited, running } = await tabs();
  expect(await writer.diaries.complete(await running(), body)).toBe(true);
  if (kind === 'draft') {
    await writer.bindTurnAction(base.draft!, '另一个行动', true, true);
  } else if (kind === 'business') {
    await writer.savePlayerVariables(base, { ...base.state, title: '他处已改' });
  } else {
    const [backup] = await writer.exportBackup([id]);
    await writer.importBackup(backup, (await writer.compareBackup(backup)).confirmation, { overwrite: true });
  }
  const live = await writer.loadVariableSnapshot(id);
  await expect(editor.savePlayerVariables(base, edited)).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
  expect(await editor.loadVariableSnapshot(id)).toEqual(live);
  expect(live.state.pureLove!.diaries.at(-1)!.body).toBe(body);
});
