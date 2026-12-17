import { IDBFactory } from 'fake-indexeddb';
import { expect, it, onTestFinished } from 'vitest';
import { editableVariablePath, editAtPath, parsePointer, validateVariableEdit } from '../domain/playerVariables';
import { SaveRepository } from '../services/storage/saveRepository';
import { partnerAlbum } from './fixtures/partnerAlbum';

async function open() {
  const repository = await SaveRepository.open('partner-edits', new IDBFactory());
  onTestFinished(() => repository.close());
  return repository;
}

async function editor(state = partnerAlbum()) {
  const repo = await open();
  await repo.importBackup({ state }, (await repo.compareBackup({ state })).confirmation);
  const base = await repo.loadVariableSnapshot(state.saveId);
  const input = structuredClone(base.state);
  return { repo, base, input, id: state.saveId, segment: input.pureLove!.segments.reunion };
}

it.each(['married', 'engaged'] as const)('纠正 %s 为未确立后才可按正常规则换人，原记录和日记仍归原段落', async status => {
  const { repo, base, input, segment, id } = await editor();
  const before = base.state.pureLove!;
  const person = base.state.npc.zhou;
  const target = { npcId: person.id, identityKey: person.identityKey };
  await expect(repo.setManualPartner(base, target)).rejects.toThrow(/不能按此方式结束/);
  let latest = base;
  if (status === 'engaged') {
    segment.status = status;
    const preview = validateVariableEdit(base.state, input);
    expect(segment.history).toEqual(before.segments.reunion.history);
    expect(preview.pureLove!.segments.reunion.history).toEqual(segment.history.slice(0, 2));
    latest = await repo.savePlayerVariables(base, input);
    expect(latest.state.pureLove).toEqual(preview.pureLove);
    await expect(repo.setManualPartner(latest, target)).rejects.toThrow(/不能按此方式结束/);
  }
  const updated = structuredClone(latest.state);
  updated.pureLove!.segments.reunion.status = 'unconfirmed';
  const corrected = await repo.savePlayerVariables(latest, updated);
  const retained = corrected.state.pureLove!.segments.reunion;
  expect(retained).toEqual({ ...segment, origin: 'manual', status: 'unconfirmed', history: [
    { ...segment.history[0], status: 'unconfirmed', reason: '玩家修正为尚未确立' },
  ] });
  const switched = await repo.setManualPartner(corrected, target);
  const loaded = await repo.load(id);
  const love = loaded.pureLove!;
  expect(loaded).toEqual(switched.state);
  expect(love.activeSegmentId).not.toBe('second');
  expect(love.segments[love.activeSegmentId!]).toMatchObject({ ...target, status: 'unconfirmed' });
  expect(love.segments.reunion.history.at(-1)).toMatchObject({ status: 'ended', endedBy: 'replaced' });
  expect(love.segments.second).toEqual(before.segments.second);
  expect(love.children).toEqual(before.children);
  expect(love.diaries).toEqual(before.diaries);
  expect(loaded.npc).toEqual(base.state.npc);
});

it('纠正误结束能原样恢复最近一段，禁止伪造解除原因、并存或重叠段落，失败不落库', async () => {
  const { repo, base, input, segment, id } = await editor();
  const original = base.state.pureLove!;
  const restoreFirst = '/pureLove/segments/first/status';
  await expect(repo.savePlayerVariables(base, editAtPath(input, restoreFirst, 'dating'))).rejects.toThrow(/已有现役/);
  segment.status = 'ended';
  await expect(repo.savePlayerVariables(base, input)).rejects.toThrow(/结束类型/);
  segment.history.at(-1)!.endedBy = 'unbound';
  await expect(repo.savePlayerVariables(base, input)).rejects.toThrow(/结束类型/);
  expect(await repo.loadVariableSnapshot(id)).toEqual(base);
  segment.history.at(-1)!.endedBy = 'divorce';
  const saved = await repo.savePlayerVariables(base, input);
  const closed = saved.state.pureLove!;
  expect(closed.activeSegmentId).toBeUndefined();
  const history = closed.segments.reunion.history;
  expect(history.slice(0, -1)).toEqual(original.segments.reunion.history);
  expect(history.at(-1)).toMatchObject({ status: 'ended', endedBy: 'divorce', at: input.worldClock,
    turnId: input.journal.at(-1)!.turnId });
  await expect(repo.savePlayerVariables(saved, editAtPath(saved.state, restoreFirst, 'dating'))).rejects.toThrow(/不能同时/);
  expect(await repo.loadVariableSnapshot(id)).toEqual(saved);
  const revision = structuredClone(saved.state);
  revision.pureLove!.segments.reunion.history.at(-1)!.endedBy = 'bereavement';
  const revised = await repo.savePlayerVariables(saved, revision);
  expect(revised.state.pureLove!.segments.reunion.history.at(-1)).toEqual({
    ...history.at(-1), endedBy: 'bereavement', reason: '玩家修正结束类型',
  });
  const restore = structuredClone(revised.state);
  restore.pureLove!.segments.reunion.status = 'married';
  await repo.savePlayerVariables(revised, restore);
  expect((await repo.load(id)).pureLove).toEqual(original);
});

it('动态、生活、共同记录及已知亲子关系可以同次修正，重读及跨库备份保留原身份、来源和日记', async () => {
  const { repo, base, input, segment, id } = await editor();
  const source = { at: input.worldClock, turnId: input.journal.at(-1)!.turnId };
  const activity = { text: '校对图例', startedAt: '2026-11-08T08:40:00+08:00', expectedEndAt: null };
  Object.assign(segment.activity!, activity);
  segment.innerThought!.text = '午饭前能校对完吗？';
  segment.longTermGoals!.goals = ['开设古籍保护课程'];
  segment.livingSituation!.text = '工作日分住两处。';
  Object.assign(segment.timeline[0], { text: '图书馆相识', occurredAt: '2017-09-12T11:00:00+08:00' });
  const keepsake = { name: '旧船票', obtainedAt: null, description: '一张纸票', meaning: '第一次过江', status: '已装裱' };
  Object.assign(segment.keepsakes[0], keepsake);
  Object.assign(segment.promises[0].history[0], { content: '每周散步一次', status: 'fulfilled' });
  Object.assign(segment.jointPlans[0].history[1], { content: '已完成口述史', status: 'completed' });
  const child = input.pureLove!.children[0];
  child.bornAt = '2019-04-01T10:00:00+08:00';
  child.kinship = 'step';
  const saved = await repo.savePlayerVariables(base, input);
  const love = saved.state.pureLove!;
  const current = love.segments.reunion;
  expect(current.activity).toMatchObject({ ...source, ...activity, observedLocationId: input.npc.partner.locationId });
  expect(current.innerThought!.text).toEqual(segment.innerThought!.text);
  expect(current.longTermGoals!.goals).toEqual(segment.longTermGoals!.goals);
  expect(current.livingSituation!.text).toEqual(segment.livingSituation!.text);
  expect(current.timeline[0]).toMatchObject({ ...segment.timeline[0], correction: source });
  expect(current.keepsakes[0]).toMatchObject({ ...keepsake, id: segment.keepsakes[0].id, ...source });
  expect(current.promises).toEqual(segment.promises);
  expect(current.jointPlans).toEqual(segment.jointPlans);
  expect(love.children[0]).toMatchObject({ ...child, corrections: [{ ...source, visibility: 'player_known' }] });
  expect(love.children[1]).toEqual(base.state.pureLove!.children[1]);
  expect(love.diaries).toEqual(base.state.pureLove!.diaries);
  expect(saved.state.npc).toEqual(base.state.npc);
  expect(saved.state.items).toEqual(base.state.items);
  expect((await repo.load(id)).pureLove).toEqual(love);
  const [backup] = await repo.exportBackup([id]);
  const restored = await open();
  await restored.importBackup(backup, (await restored.compareBackup(backup)).confirmation);
  expect((await restored.load(id)).pureLove).toEqual(love);
});

it('补录缺失动态只需业务值，程序从原存档补齐来源和观察地点', async () => {
  const state = partnerAlbum();
  const current = state.pureLove!.segments.reunion;
  delete current.activity;
  delete current.innerThought;
  delete current.longTermGoals;
  delete current.livingSituation;
  const { repo, base, input, segment } = await editor(state);
  const fields = {
    activity: { text: '上班途中', startedAt: null, expectedEndAt: null },
    innerThought: { text: '今天想早点回家。' },
    longTermGoals: { goals: ['采集口述史'] },
    livingSituation: { text: '各自生活' },
  };
  Object.assign(segment, fields);
  input.worldClock = '2026-11-09T10:00:00+08:00';
  const forged = editAtPath(input, '/pureLove/segments/reunion/activity/turnId', 'river-1');
  await expect(repo.savePlayerVariables(base, forged)).rejects.toThrow(/只读/);
  const saved = await repo.savePlayerVariables(base, input);
  const result = saved.state.pureLove!.segments.reunion;
  const source = { at: input.worldClock, turnId: state.journal.at(-1)!.turnId };
  expect(result).toMatchObject({
    activity: { ...fields.activity, ...source, observedLocationId: state.npc.partner.locationId },
    innerThought: { ...fields.innerThought, ...source }, longTermGoals: { ...fields.longTermGoals, ...source },
    livingSituation: { ...fields.livingSituation, ...source },
  });
  expect(segment).toEqual({ ...current, ...fields });
});

it('变量编辑禁止篡改隐藏子女、关系归属、记录来源、幂等回执和日记，公开关系纠为未知后同样受保护', async () => {
  const { repo, base, input, id } = await editor();
  const protectedFields: [string, unknown][] = [
    ['/relationshipMode', 'harem'], ['/appliedCommands', { forged: true }],
    ['/pureLove/activeSegmentId', 'first'], ['/pureLove/children/0/childNpcId', 'xing'],
    ['/pureLove/children/0/childIdentityKey', 'forged'], ['/pureLove/children/0/segmentId', 'first'],
    ['/pureLove/children/1/visibility', 'player_known'], ['/pureLove/children/1/kinship', 'step'],
    ['/pureLove/segments/reunion/id', 'first'], ['/pureLove/segments/reunion/npcId', 'zhou'],
    ['/pureLove/segments/reunion/identityKey', 'forged'], ['/pureLove/segments/reunion/origin', 'manual'],
    ['/pureLove/segments/reunion/history/0/status', 'engaged'], ['/pureLove/segments/reunion/history/0/endedBy', 'breakup'],
    ['/pureLove/segments/reunion/activity/observedLocationId', 'school'],
    ['/pureLove/segments/reunion/timeline/0/id', 'other'], ['/pureLove/segments/reunion/timeline/0/turnId', 'river-1'],
    ['/pureLove/segments/reunion/timeline/1/correction/reason', 'forged'],
    ['/pureLove/segments/reunion/promises/0/history/0/at', input.worldClock],
    ['/pureLove/segments/reunion/keepsakes/0/at', input.worldClock], ['/pureLove/segments/first', undefined],
    ['/pureLove/diaries/0/body', '改写'], ['/pureLove/autoDiary', false],
  ];
  for (const [path, value] of protectedFields) {
    expect(editableVariablePath(parsePointer(path), input), path).toBe(false);
    const forged = editAtPath(input, path, value);
    expect(() => validateVariableEdit(input, forged), path).toThrow(/只读/);
  }
  input.pureLove!.children[0].visibility = 'internal';
  const saved = await repo.savePlayerVariables(base, input);
  const child = saved.state.pureLove!.children[0];
  expect(child.visibility).toBe('internal');
  expect(child.corrections!.at(-1)!.visibility).toBe('internal');
  const forged = editAtPath(saved.state, '/pureLove/children/0/visibility', 'player_known');
  await expect(repo.savePlayerVariables(saved, forged)).rejects.toThrow(/只读/);
  expect(await repo.loadVariableSnapshot(id)).toEqual(saved);
});

it('历史关系结束后出生并登记的子女仍可纠正，亲子更正时间取当前回合', async () => {
  const state = partnerAlbum();
  const child = state.pureLove!.children[0];
  child.segmentId = 'first';
  child.bornAt = '2019-09-08T10:00:00+08:00';
  const { repo, base, input, id } = await editor(state);
  input.pureLove!.children[0].kinship = 'biological';
  await repo.savePlayerVariables(base, input);
  const archive = (await repo.load(id)).pureLove!;
  expect(archive.children[0]).toMatchObject({ ...child, kinship: 'biological', corrections: [{
    turnId: state.journal.at(-1)!.turnId, at: state.worldClock, visibility: 'player_known',
  }] });
  expect(archive.segments).toEqual(state.pureLove!.segments);
});

it('同时修正伴侣在场与行为时，观察地点跟随通用变量最终结算的位置', async () => {
  const { repo, base, input, segment } = await editor();
  expect(input.npc.partner.locationId).not.toBe(input.protagonist.locationId);
  input.npc.partner.onScene = true;
  segment.activity!.text = '和大家在一起。';
  const { state } = await repo.savePlayerVariables(base, input);
  expect(state.npc.partner.locationId).toBe(state.protagonist.locationId);
  expect(state.pureLove!.segments.reunion.activity!.observedLocationId).toBe(state.npc.partner.locationId);
});

it('知情纠错按原段落和人物确认，错误配对不建档，未公开关系不接受索引改写', async () => {
  const { repo, base, input, id } = await editor();
  const pair = { segmentId: 'reunion', childNpcId: 'xing' };
  for (const wrong of [{ ...pair, segmentId: 'first' }, { ...pair, childNpcId: 'zhou' }])
    await expect(repo.savePlayerVariables(base, input, wrong)).rejects.toThrow(/核对/);
  expect(await repo.loadVariableSnapshot(id)).toEqual(base);
  const saved = await repo.savePlayerVariables(base, input, pair);
  expect(saved.state.npc).toEqual(base.state.npc);
  const rows = saved.state.pureLove!.children;
  expect(rows).toHaveLength(2);
  expect(rows[0]).toEqual(base.state.pureLove!.children[0]);
  expect(rows[1]).toEqual({ ...base.state.pureLove!.children[1], visibility: 'player_known',
    disclosure: { turnId: input.journal.at(-1)!.turnId, at: input.worldClock, reason: '玩家修正档案' } });
  expect((await repo.load(id)).pureLove!.children).toEqual(rows);
});
