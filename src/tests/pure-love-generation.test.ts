import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TurnDraft } from '../domain/drafts';
import type { GameState } from '../domain/state';
import { settleTurn } from '../domain/turnCommit';
import { projectTurn } from '../domain/turnProjection';
import { AiClient } from '../services/ai/client';
import { inspectedContext, payloadMessages } from '../services/ai/inspection';
import { record, string } from '../services/ai/protocols';
import { stageResponses } from '../services/ai/stageResponses';
import { SaveRepository } from '../services/storage/saveRepository';
import { createProfileSave } from '../ui/creation/model';
import { StoryStage } from '../workflows/storyStage';
import { TurnCoordinator } from '../workflows/turnCoordinator';
import { initialCompanionCreation } from './fixtures/initialCompanions';
import { talentAi, talentJson } from './fixtures/talentAi';
import { variableTextEnvelope } from './fixtures/variableReply';

const saveId = 'save-a', dbName = 'pure-love-generation';
const stages = ['story', 'entities', 'variables', 'world'];
let factory: IDBFactory, repo: SaveRepository;
beforeEach(async () => {
  factory = new IDBFactory();
  vi.stubGlobal('indexedDB', factory);
  repo = await SaveRepository.open(dbName, factory);
});
afterEach(() => { repo.close(); stageResponses.clear(); vi.unstubAllGlobals(); });

async function create(gender: 'male' | 'female', selected: boolean) {
  const form = initialCompanionCreation(1);
  const state = await createProfileSave(repo, {
    ...form, relationshipMode: 'pureLove', haremGenderPreference: 'any',
    companions: [{ ...form.companions[0], gender, ...(selected ? { openingPartner: {} } : {}) }],
  }, talentAi('openai').settings);
  return { state, person: { npcId: 'companion', identityKey: state.npc.companion.identityKey } };
}

const story = (text: string) => talentJson('openai', `<正文>${text}</正文><短期记忆>${text}</短期记忆><变量规划>[]</变量规划>`);
const updates = (...records: object[]) => 'set pureLove.changes = ' + JSON.stringify(records);
const timeline = (id: string) => ({ op: 'timeline', id, occurredAt: null, text: '一起修好北桥的第一条木船。' });
const thoughts = { innerThought: '新做的船桨得再打磨一下。', longTermGoals: ['整理一本木船修造手册'] };
const sharedLife = '各自有住处，每周在船厂碰面。';
const observe = (state: GameState, segmentId: string) => ({
  type: 'ApplyPureLoveBackground', commandId: 'observe', evidence: '在船厂查看修复进展',
  expectedRevision: state.revision, npcId: 'companion', identityKey: state.npc.companion.identityKey, segmentId,
  changes: { ...thoughts, activity: { text: '打磨船桨', startedAt: state.worldClock, expectedEndAt: null } },
});
const submission = (draft: TurnDraft) => ({
  draft, nextAction: '', useEntityStage: draft.useEntityStage,
  useVariableStage: draft.useVariableStage, useWorldStage: draft.useWorldStage,
});

// 仅替换网络响应，依次执行实际请求组装、候选校验与存储。下游读到的内容从出站请求反查。
async function generate(state: GameState, options: {
  entities?: string[]; world?: object; narrative?: string; contacts?: string[];
  skip?: 'entities' | 'world'; interrupt?: 'cancel' | 'fail';
} = {}) {
  const input = talentAi('openai');
  const { runtime } = input.settings;
  runtime.useEntityStage = options.skip !== 'entities';
  runtime.useWorldStage = options.skip !== 'world';
  runtime.failureAutoRetry = false;
  const saved = (await repo.loadDraft(saveId))!;
  const draft = saved.turnKind === 'regular' && !saved.userInput
    ? await repo.bindTurnAction(saved, '到船厂看看。', true, runtime.useWorldStage, runtime.useEntityStage)
    : saved;
  const clock = new Date(Date.parse(state.worldClock) + 600_000).toISOString();
  const calls: string[] = [];
  let worldContext: Record<string, unknown> | undefined;
  const client = new AiClient(async (_url, init) => {
    const body = record(JSON.parse(String(init!.body)));
    const stage = string(body.model);
    calls.push(stage);
    if (stage === 'story') return story(options.narrative ?? '十分钟后，两人修好木船，店主开始打磨船桨。');
    if (stage === 'entities') return talentJson('openai', `<接触者>${JSON.stringify(options.contacts ?? ['companion'])}</接触者>` +
      variableTextEnvelope(`<命令>\n${(options.entities ?? []).join('\n')}\n</命令>`));
    if (stage === 'variables') return talentJson('openai', variableTextEnvelope(`<命令>\nset worldClock = "${clock}"\n</命令>`));
    if (stage !== 'world') throw Error('意外的请求 ' + stage);
    worldContext = inspectedContext(payloadMessages(body, 'openai'));
    if (options.interrupt === 'fail') return Response.json({}, { status: 401 });
    if (options.interrupt === 'cancel') runner.cancel();
    return talentJson('openai', JSON.stringify({
      worldCommands: options.world ? [options.world] : [], taskCommands: [], eventCommands: [], visibleHooks: [], unresolved: [],
    }));
  });
  const runner = new TurnCoordinator(repo, client);
  try {
    const result = await runner.generate({ ...input, draft });
    expect(result.status).toBe('complete');
    expect(await repo.load(saveId)).toEqual(state);
    return { draft: result.draft, calls, worldContext, clock };
  } finally { runner.dispose(); }
}

it.each(['female', 'male'] as const)('开局指定 %s 后未确立也能记录共同生活和个人动态，提交与重放一致', async gender => {
  const { state, person } = await create(gender, true);
  const segmentId = state.pureLove!.activeSegmentId!, target = { ...person, segmentId };
  const { draft, calls, worldContext, clock } = await generate(state, {
    entities: [updates({ ...target, op: 'livingSituation', text: sharedLife }, { ...target, ...timeline('boat') },
      { ...target, op: 'pregnancy', value: { status: 'confirmed', visibility: 'player_known' } })],
    world: observe(state, segmentId),
  });
  expect(calls).toEqual(stages);
  expect(worldContext).toMatchObject({ worldClock: clock, BASE_SAVE_REVISION: state.revision,
    PURE_LOVE_CONTEXT: { active: { ...target, status: 'unconfirmed', livingSituation: { text: sharedLife } } } });
  const pregnancy = gender === 'female' ? { status: 'confirmed', visibility: 'player_known' } : undefined;
  expect(record(record(record(worldContext).PURE_LOVE_CONTEXT).active).pregnancy).toEqual(pregnancy);
  expect(draft.entities!.result.commands.map(c => c.type)).toEqual(['ApplyPureLoveChanges']);
  expect(draft.world!.result.worldCommands.map(c => c.type)).toEqual(['ApplyPureLoveBackground']);
  const candidate = projectTurn(state, draft);
  expect(candidate.pureLove!.segments[segmentId].activity).toBeUndefined();
  const preview = projectTurn(state, draft, draft.world!.result.worldCommands);
  const committed = await repo.commitTurn(submission(draft));
  expect(committed.state.pureLove).toEqual(preview.pureLove);
  const savedPregnancy = committed.state.pureLove!.segments[segmentId].pregnancy;
  if (pregnancy) expect(savedPregnancy).toMatchObject({ ...pregnancy, turnId: draft.turnId, at: clock });
  else expect(savedPregnancy).toBeUndefined();
  expect(committed.state.pureLove!.segments[segmentId]).toMatchObject({
    ...person, origin: 'opening', status: 'unconfirmed',
    livingSituation: { text: sharedLife, turnId: draft.turnId, at: clock },
    timeline: [{ id: 'boat', occurredAt: null, turnId: draft.turnId }],
    activity: { text: '打磨船桨', startedAt: state.worldClock, expectedEndAt: null, at: clock },
    innerThought: { text: thoughts.innerThought }, longTermGoals: { goals: thoughts.longTermGoals },
  });
  expect(committed.state.npc.companion.affinity).toBe(state.npc.companion.affinity);
  expect(committed.state.npc.companion.relationshipText).toBe(state.npc.companion.relationshipText);
  repo.close();
  repo = await SaveRepository.open(dbName, factory);
  expect(await repo.load(saveId)).toEqual(committed.state);
  const replay = await repo.commitTurn(submission(draft));
  expect(replay.replayed).toBe(true);
  expect(replay.state.pureLove).toEqual(committed.state.pureLove);
});

it('手动绑定联系人后可分别关闭人物或场外阶段，另一阶段不代写，回档恢复原来的动态', async () => {
  const { state, person } = await create('male', false);
  const opening = await repo.commitTurn(submission((await generate(state)).draft));
  const bound = await repo.setManualPartner(opening, person);
  expect(bound.state.npc).toEqual(opening.state.npc);
  const segmentId = bound.state.pureLove!.activeSegmentId!;
  const observing = await generate(bound.state, { skip: 'entities', world: observe(bound.state, segmentId) });
  expect(observing.calls).toEqual(['story', 'variables', 'world']);
  const first = await repo.commitTurn(submission(observing.draft));
  const snapshot = first.state.pureLove!.segments[segmentId];
  expect(snapshot).toMatchObject({ origin: 'manual', status: 'unconfirmed', timeline: [], activity: { text: '打磨船桨' } });
  const next = await generate(first.state, { skip: 'world', entities: [updates({ ...person, segmentId, ...timeline('built') })] });
  expect(next.calls).toEqual(['story', 'entities', 'variables']);
  const second = await repo.commitTurn(submission(next.draft));
  expect(second.state.pureLove!.segments[segmentId]).toEqual({
    ...snapshot, timeline: [{ id: 'built', occurredAt: null, text: timeline('built').text,
      turnId: next.draft.turnId, at: next.clock, reason: expect.any(String) }],
  });
  const undone = await repo.undoTurn({ saveId, expectedRevision: second.state.revision,
    expectedDraft: second.draft, operationId: 'undo-shared-record' });
  expect(undone.state.pureLove).toEqual(first.state.pureLove);
  await expect(repo.commitTurn(submission(next.draft))).rejects.toThrow();
});

it('人物文本增量登记与更正共同事务，子女独立建档，场外个人目标和背包互不联动', async () => {
  const { state, person } = await create('female', true);
  const segmentId = state.pureLove!.activeSegmentId!, target = { ...person, segmentId };
  const child = { ...target, childNpcId: 'jo', childIdentityKey: 'jo-identity' };
  const profile = { identityKey: child.childIdentityKey, kind: 'ordinary', name: '小乔', age: 8,
    aliases: [], skills: [], onScene: true, locationId: state.protagonist.locationId, affinity: 30,
    relationshipText: '一同生活的孩子', memories: [], knownInformation: [] };
  const link = { ...child, op: 'child', kinship: 'adoptive', bornAt: '2018-08-16T10:00:00+08:00', visibility: 'internal' };
  const memento = { ...target, op: 'keepsake', id: 'photo', name: '合影', description: '桅杆下的照片',
    obtainedAt: '2026-10-18T08:08:00+08:00', meaning: '一家人合力修好第一条船', status: '夹在书里' };
  const promise = { ...target, op: 'promise', id: 'copy', content: '把照片洗出两份', status: 'pending' };
  const plan = { ...target, op: 'jointPlan', id: 'voyage', content: '全家试航', status: 'preparing' };
  const first = await generate(state, {
    narrative: '一家人在修好的船前拍照，约好洗出两份，共同准备试航。', contacts: ['companion', 'jo'],
    entities: ['set npc[jo] = ' + JSON.stringify(profile),
      updates({ ...target, ...timeline('first') }, memento, promise, plan, link)],
    world: observe(state, segmentId),
  });
  expect(first.worldContext?.PURE_LOVE_CONTEXT).toMatchObject({
    active: { keepsakes: [{ id: 'photo', status: memento.status }], jointPlans: [{ status: plan.status }] },
    children: [{ childNpcId: 'jo', visibility: 'internal' }],
  });
  const saved = (await repo.commitTurn(submission(first.draft))).state;
  expect(saved.npc.jo).toMatchObject(profile);
  expect(saved.pureLove!.segments[segmentId].keepsakes).toMatchObject([{ name: '合影', obtainedAt: memento.obtainedAt }]);
  const second = await generate(saved, {
    narrative: '核对相片上的时间，孩子带走了新冲印的照片。试航已经开始。',
    entities: [updates({ ...target, ...timeline('first'), op: 'correctTimeline', occurredAt: memento.obtainedAt },
      { ...memento, status: '已赠予小乔' }, { ...promise, status: 'fulfilled' }, { ...plan, status: 'active' },
      { ...child, op: 'discloseChild' })],
  });
  const next = (await repo.commitTurn(submission(second.draft))).state;
  const segment = next.pureLove!.segments[segmentId];
  expect(segment.timeline).toMatchObject([{ turnId: first.draft.turnId, occurredAt: memento.obtainedAt,
    correction: { turnId: second.draft.turnId } }]);
  expect(segment.keepsakes).toMatchObject([{ id: 'photo', status: '已赠予小乔' }]);
  expect(segment.promises[0].history.map(row => row.status)).toEqual(['pending', 'fulfilled']);
  expect(segment.jointPlans[0].history.map(row => row.status)).toEqual(['preparing', 'active']);
  expect(segment.longTermGoals).toEqual(saved.pureLove!.segments[segmentId].longTermGoals);
  expect(next.pureLove!.children).toMatchObject([{ parentNpcId: person.npcId, childNpcId: 'jo',
    kinship: link.kinship, bornAt: link.bornAt, visibility: 'player_known', disclosure: { turnId: second.draft.turnId } }]);
  expect(next.npc.jo).toEqual(saved.npc.jo);
  expect(next.items).toEqual(state.items);
  expect(next.economy).toEqual(state.economy);
});

it('纯爱只隔离无效妊娠，正式关系、共同生活和正文仍正常保存', async () => {
  const { state, person } = await create('female', false);
  const target = { ...person, segmentId: 'first' };
  const valid = { status: 'suspected', visibility: 'player_known' };
  const pregnancy = (value: object, identityKey = person.identityKey) => ({ ...target, identityKey, op: 'pregnancy', value });
  const narrative = '两人在船厂停下手里的活，约好从今天起以恋人的身份相处。';
  const { draft, calls, worldContext } = await generate(state, {
    narrative,
    entities: ['set npc[companion].relationshipText = "恋人"', updates(
      { ...target, op: 'establish', status: 'dating', mutual: true },
      pregnancy({ ...valid, status: 'unsupported' }),
      pregnancy(valid, 'wrong-identity'),
      pregnancy(valid),
      pregnancy({ ...valid, status: 'confirmed', confirmedAt: '2099-10-18T08:10:00+08:00' }),
      { ...target, op: 'livingSituation', text: sharedLife },
    )],
  });
  expect(calls).toEqual(stages);
  expect(draft.entities?.result.rejectedSuggestions).toHaveLength(2);
  expect(worldContext?.PURE_LOVE_CONTEXT).toMatchObject({ active: { status: 'dating', pregnancy: valid } });
  const { state: next } = await repo.commitTurn(submission(draft));
  expect(next.pureLove?.segments.first).toMatchObject({ status: 'dating', pregnancy: valid,
    livingSituation: { text: sharedLife } });
  expect(next.pureLove?.segments.first.pregnancy?.confirmedAt).toBeUndefined();
  expect(next.npc.companion.relationshipText).toBe('恋人');
  expect(next.journal.at(-1)?.story.narrative).toBe(narrative);
  expect(await repo.load(saveId)).toEqual(next);
});

it('同回合自动建立档案并记录场外动态，正式结束后再相恋使用新段落，旧档不会串写', async () => {
  const { state, person } = await create('female', false);
  const establish = (segmentId: string) => ({ ...person, segmentId, op: 'establish', status: 'dating', mutual: true });
  const together = 'set npc[companion].relationshipText = "今后一起走的人"';
  const first = await generate(state, {
    narrative: '两人交换了钥匙，店主留在船厂整理木料。',
    entities: [together, updates(establish('first'), { ...person, segmentId: 'first', ...timeline('boat') })],
    world: observe(state, 'first'),
  });
  expect(first.calls).toEqual(stages);
  expect(first.worldContext?.PURE_LOVE_CONTEXT).toMatchObject({ active: {
    ...person, segmentId: 'first', status: 'dating', timeline: [{ id: 'boat', text: timeline('boat').text }],
  } });
  const dating = (await repo.commitTurn(submission(first.draft))).state;
  expect(dating.npc.companion.relationshipText).toBe('今后一起走的人');
  expect(dating.pureLove!.segments.first).toMatchObject({ origin: 'story', status: 'dating', activity: { turnId: first.draft.turnId } });
  const ending = await generate(dating, {
    narrative: '彼此把钥匙交还给对方，随后各自离开。',
    entities: ['set npc[companion].relationshipText = "老朋友"', updates({ ...person, segmentId: 'first', op: 'end', reason: 'breakup' })],
  });
  const ended = (await repo.commitTurn(submission(ending.draft))).state;
  expect(ended.pureLove!.activeSegmentId).toBeUndefined();
  expect(ended.pureLove!.segments.first.status).toBe('ended');
  const again = await generate(ended, { narrative: '两人再次交换了钥匙。',
    entities: [together, updates(establish('again'))], world: observe(ended, 'again') });
  const resumed = (await repo.commitTurn(submission(again.draft))).state;
  expect(resumed.pureLove!.activeSegmentId).toBe('again');
  expect(resumed.pureLove!.segments.again).toMatchObject({ status: 'dating', timeline: [], activity: { turnId: again.draft.turnId } });
  expect(resumed.pureLove!.segments.first).toEqual(ended.pureLove!.segments.first);
});

it.each(['cancel', 'fail'] as const)('场外阶段 %s 后保留人物候选，重启只补场外，重新生成正文撤销两阶段候选', async interrupt => {
  const { state, person } = await create('female', true);
  const segmentId = state.pureLove!.activeSegmentId!;
  const world = observe(state, segmentId);
  await expect(generate(state, { entities: [updates({ ...person, segmentId, ...timeline('pending') })], world, interrupt }))
    .rejects.toMatchObject({ code: interrupt === 'cancel' ? 'cancelled' : 'authorization' });
  repo.close();
  repo = await SaveRepository.open(dbName, factory);
  const restored = await repo.loadGame(saveId);
  expect(restored.state).toEqual(state);
  expect(restored.draft!.world).toBeUndefined();
  expect(restored.draft!.entities!.result.commands.map(c => c.type)).toEqual(['ApplyPureLoveChanges']);
  const resumed = await generate(state, { world });
  expect(resumed.calls).toEqual(['world']);
  expect(resumed.draft.entities).toEqual(restored.draft!.entities);
  expect(resumed.draft.world!.result.worldCommands.map(c => c.type)).toEqual(['ApplyPureLoveBackground']);
  const rerolled = await new StoryStage(repo, new AiClient(async () => story('两人尚未动工，正在商量去哪里买木料。')))
    .generate({ ...talentAi('openai'), draft: resumed.draft });
  expect(rerolled.entities).toBeUndefined();
  expect(rerolled.world).toBeUndefined();
  await expect(repo.commitTurn(submission(resumed.draft))).rejects.toMatchObject({ code: 'DRAFT_CONFLICT' });
  const replacement = await generate(state);
  expect(replacement.calls).toEqual(['entities', 'variables', 'world']);
  expect((await repo.commitTurn(submission(replacement.draft))).state.pureLove).toEqual(state.pureLove);
});

it('正式提交复核已生成的两阶段候选，拒绝被替换的身份、错误段落及失效版本', async () => {
  const { state, person } = await create('female', true);
  const segmentId = state.pureLove!.activeSegmentId!;
  const { draft } = await generate(state, {
    entities: [updates({ ...person, segmentId, ...timeline('valid') })], world: observe(state, segmentId),
  });
  for (const stage of ['entities', 'world'] as const) {
    for (const field of ['identityKey', 'segmentId', 'expectedRevision'] as const) {
      const forged = structuredClone(draft);
      const command = stage === 'entities' ? forged.entities!.result.commands[0] : forged.world!.result.worldCommands[0];
      if (command.type !== 'ApplyPureLoveChanges' && command.type !== 'ApplyPureLoveBackground') throw Error('未收到纯爱候选');
      if (field === 'expectedRevision') command.expectedRevision++;
      else (command.type === 'ApplyPureLoveChanges' ? command.changes[0] : command)[field] = 'other';
      const code = field === 'expectedRevision' ? 'REVISION_CONFLICT' : stage === 'entities' ? 'PARTNER_REFERENCE'
        : field === 'identityKey' ? 'NPC_IDENTITY' : 'PARTNER_CONFLICT';
      expect(() => settleTurn(state, forged, state.updatedAt)).toThrow(expect.objectContaining({ code }));
    }
  }
  expect(() => settleTurn(state, { ...draft, baseSaveRevision: state.revision + 1 }, state.updatedAt))
    .toThrow(expect.objectContaining({ code: 'REVISION_CONFLICT' }));
  expect(await repo.load(saveId)).toEqual(state);
  const result = (await repo.commitTurn(submission(draft))).state;
  expect(result.pureLove!.segments[segmentId].timeline).toHaveLength(1);
});
