import { IDBFactory } from 'fake-indexeddb';
import { expect, it, onTestFinished } from 'vitest';
import { configureTurnStages, createTurnDraft } from '../domain/drafts';
import { editAtPath, validateVariableEdit } from '../domain/playerVariables';
import { pureLoveContext } from '../domain/pureLove/projection';
import { stageResponses } from '../services/ai/stageResponses';
import { parseBackup, serializeBackup } from '../services/storage/backup';
import { SaveRepository } from '../services/storage/saveRepository';
import { playerView } from '../ui/panels/playerView';
import { defaultSettings } from '../ui/settings/model';
import { partnerAlbum } from './fixtures/partnerAlbum';
import { captureRequest } from './fixtures/promptRequestScenarios';
import { completeDraft, elapsedVariables, submission } from './fixtures/turn';
import { worldResult } from './fixtures/world';

async function open() {
  const repo = await SaveRepository.open('partner-records', new IDBFactory());
  onTestFinished(() => repo.close());
  return repo;
}

async function editor() {
  const repo = await open();
  const state = partnerAlbum();
  const draft = createTurnDraft(state.saveId, state.revision, 'next-river', 'regular', '继续上课', true, true, true);
  const entry = { state, draft };
  await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation);
  const base = await repo.loadVariableSnapshot(state.saveId);
  const input = structuredClone(base.state);
  return { repo, base, input, id: state.saveId, segment: input.pureLove!.segments.reunion };
}

const shared = ['timeline', 'keepsakes', 'promises', 'jointPlans'] as const;
const added = {
  timeline: { text: '一同修好旧钟' },
  keepsakes: { name: '松木小鸟', description: '掌心大小', meaning: '第一次木工课', status: '陈列' },
  promises: { history: [{ content: '周六去赏梅', status: 'pending' }] },
  jointPlans: { history: [{ content: '平整荒地', status: 'active' }] },
};
const child = { segmentId: 'reunion', childNpcId: 'xu', kinship: 'step', visibility: 'player_known' };

it('只填业务字段可新增五类记录，跨库备份保留来源与身份，下一回合正文真实请求读取修订值', async () => {
  const { repo, base, input, segment, id } = await editor();
  const other = { state: { ...base.state, saveId: 'save-b' } };
  await repo.importBackup(other, (await repo.compareBackup(other)).confirmation);
  const otherBefore = await repo.load('save-b');
  for (const key of shared) Object.assign(segment, { [key]: [...segment[key], added[key]] });
  Object.assign(input.pureLove!, { children: [...input.pureLove!.children, child] });
  input.worldClock = '2026-11-09T14:00:00+08:00';
  const preview = validateVariableEdit(base.state, input);
  const { state } = await repo.savePlayerVariables(base, input);
  expect(state.pureLove).toEqual(preview.pureLove);
  expect(await repo.load('save-b')).toEqual(otherBefore);
  expect(state.npc).toEqual(base.state.npc);
  const love = (await repo.load(id)).pureLove!, current = love.segments.reunion;
  const source = { turnId: state.journal.at(-1)!.turnId, at: state.worldClock };
  const ids = shared.map(key => current[key].at(-1)!.id);
  expect(new Set(ids).size).toBe(4);
  for (const key of shared) {
    expect(current[key].slice(0, -1)).toEqual(base.state.pureLove!.segments.reunion[key]);
    const last = current[key].at(-1)!;
    expect(last).toMatchObject(added[key]);
    expect('history' in last ? last.history[0] : last).toMatchObject(source);
  }
  expect(current.timeline.at(-1)!.occurredAt).toBeNull();
  expect(current.keepsakes.at(-1)!.obtainedAt).toBeNull();
  expect(love.children.at(-1)).toMatchObject({ ...child, ...source, parentNpcId: 'partner',
    childIdentityKey: state.npc.xu.identityKey, protagonistParentage: 'confirmed' });
  const { entries: [backup] } = await parseBackup(await serializeBackup(await repo.exportBackup([id]), 'test'));
  if (!backup.ok) throw Error(backup.error);
  const restored = await open();
  await restored.importBackup(backup, (await restored.compareBackup(backup)).confirmation);
  const loaded = await restored.loadGame(id);
  expect(loaded.state.pureLove).toEqual(love);
  onTestFinished(() => stageResponses.clear());
  const { request } = await captureRequest({ stage: 'story', state: loaded.state, draft: loaded.draft!,
    userInput: loaded.draft!.userInput, mode: 'regular', settings: defaultSettings() }, 'openai');
  const body = JSON.parse(request.body).messages.map((item: { content: string }) => item.content).join('\n');
  for (const text of ['一同修好旧钟', '松木小鸟', '周六去赏梅', '平整荒地', '"childNpcId":"xu"', '"kinship":"step"'])
    expect(body.includes(text), text).toBe(true);
  expect(body.includes('"childNpcId":"xing"')).toBe(false);
});

it('移除五类记录及清空四项动态时不更改相邻项、未公开关系、NPC、日记和回执', async () => {
  const { repo, base, input, segment, id } = await editor();
  for (const key of shared) segment[key].shift();
  input.pureLove!.children.shift();
  for (const key of ['activity', 'innerThought', 'longTermGoals', 'livingSituation'] as const) delete segment[key];
  await repo.savePlayerVariables(base, input);
  const loaded = await repo.load(id);
  expect(loaded.pureLove).toEqual(input.pureLove);
  expect(loaded.npc).toEqual(base.state.npc);
  expect(loaded.items).toEqual(base.state.items);
  expect(loaded.appliedCommands).toEqual(base.state.appliedCommands);
});

it.each([false, true])('纠正后保留正文和其他候选，拒绝旧提交，剔除已过期的伴侣写入（停用缓存 %s）', async cached => {
  const { repo, input, id } = await editor();
  const ref = { segmentId: 'reunion', npcId: 'partner', identityKey: input.npc.partner.identityKey };
  const evidence = '沈知微整理了资料。', expectedRevision = input.revision;
  const clock = await elapsedVariables(repo, '经过一分钟', 60);
  const ready = await completeDraft(repo, { narrative: evidence, variables: { ...clock, commands: [
    ...clock.commands, { type: 'ApplyPureLoveChanges', commandId: 'records', expectedRevision, evidence, changes: [
      { ...ref, op: 'keepsake', id: 'ticket', ...added.keepsakes, obtainedAt: null },
      { ...ref, op: 'timeline', id: 'lunch', text: '一起用餐', occurredAt: null },
    ] },
  ] }, world: worldResult([{ ...ref, type: 'ApplyPureLoveBackground', commandId: 'activities', expectedRevision, evidence,
    changes: { innerThought: '过期的想法', longTermGoals: ['学习手语'] } }]) });
  if (cached) await repo.saveDraft(configureTurnStages(ready, { useEntityStage: false }), ready.draftRevision);
  const base = await repo.loadVariableSnapshot(id);
  const edited = structuredClone(base.state);
  const segment = edited.pureLove!.segments.reunion;
  segment.keepsakes.shift();
  delete segment.innerThought;
  const saved = await repo.savePlayerVariables(base, edited);
  expect(saved.draft!.story).toEqual(ready.story);
  await expect(repo.commitTurn(submission(ready))).rejects.toMatchObject({ code: 'DRAFT_CONFLICT' });
  const loaded = (await repo.loadGame(id)).draft!;
  expect(loaded).toEqual(saved.draft);
  const restored = cached ? await repo.saveDraft(configureTurnStages(loaded, { useEntityStage: true }), loaded.draftRevision) : loaded;
  expect(restored.variables).toEqual(ready.variables);
  const settled = await repo.commitTurn(submission(restored));
  const current = settled.state.pureLove!.segments.reunion;
  expect(current.keepsakes).toEqual(segment.keepsakes);
  expect(current.timeline.at(-1)?.text).toBe('一起用餐');
  expect(current.innerThought).toBeUndefined();
  expect(current.longTermGoals!.goals).toEqual(['学习手语']);
});

it('单独修订一件纪念物无需重调已完成的阶段', async () => {
  const { repo, input, id } = await editor();
  const ready = await completeDraft(repo, { variables: await elapsedVariables(repo, '经过一分钟', 60) });
  const base = await repo.loadVariableSnapshot(id);
  input.pureLove!.segments.reunion.keepsakes[0].name = '更正后的票根';
  const saved = await repo.savePlayerVariables(base, input);
  expect(saved.draft).toEqual({ ...ready, draftRevision: ready.draftRevision + 1 });
  const settled = await repo.commitTurn(submission(saved.draft!));
  expect(settled.state.pureLove!.segments.reunion.keepsakes[0].name).toBe('更正后的票根');
});

it('关系结束后旧段落的场外动态与日记建议失效，重读仍能提交正常候选', async () => {
  const { repo, input, id } = await editor();
  const ref = { segmentId: 'reunion', npcId: 'partner', identityKey: input.npc.partner.identityKey };
  const expectedRevision = input.revision, evidence = '沈知微翻开书。';
  const world = worldResult([{ ...ref, type: 'ApplyPureLoveBackground', commandId: 'thoughts', expectedRevision, evidence,
    changes: { innerThought: '过期动态' } }]);
  world.diaryRequest = { ...ref, reason: '回顾今天' };
  world.settlement = { accepted: 1, skipped: [] };
  const ready = await completeDraft(repo, { narrative: evidence, variables: await elapsedVariables(repo, '经过一分钟', 60), world });
  const base = await repo.loadVariableSnapshot(id);
  const current = input.pureLove!.segments.reunion;
  current.status = 'ended';
  current.history.at(-1)!.endedBy = 'divorce';
  await repo.savePlayerVariables(base, input);
  const { draft } = await repo.loadGame(id);
  expect(draft!.story).toEqual(ready.story);
  expect(draft!.variables).toEqual(ready.variables);
  expect(draft!.world!.result.worldCommands).toEqual([]);
  expect(draft!.world!.result.diaryRequest).toBeUndefined();
  expect(draft!.world!.result.settlement!.accepted).toBe(0);
  const { state } = await repo.commitTurn(submission(draft!));
  expect(state.pureLove!.activeSegmentId).toBeUndefined();
  expect(state.pureLove!.segments.reunion.innerThought).toEqual(current.innerThought);
  expect(state.pureLove!.diaries).toEqual(input.pureLove!.diaries);
});

it('同批增删改按原 ID 对齐，新旧段落独立，补录历史使用段内时间', async () => {
  const { repo, base, input, segment } = await editor();
  const prior = input.pureLove!.segments.first;
  segment.timeline.splice(1, 1);
  segment.timeline[1].text = '修正后一项';
  Object.assign(segment, { timeline: [...segment.timeline, added.timeline, { ...added.timeline }] });
  Object.assign(prior, { timeline: [...prior.timeline, { ...added.timeline }] });
  const { state } = await repo.savePlayerVariables(base, input);
  const records = state.pureLove!.segments.reunion.timeline;
  const old = base.state.pureLove!.segments.reunion.timeline;
  expect(records[1]).toMatchObject({ ...old[2], text: '修正后一项', correction: { at: input.worldClock } });
  expect(records.slice(2, -2)).toEqual(old.slice(3));
  expect(records.at(-1)!.id).not.toBe(records.at(-2)!.id);
  const previous = state.pureLove!.segments.first.timeline.at(-1)!;
  expect(previous.id).not.toBe(records.at(-2)!.id);
  expect(previous.at).toBe(prior.history.at(-1)!.at);
});

it('历史活动开始时间可晚于原记录，按需刷新段内来源且不使用人物现在的位置', async () => {
  const repo = await open();
  const state = partnerAlbum();
  const first = state.pureLove!.segments.first;
  first.activity = { ...first.innerThought!, text: '整理旧照片', startedAt: '2018-09-30T14:30:00+08:00',
    expectedEndAt: null, observedLocationId: 'school' };
  expect(state.npc[first.npcId].locationId).toBe('archive');
  const entry = { state };
  await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation);
  const base = await repo.loadVariableSnapshot(state.saveId);
  const path = '/pureLove/segments/first/activity/startedAt';
  const earlier = '2018-09-30T15:00:00+08:00';
  const updated = await repo.savePlayerVariables(base, editAtPath(state, path, earlier));
  expect(updated.state.pureLove!.segments.first.activity).toEqual({ ...first.activity, startedAt: earlier });
  const later = '2018-10-01T14:30:00+08:00';
  const saved = await repo.savePlayerVariables(updated, editAtPath(updated.state, path, later));
  const loaded = await repo.load(state.saveId);
  expect(loaded.pureLove!.segments.first.activity).toEqual({ ...first.activity, startedAt: later,
    at: first.history.at(-1)!.at, turnId: state.journal.at(-1)!.turnId, reason: '玩家修正档案' });
  expect(loaded.pureLove!.segments.reunion).toEqual(state.pureLove!.segments.reunion);
  await expect(repo.savePlayerVariables(saved, editAtPath(loaded, path, '2019-06-19T08:00:00+08:00')))
    .rejects.toThrow(/伴侣活动时间顺序无效/);
  await expect(repo.savePlayerVariables(saved, editAtPath(loaded, '/pureLove/segments/first/activity/expectedEndAt', earlier)))
    .rejects.toThrow(/伴侣活动时间顺序无效/);
  expect(await repo.load(state.saveId)).toEqual(loaded);
});

it('增删时不允许伪造来源、覆盖隐藏子女、篡改同组保留项，失败不落库', async () => {
  const { repo, base, input, segment, id } = await editor();
  const path = '/pureLove/segments/reunion/';
  const [visible, hidden] = input.pureLove!.children;
  const forged: [string, unknown][] = [
    [path + 'timeline', [{ ...added.timeline, id: 'other' }]],
    [path + 'timeline', [{ ...added.timeline, turnId: 'river-1' }]],
    [path + 'keepsakes', [{ ...segment.keepsakes[1], reason: '覆盖来源' }]],
    [path + 'jointPlans', [{ history: [{ ...added.jointPlans.history[0], at: input.worldClock }] }]],
    ['/pureLove/children', [visible]],
    ['/pureLove/children', [{ ...hidden, visibility: 'player_known' }]],
    ['/pureLove/children', [hidden, { ...child, childIdentityKey: 'forged' }]],
  ];
  for (const [field, value] of forged)
    await expect(repo.savePlayerVariables(base, editAtPath(input, field, value)), field).rejects.toThrow(/只读/);
  await expect(repo.savePlayerVariables(base, editAtPath(input, path + 'keepsakes', [{ ...added.keepsakes, meaning: '' }])))
    .rejects.toThrow(/纪念意义/);
  expect(await repo.loadVariableSnapshot(id)).toEqual(base);
});

it('纠错后移除旧分手、跨人建档、关联关系说明与下游建议，保留同批可独立生效的资料', async () => {
  const { repo, input, id } = await editor();
  const old = { segmentId: 'reunion', npcId: 'partner', identityKey: input.npc.partner.identityKey };
  const next = { segmentId: 'replacement', npcId: 'zhou', identityKey: input.npc.zhou.identityKey };
  const expectedRevision = input.revision, evidence = '沈知微出席展览。';
  const world = worldResult([{ ...next, type: 'ApplyPureLoveBackground', commandId: 'thoughts', expectedRevision, evidence,
    changes: { innerThought: '过期动态' } }]);
  world.diaryRequest = { ...next, reason: '回顾今天' };
  const clock = await elapsedVariables(repo, '经过一分钟', 60);
  const ready = await completeDraft(repo, { narrative: evidence, variables: { ...clock, commands: [
    ...clock.commands,
    { type: 'UpdateNpc', commandId: 'end', expectedRevision, evidence, npcId: old.npcId,
      changes: { relationshipText: '已经离婚', healthText: '轻微咳嗽' } },
    { type: 'UpdateNpc', commandId: 'new', expectedRevision, evidence, npcId: next.npcId,
      changes: { relationshipText: '已经结婚' } },
    { type: 'ApplyPureLoveChanges', commandId: 'records', expectedRevision, evidence, changes: [
      { ...old, op: 'timeline', id: 'hall', text: '参观展厅', occurredAt: null },
      { ...old, op: 'end', relationshipCommandId: 'end', reason: 'divorce' },
      { ...next, op: 'establish', relationshipCommandId: 'new', status: 'married', mutual: true },
      { ...next, op: 'timeline', id: 'hall', text: '另一段关系', occurredAt: null },
    ] },
  ] }, world });
  const base = await repo.loadVariableSnapshot(id);
  input.pureLove!.segments.reunion.status = 'dating';
  await repo.savePlayerVariables(base, input);
  const { draft } = await repo.loadGame(id);
  expect(draft!.story).toEqual(ready.story);
  expect(draft!.world!.result.worldCommands).toEqual([]);
  expect(draft!.world!.result.diaryRequest).toBeUndefined();
  const { state } = await repo.commitTurn(submission(draft!));
  expect(state.pureLove!.activeSegmentId).toBe(old.segmentId);
  expect(state.pureLove!.segments.reunion.status).toBe('dating');
  expect(state.pureLove!.segments.reunion.timeline.at(-1)!.text).toBe('参观展厅');
  expect(state.pureLove!.segments.replacement).toBeUndefined();
  expect(state.npc.partner.relationshipText).toBe(input.npc.partner.relationshipText);
  expect(state.npc.zhou.relationshipText).toBe(input.npc.zhou.relationshipText);
  expect(state.npc.partner.healthText).toBe('轻微咳嗽');
});

it('普通伴侣沿用原重要人物管理补录当前目标，地点和估时变化仅标记旧活动', async () => {
  const repo = await open();
  const state = partnerAlbum({ empty: true });
  const id = state.saveId, person = state.npc.zhou;
  const entry = { state };
  await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation);
  const bound = await repo.setManualPartner(await repo.loadVariableSnapshot(id), { npcId: person.id, identityKey: person.identityKey });
  const segmentId = bound.state.pureLove!.activeSegmentId!;
  expect(playerView(bound.state).pureLove!.active!.person).not.toHaveProperty('activeGoals');
  const promoted = await repo.setNpcImportance({ choice: 'special', saveId: id, operationId: 'promote',
    npcId: person.id, identityKey: person.identityKey, expectedRevision: bound.state.revision,
    expectedInstance: bound.instance, expectedManagementRevision: bound.state.npcManagementRevision ?? 0,
    expectedDraftRevision: bound.draft?.draftRevision, expectedTurnId: bound.draft?.turnId });
  expect(promoted.state.npc.zhou).toMatchObject({ kind: 'special', activeGoals: [], identityKey: person.identityKey, affinity: person.affinity });
  const base = await repo.loadVariableSnapshot(id);
  const goals = ['整理本周的影像资料'];
  const updated = editAtPath(base.state, '/npc/zhou/activeGoals', goals);
  const activity = { text: '找机位', startedAt: null, expectedEndAt: '2026-11-08T11:00:00+08:00' };
  Object.assign(updated.pureLove!.segments[segmentId], { activity });
  const saved = await repo.savePlayerVariables(base, updated);
  expect(playerView(saved.state).pureLove!.active!).toMatchObject({
    person: { activeGoals: goals }, activity: { ...activity, lastRecordedOnly: false },
  });
  expect(saved.state.pureLove!.segments[segmentId]).not.toHaveProperty('activeGoals');
  const moved = await repo.savePlayerVariables(saved, editAtPath(saved.state, '/npc/zhou/locationId', 'school'));
  expect(playerView(moved.state).pureLove!.active!).toMatchObject({
    person: { locationId: 'school' }, activity: { ...activity, lastRecordedOnly: true },
  });
  const later = editAtPath(moved.state, '/npc/zhou/locationId', person.locationId);
  later.worldClock = activity.expectedEndAt;
  await repo.savePlayerVariables(moved, later);
  const loaded = await repo.load(id);
  expect(pureLoveContext(loaded, 'world', new Set())!.active!.activity).toMatchObject({ ...activity, lastRecordedOnly: true });
  expect(loaded.pureLove).toEqual(saved.state.pureLove);
  expect(loaded.npc.zhou).toMatchObject({ identityKey: person.identityKey, activeGoals: goals, affinity: person.affinity });
});

it('同次移除错误亲子关系并为同一已知人物重新选段，仍保留其他未公开关系和人物档案', async () => {
  const { repo, base, input, id } = await editor();
  const [, hidden] = input.pureLove!.children;
  const replacement = { segmentId: 'second', childNpcId: 'he', kinship: 'adoptive' };
  const edited = editAtPath(input, '/pureLove/children', [hidden, replacement]);
  await repo.savePlayerVariables(base, edited);
  const state = await repo.load(id);
  expect(state.npc).toEqual(input.npc);
  expect(state.pureLove!.children).toEqual([hidden, expect.objectContaining({
    ...replacement, parentNpcId: 'zhou', childIdentityKey: state.npc.he.identityKey,
    visibility: 'player_known', at: state.worldClock, turnId: state.journal.at(-1)!.turnId,
  })]);
  const hiddenReplacement = { ...replacement, childNpcId: hidden.childNpcId };
  const current = await repo.loadVariableSnapshot(id);
  await expect(repo.savePlayerVariables(current, editAtPath(state, '/pureLove/children',
    [hiddenReplacement, state.pureLove!.children[1]]))).rejects.toThrow(/只读/);
  expect(await repo.load(id)).toEqual(state);
});
