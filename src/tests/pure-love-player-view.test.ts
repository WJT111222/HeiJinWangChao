import { expect, it } from 'vitest';
import { pendingOpeningClock } from '../domain/openingTime';
import { applyPureLove, bindOpeningPartner, changeManualPartner } from '../domain/pureLove/apply';
import { applyPureLoveBackground } from '../domain/pureLove/background';
import { pureLoveContext } from '../domain/pureLove/projection';
import { emptyPureLove, type PureLoveChange } from '../domain/pureLove/schema';
import { GameStateSchema } from '../domain/state';
import { playerView } from '../ui/panels/playerView';
import { diaryArchive } from './fixtures/diaryArchive';
import { game, gameTime, npc } from './fixtures/game';

const target = { npcId: 'author', identityKey: 'identity-author' };
function contacts() {
  const state = game();
  state.relationshipMode = 'pureLove';
  state.pureLove = emptyPureLove();
  state.npc = {
    author: { ...npc('author'), gender: 'female', age: 25, affinity: -64 },
    adult: { ...npc('adult'), gender: 'male', birthDate: { year: 2008, month: 10, day: 18 } },
    young: { ...npc('young'), gender: 'male', birthDate: { year: 2008, month: 10, day: 19 } },
    unknown: { ...npc('unknown'), gender: 'unknown', age: 33 },
    noAge: { ...npc('noAge'), gender: 'male' },
    stranger: { ...npc('stranger'), gender: 'female', age: 27, affinity: 99 },
  };
  state.contactNpcIds = ['author', 'adult', 'young', 'unknown', 'noAge'];
  return GameStateSchema.parse(state);
}

it('旧档与后宫不设纯爱投影，空档案只列符合现有资格的联系人，手动换绑不改变人物资料', () => {
  expect(playerView(game())).not.toHaveProperty('pureLove');
  expect(playerView({ ...game(), relationshipMode: 'harem' })).not.toHaveProperty('pureLove');
  const state = contacts();
  const before = structuredClone(state.npc);
  const ids = () => playerView(state).pureLove!.candidates.map(person => person.id);
  expect(ids()).toEqual(['author']);
  state.haremGenderPreference = 'male';
  expect(ids()).toEqual(['adult']);
  state.haremGenderPreference = 'any';
  expect(ids()).toEqual(['author', 'adult']);
  changeManualPartner(state, target);
  expect(ids()).toEqual(['adult']);
  state.haremGenderPreference = 'male';
  const view = playerView(state);
  const active = view.pureLove!.active!;
  expect(active.person).toBe(view.npc.find(person => person.id === target.npcId));
  expect(active.person.affinity).toBe(-64);
  expect(active.status).toBe('unconfirmed');
  changeManualPartner(state, { npcId: 'adult', identityKey: 'identity-adult' });
  const latest = playerView(GameStateSchema.parse(state)).pureLove!;
  expect(latest.active!.person.age).toBe(18);
  expect(latest.previous[0].history.at(-1)?.endedBy).toBe('replaced');
  expect(state.npc).toEqual(before);
});

it('已确认的开局关系不提供换绑，待定时钟和未确认好感与人物名录一致', () => {
  const state = contacts();
  state.openingTimePending = true;
  state.worldClock = pendingOpeningClock;
  state.initialCompanionId = target.npcId;
  state.npc.author.affinity = 0;
  bindOpeningPartner(state, target, { turnId: 'opening', status: 'engaged' });
  state.haremGenderPreference = 'any';
  const view = playerView(GameStateSchema.parse(state));
  expect(view.pureLove).toMatchObject({
    active: { status: 'engaged', timePending: true, person: { affinity: null } }, candidates: [], autoDiary: true,
  });
  delete state.openingTimePending;
  state.worldClock = gameTime;
  state.npc.author.affinityConfirmed = true;
  state.pureLove!.autoDiary = false;
  expect(playerView(state).pureLove).toMatchObject({
    active: { timePending: false, person: { affinity: 0 } }, candidates: [], autoDiary: false,
  });
});

it('直接显示实际 NPC、场外观察和全部目标，关闭场外、移动、删除观察地点与到期均只标记旧记录', () => {
  const state = contacts();
  state.npc.author = { ...state.npc.author, kind: 'special', activeGoals: ['取档案'], detailedBackground: '档案管理员',
    habits: [], longTermMemories: [], offscreenTaskIds: [] };
  changeManualPartner(state, target);
  const segmentId = state.pureLove!.activeSegmentId!;
  const end = '2026-10-18T10:00:00+08:00';
  const activity = { text: '清点文件', startedAt: gameTime, expectedEndAt: end };
  const longTermGoals = ['学钢琴', '学法语', '独自旅行', '研究校史', '成为作家'];
  const innerThought = '纸上的墨迹比书写时淡了许多。'.repeat(75);
  applyPureLoveBackground(state, { type: 'ApplyPureLoveBackground', commandId: 'work', ...target,
    segmentId, expectedRevision: state.revision, evidence: '档案馆开门', changes: { activity, longTermGoals, innerThought } }, 'turn');
  const latest = (enabled = true) => playerView(state, undefined, undefined, enabled).pureLove!.active!;
  expect(latest()).toMatchObject({
    person: { locationId: 'chongqing', activeGoals: ['取档案'] },
    activity: { ...activity, at: gameTime, lastRecordedOnly: false },
    innerThought: { text: innerThought }, longTermGoals: { goals: longTermGoals },
  });
  expect(latest(false)).toMatchObject({ activity: { ...activity, lastRecordedOnly: true },
    innerThought: { lastRecordedOnly: true }, longTermGoals: { lastRecordedOnly: true } });
  state.locations.pier = { id: 'pier', name: '旧码头' };
  state.npc.author.locationId = 'pier';
  expect(latest()).toMatchObject({ person: { locationId: 'pier' }, activity: { ...activity, lastRecordedOnly: true } });
  state.npc.author.locationId = 'chongqing';
  state.worldClock = end;
  expect(latest().activity).toMatchObject({ ...activity, lastRecordedOnly: true });
  state.worldClock = gameTime;
  delete state.pureLove!.segments[segmentId].activity!.observedLocationId;
  expect(latest().activity).toMatchObject({ ...activity, lastRecordedOnly: true });
  expect(state.pureLove!.segments[segmentId].activity).not.toHaveProperty('lastRecordedOnly');
});

it('同一人多段档案按结束时间分开，亲子事实仅随原段落公开，内部亲子来源不得经同批记录的说明泄露', () => {
  const state = contacts();
  changeManualPartner(state, target);
  const first = state.pureLove!.activeSegmentId!;
  const episode = { ...target, segmentId: first };
  const parentage = { ...episode, childNpcId: 'young', childIdentityKey: state.npc.young.identityKey };
  const apply = (reason: string, turnId: string, ...changes: PureLoveChange[]) => applyPureLove(state, {
    type: 'ApplyPureLoveChanges', expectedRevision: state.revision, commandId: 'edit-' + turnId, evidence: reason, changes,
  }, turnId, []);
  const event = { ...episode, id: 'outing', text: '渡船', occurredAt: null };
  apply('初次看江', 't1', { ...event, op: 'timeline' });
  apply('INTERNAL_FAMILY', 't2',
    { ...parentage, op: 'child', kinship: 'biological', visibility: 'internal' },
    { ...event, op: 'correctTimeline', text: '渡船看江' },
    { ...episode, op: 'promise', content: '明年再来', id: 'return', status: 'pending' },
    { ...episode, op: 'jointPlan', content: '学习游泳', id: 'swim', status: 'preparing' },
    { ...episode, op: 'livingSituation', text: '隔江居住' },
    { ...episode, op: 'keepsake', id: 'ticket', name: '船票', meaning: '同行', description: '纸票', status: '遗失', obtainedAt: null });
  const firstView = playerView(GameStateSchema.parse(state)).pureLove!;
  expect(firstView.active!.children).toEqual([]);
  expect(firstView.active!.timeline).toMatchObject([{ text: '渡船看江', reason: '初次看江', correction: { at: gameTime, reason: '' } }]);
  expect(firstView.active!.keepsakes[0].status).toBe('遗失');
  expect(JSON.stringify(firstView)).not.toContain('INTERNAL_FAMILY');
  expect(state.pureLove!.segments[first].keepsakes[0].reason).toBe('INTERNAL_FAMILY');
  apply('INTERNAL_CORRECTION', 't3',
    { ...parentage, op: 'child', kinship: 'adoptive', visibility: 'internal' },
    { ...episode, op: 'promise', content: '冬天再来', id: 'return', status: 'renegotiated' });
  changeManualPartner(state, null);
  state.worldClock = '2026-10-19T10:00:00+08:00';
  changeManualPartner(state, target);
  changeManualPartner(state, null);
  changeManualPartner(state, target);
  apply('已公开', 't4', { ...parentage, op: 'discloseChild' });
  const view = playerView(GameStateSchema.parse(state));
  const { active, previous } = view.pureLove!;
  expect(previous).toHaveLength(2);
  expect(previous[1].id).toBe(first);
  expect(previous[1].children).toMatchObject([{ childNpcId: 'young', kinship: 'adoptive', visibility: 'player_known' }]);
  expect(previous[1].children[0].person).toBe(view.npc.find(person => person.id === 'young'));
  expect(previous[1].children[0]).not.toHaveProperty('corrections');
  expect(previous[1].promises[0].history).toHaveLength(2);
  expect(JSON.stringify(previous[1])).not.toMatch(/INTERNAL_CORRECTION|INTERNAL_FAMILY/);
  for (const segment of [active!, previous[0]]) {
    expect(segment.person).toBe(previous[1].person);
    expect(segment.children).toEqual([]);
    expect(segment.timeline).toEqual([]);
    expect(segment.keepsakes).toEqual([]);
  }
  state.npc.young.identityKey = 'different-person';
  expect(playerView(state).pureLove!.previous[1].children).toEqual([]);
});

it('只隐藏与内部亲子信息同源的说明，保留关系状态及同回合的独立缘由', () => {
  const state = contacts();
  const episode = { ...target, segmentId: 'formal' };
  const child = { ...episode, childNpcId: 'young', childIdentityKey: state.npc.young.identityKey };
  const evidence = 'INTERNAL_PARENTS';
  applyPureLove(state, {
    type: 'ApplyPureLoveChanges', expectedRevision: 0, commandId: 'formal-changes', evidence,
    changes: [
      { ...episode, op: 'establish', status: 'dating', mutual: true, relationshipCommandId: 'link' },
      { ...child, op: 'child', kinship: 'step', visibility: 'internal' },
    ],
  }, 'same-turn', [{ type: 'UpdateNpc', npcId: target.npcId, commandId: 'link', evidence, expectedRevision: 0,
    changes: { relationshipText: '双方确认关系' } }]);
  applyPureLove(state, {
    type: 'ApplyPureLoveChanges', expectedRevision: 0, commandId: 'travel', evidence: '在车站碰面',
    changes: [{ ...episode, op: 'timeline', id: 'station', text: '等车', occurredAt: null }],
  }, 'same-turn', []);
  const projected = playerView(GameStateSchema.parse(state)).pureLove!.active!;
  expect(projected.history).toMatchObject([{ status: 'dating', at: gameTime, reason: '' }]);
  expect(projected.timeline[0].reason).toBe('在车站碰面');
  expect(JSON.stringify(projected)).not.toContain(evidence);
  expect(state.pureLove!.segments.formal.history[0].reason).toBe(evidence);
});

it('完整档案和 AI 选录分离，浏览千条档案不触碰千篇日记正文', () => {
  const { after: state } = diaryArchive();
  const love = state.pureLove!;
  const segment = love.segments[love.activeSegmentId!];
  const source = { at: gameTime, turnId: 'history-1', reason: '记下一天' };
  for (let i = 0; i < 1000; i++) {
    const id = 'record-' + i;
    segment.timeline.push({ ...source, id, occurredAt: null, text: '渡江' + i });
    segment.keepsakes.push({ ...source, id, name: '票根' + i, obtainedAt: null, description: '纸票', meaning: '同行', status: '保留' });
    segment.promises.push({ id, history: [{ ...source, content: '记得明年再来', status: 'pending' }] });
    segment.jointPlans.push({ id, history: [{ ...source, content: '明年远行', status: 'preparing' }] });
  }
  expect(love.diaries).toHaveLength(1000);
  Object.defineProperty(love, 'diaries', { get: () => { throw Error('通用资料页不应读取日记正文'); } });
  const view = playerView(state);
  const current = view.pureLove!.active!;
  const context = pureLoveContext(state, 'story', new Set())!.active!;
  for (const key of ['timeline', 'keepsakes', 'promises', 'jointPlans'] as const) {
    expect(current[key]).toHaveLength(1000);
    expect(context[key]).toHaveLength(6);
  }
  expect(view.pureLove).not.toHaveProperty('diaries');
});
