import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, onTestFinished } from 'vitest';
import type { DomainCommand } from '../domain/commands';
import { createTurnDraft, rerollStory, TurnDraftSchema } from '../domain/drafts';
import { bindOpeningPartner, changeManualPartner } from '../domain/pureLove/apply';
import { emptyPureLove, type PureLoveCommand } from '../domain/pureLove/schema';
import { GameStateSchema, type GameState } from '../domain/state';
import { settleTurn } from '../domain/turnCommit';
import { projectTurn } from '../domain/turnProjection';
import { backupSummary, parseBackup, serializeBackup } from '../services/storage/backup';
import { SaveRepository } from '../services/storage/saveRepository';
import { game, npc } from './fixtures/game';
import { joinFamily } from './fixtures/harem';
import { completeDraft, elapsedVariables, submission } from './fixtures/turn';

type Change = Extract<PureLoveCommand['changes'][number], { op: 'establish' | 'end' }>;
type Establish = Extract<Change, { op: 'establish' }>;
type End = Extract<Change, { op: 'end' }>;
const partner = (npcId: string) => ({ npcId, identityKey: 'identity-' + npcId });
const dating = '两人明确确认，从今天起正式成为恋人。';
const proposal = (npcId = 'a', segmentId = 'first'): Establish => ({
  ...partner(npcId), op: 'establish', status: 'dating', mutual: true, segmentId,
  relationshipCommandId: 'relationship-' + npcId,
});

function initial() {
  const state = game();
  state.relationshipMode = 'pureLove';
  state.pureLove = emptyPureLove();
  state.haremGenderPreference = 'any';
  state.contactNpcIds = ['a', 'b'];
  state.npc.a = { ...npc('a'), name: '陈宁', age: 27, gender: 'female', appearedInStory: true, affinity: 0 };
  state.npc.b = { ...npc('b'), name: '苏航', age: 28, gender: 'male', appearedInStory: true };
  return state;
}

function commands(state: GameState, change: Change, relationshipText = '恋人') {
  const expectedRevision = state.revision, evidence = change.quote ?? '双方的选择';
  const update: Extract<DomainCommand, { type: 'UpdateNpc' }> = {
    type: 'UpdateNpc', npcId: change.npcId, commandId: change.relationshipCommandId,
    expectedRevision, evidence, changes: { relationshipText },
  };
  const love: PureLoveCommand = {
    type: 'ApplyPureLoveChanges', commandId: 'love-' + change.npcId, expectedRevision, evidence, changes: [change],
  };
  return [update, love] as const;
}

async function repository() {
  const repo = await SaveRepository.open('pure-love-turn', new IDBFactory());
  onTestFinished(() => repo.close());
  return repo;
}

async function ready(repo: SaveRepository, narrative: string, changes: readonly DomainCommand[]) {
  const variables = await elapsedVariables(repo, '经过一分钟。', 60);
  return completeDraft(repo, {
    narrative: narrative + '经过一分钟。', summary: narrative,
    variables: { ...variables, commands: [...changes, ...variables.commands] },
  });
}

// 准备只有人物阶段开启的完整回合，直接核对结算入口，避免因入库前拦截而漏测最终复核。
function entityTurn(state: GameState, narrative: string, changes: readonly DomainCommand[]) {
  const turnKind = state.turnNumber ? 'regular' : 'opening';
  const base = createTurnDraft(state.saveId, state.revision, 'episode-' + state.revision, turnKind, '', false, false, true);
  const draft = rerollStory(base, { turnKind, narrative, summary: narrative, variableGuide: [] });
  return TurnDraftSchema.parse({
    ...draft, stageStatus: { ...draft.stageStatus, entities: 'ready' },
    entities: {
      storyRevision: draft.storyRevision, candidateRevision: 1, requestRevision: 0, validation: 'structural',
      contactedNpcIds: state.contactNpcIds, result: { commands: changes, rejectedSuggestions: [], unresolved: [] },
    },
  });
}

describe('纯爱模式人物阶段与正式回合', () => {
  it.each([['a', 'female'], ['b', 'male'], ['b', 'any']] as const)(
    '明确相恋的 %s 在 %s 偏好下随 NPC 关系命令一同生效，重选正文撤去候选，重复提交不新增段落',
    async (id, preference) => {
      const repo = await repository(), state = initial();
      state.haremGenderPreference = preference;
      const original = await repo.create(state);
      const draft = await ready(repo, dating, commands(original, proposal(id)));
      const projected = projectTurn(original, draft);
      expect(projected.pureLove).toMatchObject({
        activeSegmentId: 'first', segments: { first: { ...partner(id), origin: 'story', status: 'dating' } },
      });
      expect(projected.npc[id]).toEqual({ ...original.npc[id], relationshipText: '恋人' });
      expect((await repo.load(state.saveId)).pureLove).toEqual(emptyPureLove());
      const rerolled = rerollStory(draft, { ...draft.story!, narrative: '两人互道早安。' });
      expect(projectTurn(original, rerolled).pureLove).toEqual(emptyPureLove());
      const committed = await repo.commitTurn(submission(draft));
      expect(committed.state.pureLove).toEqual(projected.pureLove);
      expect(committed.state.npc[id]).toEqual(projected.npc[id]);
      const replay = await repo.commitTurn(submission(draft));
      expect(replay.replayed).toBe(true);
      expect(replay.state.pureLove).toEqual(committed.state.pureLove);
    },
  );

  it('同回合通过 CreateNpc 建立关系，按稳定引用绑定，未获得号码时不登记联系人', async () => {
    const state = initial(), repo = await repository();
    await repo.create(state);
    const [, love] = commands(state, proposal('new'));
    const create: DomainCommand = {
      type: 'CreateNpc', commandId: 'relationship-new', evidence: dating,
      npc: { ...npc('new'), name: '张青', age: 27, gender: 'female', relationshipText: '恋人' },
    };
    const draft = await ready(repo, dating, [create, love]);
    const result = await repo.commitTurn(submission(draft));
    expect(result.state.pureLove?.segments.first).toMatchObject({ ...partner('new'), status: 'dating' });
    expect(result.state.npc.new.relationshipText).toBe('恋人');
    expect(result.state.contactNpcIds).toEqual(state.contactNpcIds);
  });

  it('手动绑定仅建立未确立档案，换人或解绑不动 NPC，同一人确立关系沿用原段落', async () => {
    const state = initial(), people = structuredClone(state.npc);
    changeManualPartner(state, partner('a'));
    changeManualPartner(state, partner('b'));
    changeManualPartner(state, null);
    expect(state.pureLove?.activeSegmentId).toBeUndefined();
    expect(Object.values(state.pureLove!.segments).map(segment => segment.status)).toEqual(['ended', 'ended']);
    changeManualPartner(state, partner('a'));
    const id = state.pureLove!.activeSegmentId!;
    expect(state.pureLove!.segments[id]).toMatchObject({ status: 'unconfirmed', origin: 'manual' });
    expect(state.npc).toEqual(people);
    const duplicate = entityTurn(state, dating, commands(state, proposal('a', 'duplicate')));
    expect(() => settleTurn(state, duplicate, state.updatedAt)).toThrow();
    const repo = await repository();
    await repo.create(state);
    const draft = await ready(repo, dating, commands(state, proposal('a', id)));
    const { state: committed } = await repo.commitTurn(submission(draft));
    expect(committed.pureLove?.activeSegmentId).toBe(id);
    expect(committed.pureLove!.segments[id].history.map(row => row.status)).toEqual(['unconfirmed', 'dating']);
    expect(Object.keys(committed.pureLove!.segments)).toHaveLength(3);
    expect(committed.npc.a.affinity).toBe(people.a.affinity);
    const engagement = { ...proposal('a', id), status: 'engaged', quote: '两人共同宣布订婚。' } satisfies Establish;
    const next = await ready(repo, engagement.quote, commands(committed, engagement, '未婚妻'));
    const result = await repo.commitTurn(submission(next));
    expect(result.state.pureLove!.segments[id].history.map(row => row.status)).toEqual(['unconfirmed', 'dating', 'engaged']);
    expect(result.state.npc.a.relationshipText).toBe('未婚妻');
  });

  it('未确立的 A 归档后正式绑定 B，A 的 NPC 数据保留，无法手动或自动覆盖正式关系', async () => {
    const state = initial(), repo = await repository();
    changeManualPartner(state, partner('a'));
    const first = state.pureLove!.activeSegmentId!;
    const original = await repo.create(state);
    const draft = await ready(repo, dating, commands(original, proposal('b', 'second')));
    const committed = (await repo.commitTurn(submission(draft))).state;
    expect(committed.pureLove?.activeSegmentId).toBe('second');
    expect(committed.pureLove!.segments[first].history.at(-1)).toMatchObject({ status: 'ended', endedBy: 'replaced' });
    expect(committed.npc.a).toEqual(original.npc.a);
    const before = structuredClone(committed);
    expect(() => changeManualPartner(committed, partner('a'))).toThrow();
    expect(() => changeManualPartner(committed, null)).toThrow();
    const competing = entityTurn(committed, dating, commands(committed, proposal('a', 'third')));
    expect(() => settleTurn(committed, competing, committed.updatedAt)).toThrow();
    expect(committed).toEqual(before);
    const regular = entityTurn(committed, '陈宁接受工作调动。', [{
      type: 'UpdateNpc', commandId: 'work', npcId: 'a', expectedRevision: committed.revision,
      evidence: '陈宁接受工作调动。', changes: { identity: '新部门主管' },
    }]);
    const later = settleTurn(committed, regular, committed.updatedAt);
    expect(later.npc.a.identity).toBe('新部门主管');
    expect(later.pureLove).toEqual(committed.pureLove);
  });
});

describe('关系结束后保留原段落', () => {
  it.each([
    { status: 'dating', text: '恋人', start: dating, reason: 'breakup', quote: '两人明确决定分手。', description: '前任' },
    { status: 'married', text: '妻子', start: '双方自愿登记结婚，正式成为夫妻。', reason: 'divorce', quote: '双方办完了离婚手续。', description: '前妻' },
    { status: 'married', text: '妻子', start: '双方自愿登记结婚，正式成为夫妻。', reason: 'bereavement', quote: '陈宁因病去世，林舟丧偶。', description: '已故妻子' },
  ] as const)('$reason 后保留历史记录、子女和日记', async ({ status, text, start, reason, quote, description }) => {
    const state = initial();
    const first = entityTurn(state, start, commands(state, { ...proposal(), status, quote: start }, text));
    const existing = settleTurn(state, first, state.updatedAt);
    const source = { turnId: first.turnId, at: existing.worldClock, reason: '已有记录' };
    existing.npc.child = { ...npc('child'), name: '小禾', age: 7, onScene: false };
    existing.pureLove!.children.push({
      ...source, segmentId: 'first', parentNpcId: 'a', childNpcId: 'child', childIdentityKey: 'identity-child',
      kinship: 'adoptive', protagonistParentage: 'confirmed', visibility: 'player_known',
    });
    existing.pureLove!.diaries.push({
      id: 'entry', segmentId: 'first', ...partner('a'), turnId: first.turnId, at: existing.worldClock, body: '那天窗外在下雨。\n',
    });
    existing.pureLove!.segments.first.timeline.push({ ...source, id: 'first-day', occurredAt: existing.worldClock, text: '雨天的合影' });
    const repo = await repository(), entry = { state: GameStateSchema.parse(existing) };
    await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation);
    const end: End = { ...partner('a'), op: 'end', reason, quote, relationshipCommandId: 'relationship-a', segmentId: 'first' };
    const ending = await ready(repo, quote, commands(existing, end, description));
    const ended = (await repo.commitTurn(submission(ending))).state;
    const archive = ended.pureLove!.segments.first;
    expect(ended.pureLove?.activeSegmentId).toBeUndefined();
    expect(archive.status).toBe('ended');
    expect(archive.history.at(-1)).toMatchObject({ status: 'ended', endedBy: reason, turnId: ending.turnId });
    expect(archive.timeline).toEqual(existing.pureLove!.segments.first.timeline);
    expect(ended.pureLove!.children).toEqual(existing.pureLove!.children);
    expect(ended.pureLove!.diaries).toEqual(existing.pureLove!.diaries);
    expect(ended.npc.a.relationshipText).toBe(description);
    const id = reason === 'bereavement' ? 'b' : 'a';
    const reuse = entityTurn(ended, dating, commands(ended, proposal(id, 'first')));
    expect(() => settleTurn(ended, reuse, ended.updatedAt)).toThrow();
    const next = await ready(repo, dating, commands(ended, proposal(id, 'second')));
    const { state: resumed } = await repo.commitTurn(submission(next));
    expect(resumed.pureLove?.activeSegmentId).toBe('second');
    expect(resumed.pureLove!.segments.second).toMatchObject({ ...partner(id), status: 'dating', timeline: [] });
    expect(resumed.pureLove!.segments.first).toEqual(archive);
    expect(resumed.pureLove!.diaries).toEqual(existing.pureLove!.diaries);
    expect(resumed.pureLove!.children).toEqual(existing.pureLove!.children);
  });
});

describe('关系命令复核', () => {
  it('同一游戏时钟下开局指定、正式换人和结束与段落 ID 的字典顺序无关', () => {
    const state = initial();
    state.initialCompanionId = 'a';
    bindOpeningPartner(state, partner('a'), { turnId: 'opening' });
    const first = settleTurn(state, entityTurn(state, dating, commands(state, proposal('b', '1'))), state.updatedAt);
    const end = { ...partner('b'), op: 'end', segmentId: '1', reason: 'breakup',
      relationshipCommandId: 'relationship-b', quote: '两人正式分手。' } satisfies End;
    const result = settleTurn(first, entityTurn(first, end.quote, commands(first, end, '前任')), first.updatedAt);
    expect(result.pureLove!.activeSegmentId).toBeUndefined();
    expect(Object.values(result.pureLove!.segments).map(row => row.status)).toEqual(['ended', 'ended']);
  });

  it('正式备份拒绝不存在的剧情来源回合，保留未修改的原存档', async () => {
    const state = initial();
    const result = settleTurn(state, entityTurn(state, dating, commands(state, proposal())), state.updatedAt);
    const repo = await repository();
    await repo.importBackup({ state: result }, (await repo.compareBackup({ state: result })).confirmation);
    const broken = structuredClone(result);
    broken.pureLove!.segments.first.history[0].turnId = 'missing';
    const backup = await serializeBackup([{ state: broken, summary: backupSummary(broken) }], 'test');
    expect((await parseBackup(backup)).entries[0].ok).toBe(false);
    await expect(repo.compareBackup({ state: broken })).rejects.toMatchObject({ code: 'CORRUPT_SAVE' });
    expect((await repo.load(state.saveId)).pureLove).toEqual(result.pureLove);
  });

  it('同一回合两个确立请求不能占用同一现役槽，人物变更一并回滚', async () => {
    const repo = await repository();
    const state = await repo.create(initial());
    const [first, love] = commands(state, proposal());
    const [second, competing] = commands(state, proposal('b', 'second'));
    love.changes.push(...competing.changes);
    const draft = await ready(repo, dating, [first, second, love]);
    expect(() => projectTurn(state, draft)).toThrow(expect.objectContaining({ code: 'PARTNER_CONFLICT' }));
    await expect(repo.commitTurn(submission(draft))).rejects.toThrow();
    expect(await repo.load(state.saveId)).toEqual(state);
  });

  it.each([
    { age: 17, gender: 'female', preference: 'any' },
    { age: undefined, gender: 'female', preference: 'female' },
    { age: 23, gender: 'unknown', preference: 'any' },
    { age: 23, gender: 'female', preference: 'male' },
    { age: 23, gender: 'male', preference: 'female' },
  ] as const)('不能为不符合资格的 $age/$gender 建立档案，偏好 $preference', ({ age, gender, preference }) => {
    const state = initial();
    Object.assign(state.npc.a, { age, gender });
    state.haremGenderPreference = preference;
    const before = structuredClone(state);
    expect(() => changeManualPartner(state, partner('a'))).toThrow();
    const draft = entityTurn(state, dating, commands(state, proposal()));
    expect(() => settleTurn(state, draft, state.updatedAt)).toThrow(expect.objectContaining({ code: 'PARTNER_ELIGIBILITY' }));
    expect(state).toEqual(before);
  });

  it('好感、称谓和正文都不能替代人物阶段的结构化关系命令', () => {
    const state = initial();
    state.npc.a.affinity = 100;
    const [update] = commands(state, proposal(), '已婚');
    const result = settleTurn(state, entityTurn(state, dating, [update]), state.updatedAt);
    expect(result.pureLove).toEqual(emptyPureLove());
    expect(result.npc.a).toEqual({ ...state.npc.a, relationshipText: '已婚' });
  });

  it.each([
    ['dating', '她把另一把钥匙留在了桌上。', '最默契的搭档'],
    ['engaged', 'On se dit oui.', '同事'],
    ['married', '旁人还误以为他们只是朋友。', '从前未曾答应表白的人'],
  ] as const)('允许直接确立 %s，正文、称谓、来源无需包含固定词句', async (status, story, text) => {
    const repo = await repository(), state = await repo.create(initial());
    const draft = await ready(repo, story, commands(state, { ...proposal(), status }, text));
    const result = (await repo.commitTurn(submission(draft))).state;
    expect(result.pureLove!.segments.first.history).toEqual([
      { status, reason: '双方的选择', turnId: draft.turnId, at: result.worldClock },
    ]);
    expect(result.npc.a).toEqual({ ...state.npc.a, relationshipText: text });
  });

  it('旧候选的说明只用于追溯，后续 NPC 写入按原顺序独立生效', () => {
    const state = initial();
    const [update, bind] = commands(state, { ...proposal(), quote: '旧候选说明，不是正文摘录' });
    bind.evidence = '阶段来源';
    const last = { ...update, commandId: 'last', changes: { relationshipText: '一起谱曲的朋友' } };
    const draft = entityTurn(state, '窗外下起了雨。', [update, bind, last]);
    const result = settleTurn(state, draft, state.updatedAt);
    expect(result.pureLove!.segments.first.history[0]).toMatchObject({ reason: '旧候选说明，不是正文摘录', status: 'dating' });
    expect(result.npc.a).toEqual({ ...state.npc.a, relationshipText: '一起谱曲的朋友' });
  });

  it('同批先正式结束 A 再确立 B，两段分别关联各自人物，关系描述原样保留', () => {
    const state = initial();
    const first = settleTurn(state, entityTurn(state, dating, commands(state, proposal())), state.updatedAt);
    const [leave, updates] = commands(first, { ...partner('a'), op: 'end', segmentId: 'first', reason: 'breakup',
      relationshipCommandId: 'relationship-a' }, '旧时同行的人');
    const [join, next] = commands(first, proposal('b', 'second'), '与我并肩的人');
    updates.changes.push(...next.changes);
    const draft = entityTurn(first, '后来，我们各自踏上新的旅程。', [leave, join, updates]);
    const result = settleTurn(first, draft, first.updatedAt);
    expect(result.pureLove?.activeSegmentId).toBe('second');
    expect(result.pureLove!.segments.first.history.at(-1)).toMatchObject({ status: 'ended', endedBy: 'breakup' });
    expect(result.pureLove!.segments.second).toMatchObject({ ...partner('b'), status: 'dating' });
    expect(result.npc.a.relationshipText).toBe('旧时同行的人');
    expect(result.npc.b.relationshipText).toBe('与我并肩的人');
  });

  it('不能重复确立、降级或使用错误段落和结束类型绕过婚姻结束', () => {
    const state = initial();
    const marriage: Establish = { ...proposal(), status: 'married' };
    const first = settleTurn(state, entityTurn(state, '我们签下名字。', commands(state, marriage)), state.updatedAt);
    const divorce: End = { ...partner('a'), op: 'end', reason: 'divorce',
      segmentId: 'first', relationshipCommandId: 'relationship-a' };
    const invalid: Change[] = [marriage, proposal(), { ...divorce, segmentId: 'other' }, { ...divorce, reason: 'breakup' }];
    for (const change of invalid) {
      const draft = entityTurn(first, '落笔。', commands(first, change));
      expect(() => settleTurn(first, draft, first.updatedAt)).toThrow(expect.objectContaining({ code: 'PARTNER_CONFLICT' }));
    }
    expect(first.pureLove!.segments.first.status).toBe('married');
    const result = settleTurn(first, entityTurn(first, '各自签好最后一页。', commands(first, divorce, '已婚')), first.updatedAt);
    expect(result.pureLove!.segments.first.history.at(-1)).toMatchObject({ status: 'ended', endedBy: 'divorce' });
    expect(result.npc.a.relationshipText).toBe('已婚');
  });

  it('同名不能替代稳定身份，拒绝缺失、错人、未写关系的引用，同人可共享最终描述', () => {
    const state = initial();
    state.npc.b.name = state.npc.a.name;
    const [update, bind] = commands(state, proposal());
    const badIdentity = entityTurn(state, dating, commands(state, { ...proposal(), identityKey: state.npc.b.identityKey }));
    expect(() => settleTurn(state, badIdentity, state.updatedAt)).toThrow(expect.objectContaining({ code: 'NPC_IDENTITY' }));
    const repeated = { ...bind, changes: [proposal(), { ...proposal(), status: 'engaged' as const }] };
    for (const draft of [
      entityTurn(state, dating, [{ ...update, npcId: 'b' }, bind]),
      entityTurn(state, dating, [bind]),
      entityTurn(state, dating, [{ ...update, changes: { identity: '新部门主管' } }, bind]),
      entityTurn(state, dating, [update, { ...repeated, changes: [proposal(), { ...proposal('b', 'second'), relationshipCommandId: update.commandId }] }]),
    ]) {
      expect(() => settleTurn(state, draft, state.updatedAt)).toThrow(expect.objectContaining({ code: 'PARTNER_REFERENCE' }));
    }
    expect(state.pureLove).toEqual(emptyPureLove());
    expect(state.npc.a.relationshipText).toBe('工作中相互信任');
    const result = settleTurn(state, entityTurn(state, dating, [update, repeated]), state.updatedAt);
    expect(result.pureLove!.segments.first.history.map(row => row.status)).toEqual(['dating', 'engaged']);
    expect(result.npc.a.relationshipText).toBe(update.changes.relationshipText);
  });

  it('独立存档写入不能绕过人物阶段提交关系，NPC 写入一并回滚', async () => {
    const repo = await repository(), state = await repo.create(initial());
    await expect(repo.save(state.saveId, state.revision, 'standalone', commands(state, proposal())))
      .rejects.toMatchObject({ code: 'STAGE_PERMISSION' });
    expect(await repo.load(state.saveId)).toEqual(state);
  });

  it('纯爱与后宫的命令互斥，旧档缺省沿用后宫权限', () => {
    const state = initial();
    const harem: DomainCommand = {
      type: 'ApplyHaremChanges', commandId: 'family', evidence: '正式入册', expectedRevision: 0,
      changes: [{ ...joinFamily('a', 100), op: 'join' }],
    };
    const familyDraft = entityTurn(state, '正式入册', [harem]);
    const pureDraft = entityTurn(state, dating, commands(state, proposal()));
    expect(() => settleTurn(state, familyDraft, state.updatedAt)).toThrow();
    delete state.pureLove;
    for (const mode of ['harem', undefined] as const) {
      state.relationshipMode = mode;
      expect(() => settleTurn(state, pureDraft, state.updatedAt)).toThrow();
      expect(settleTurn(state, familyDraft, state.updatedAt).harem?.members.a.id).toBe('a');
    }
  });

  it('空白纯爱档案不能由场外阶段写入后宫总体局势', async () => {
    const repo = await repository();
    const state = await repo.create(initial());
    const draft = await ready(repo, '大家互道晚安。', []);
    draft.world!.result.worldCommands.push({
      type: 'ApplyHaremBackground', commandId: 'background', evidence: '场外推进',
      changes: [{ op: 'overview', reason: '家人见面', value: { harmony: null, competition: null, summary: '各自回家' } }],
    });
    expect(() => projectTurn(state, draft)).toThrow(expect.objectContaining({ code: 'RELATIONSHIP_MODE_CONFLICT' }));
    expect(() => settleTurn(state, draft, state.updatedAt)).toThrow(expect.objectContaining({ code: 'RELATIONSHIP_MODE_CONFLICT' }));
  });

  it.each(['variables', 'world'] as const)('%s 不能接管纯爱关系写入', async stage => {
    const repo = await repository();
    const state = await repo.create(initial());
    const [update, love] = commands(state, proposal());
    const draft = await ready(repo, dating, [update]);
    const target = stage === 'variables' ? draft.variables!.result.commands : draft.world!.result.worldCommands;
    target.push(love);
    expect(() => projectTurn(state, draft)).toThrow(expect.objectContaining({ code: 'STAGE_PERMISSION' }));
    expect(() => settleTurn(state, draft, state.updatedAt)).toThrow(expect.objectContaining({ code: 'STAGE_PERMISSION' }));
    expect(state.pureLove).toEqual(emptyPureLove());
  });
});
