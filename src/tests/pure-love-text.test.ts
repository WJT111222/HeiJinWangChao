import { expect, it } from 'vitest';
import { createTurnDraft, rerollStory, TurnDraftSchema } from '../domain/drafts';
import { emptyPureLove, PureLoveChangesSchema } from '../domain/pureLove/schema';
import type { GameState } from '../domain/state';
import { settleTurn } from '../domain/turnCommit';
import { projectTurn } from '../domain/turnProjection';
import { textVariableCatalog } from '../executors/variableText/catalog';
import { parseEntities, parseTextVariables } from '../services/validation/aiOutputs';
import { parsePartialEntities } from '../services/validation/partialOutputs';
import { game, npc } from './fixtures/game';

const target = { npcId: 'a', identityKey: 'identity-a', segmentId: 'first' };
const start = { ...target, op: 'establish', mutual: true, status: 'dating' };
const home = { ...target, op: 'livingSituation', text: '各自在自己的城市工作' };
const relation = 'set npc[a].relationshipText = "You and I."';
const edits = (...changes: unknown[]) => 'set pureLove.changes = ' + JSON.stringify(changes);
const wrap = (...lines: string[]) =>
  '<thinking>核对本轮记录。</thinking><说明>更新资料。</说明><命令>\n' + lines.join('\n') + '\n</命令>';

function initial() {
  const state = game();
  state.relationshipMode = 'pureLove';
  state.pureLove = emptyPureLove();
  state.haremGenderPreference = 'any';
  state.npc.a = { ...npc('a'), name: '陆言', gender: 'female', age: 29 };
  state.npc.b = { ...npc('b'), name: '陆言', gender: 'male', age: 29 };
  return state;
}

function story(state: GameState) {
  const mode = state.turnNumber ? 'regular' : 'opening';
  return rerollStory(createTurnDraft(state.saveId, state.revision, 't' + state.turnNumber, mode, '', false, false, true),
    { turnKind: mode, narrative: '列车缓缓驶出站台。', summary: '两人在车站道别。', variableGuide: [] });
}

async function candidate(state: GameState, text: string) {
  const draft = story(state);
  const { contactedNpcIds, ...result } = await parsePartialEntities(text, state, draft);
  expect(result.settlement?.skipped ?? []).toEqual([]);
  return TurnDraftSchema.parse({
    ...draft, stageStatus: { ...draft.stageStatus, entities: 'ready' },
    entities: { storyRevision: draft.storyRevision, requestRevision: 0, candidateRevision: 1,
      validation: 'structural', contactedNpcIds, result },
  });
}

it.each(['opening', 'regular'] as const)('%s 文本目录只在纯爱人物阶段提供全部操作，内部命令 ID 不要求模型提供', mode => {
  const catalog = textVariableCatalog(mode, 'entities', 'pureLove');
  const entry = catalog.entries.find(row => row.path === 'pureLove.changes');
  expect(entry).toMatchObject({ operation: 'set', commandType: 'ApplyPureLoveChanges' });
  const schema = JSON.stringify(entry!.valueSchema);
  for (const variant of PureLoveChangesSchema.element.options) expect(schema).toContain('"' + variant.shape.op.value + '"');
  expect(schema).not.toContain('relationshipCommandId');
  expect(JSON.stringify(catalog)).not.toContain('harem.changes');
  for (const other of [textVariableCatalog(mode, 'scene', 'pureLove'), textVariableCatalog(mode, 'entities', 'harem'),
    textVariableCatalog(mode)]) expect(JSON.stringify(other)).not.toContain('pureLove.changes');
});

it('同名人物与多次关系变化按实际 NPC 写入顺序分别关联，保留原文本行号和事件来源', async () => {
  const state = initial();
  const draft = await candidate(state, wrap(edits(start, home, { ...start, status: 'engaged' }),
    'set npc[b].relationshipText = "老相识"', relation,
    'set npc[a].affinityChange = {"to":31,"reason":"彼此支持","relationshipText":"相约同行"}'));
  const [batch, other, first, second] = draft.entities!.result.commands;
  expect(batch).toMatchObject({ commandId: 'entity-v1:s1:c1', changes: [
    { ...start, relationshipCommandId: first.commandId }, home, { status: 'engaged', relationshipCommandId: second.commandId },
  ] });
  expect(other).toMatchObject({ npcId: 'b', commandId: 'entity-v1:s1:c2' });
  const projected = projectTurn(state, draft);
  expect(state.pureLove).toEqual(emptyPureLove());
  const next = settleTurn(state, draft, state.updatedAt);
  expect(next.pureLove).toEqual(projected.pureLove);
  expect(next.pureLove!.segments.first.history.map(row => row.status)).toEqual(['dating', 'engaged']);
  expect(next.pureLove!.segments.first.livingSituation).toMatchObject({ text: home.text, turnId: draft.turnId });
  expect(next.npc.a).toMatchObject({ relationshipText: '相约同行', affinity: 31 });
  expect(next.npc.b).toMatchObject({ relationshipText: '老相识', affinity: 30 });
});

it('同轮新建角色与时间线记录可由前置的纯爱文本指令引用，结束后重新确立另建段落', async () => {
  const state = initial();
  const { id, ...person } = state.npc.b;
  delete state.npc.b;
  const partner = { npcId: id, identityKey: person.identityKey, segmentId: 'old' };
  const text = '<接触者>["b"]</接触者>' + wrap(edits({ ...start, ...partner },
    { ...partner, op: 'timeline', id: 'farewell', occurredAt: null, text: '第一次一同送站' }),
    'set npc[b] = ' + JSON.stringify(person));
  const opening = await candidate(state, text);
  expect(opening.entities!.result.commands[0]).toMatchObject({
    changes: [{ relationshipCommandId: opening.entities!.result.commands[1].commandId }, { id: 'farewell' }],
  });
  const first = settleTurn(state, opening, state.updatedAt);
  const again = await candidate(first, wrap('set npc[b].relationshipText = "旧识"',
    'set npc[b].relationshipText = "又一次并肩"',
    edits({ ...partner, op: 'end', reason: 'breakup' }, { ...start, ...partner, segmentId: 'new' })));
  const next = settleTurn(first, again, first.updatedAt);
  expect(next.pureLove!.segments.old.timeline).toEqual(first.pureLove!.segments.old.timeline);
  expect(next.pureLove!.segments.old.status).toBe('ended');
  expect(next.pureLove!.activeSegmentId).toBe('new');
  expect(next.pureLove!.segments.new.timeline).toEqual([]);
});

it('纯爱文本操作不能由现场接管，旧档和显式后宫也拒绝该路径', async () => {
  const state = initial();
  await expect(parseTextVariables(wrap(edits(start)), state, story(state)))
    .rejects.toMatchObject({ details: { fieldPath: 'text.permission_denied' } });
  delete state.pureLove;
  for (const mode of [undefined, 'harem'] as const) {
    state.relationshipMode = mode;
    await expect(parseEntities(wrap(relation, edits(start)), state, story(state)))
      .rejects.toMatchObject({ details: { fieldPath: 'text.permission_denied', commandIndex: 1 } });
  }
});

it.each([
  [edits(start)],
  ['set npc[b].relationshipText = "同行"', edits(start)],
  [relation, edits({ ...start, identityKey: 'identity-b' })],
  [relation, edits({ ...start, relationshipCommandId: 'missing' })],
  [relation, edits(start, { ...start, status: 'engaged', relationshipCommandId: 'missing' })],
  [relation, edits(start), edits(home)],
  [relation, edits(start, { ...home, segmentId: 'other' })],
  [relation, edits(start, { ...target, op: 'innerThought', text: '旅途顺利' })],
  [relation, edits(start, { ...target, op: 'diary', body: '不可写入' })],
])('无效身份、关系引用、段落或权限不能通过严格人物协议，%#', async (...lines) => {
  const state = initial(), before = structuredClone(state);
  await expect(parseEntities(wrap(...lines), state, story(state))).rejects.toThrow();
  expect(state).toEqual(before);
});
