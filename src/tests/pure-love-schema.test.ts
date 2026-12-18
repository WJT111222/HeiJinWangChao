import { legacyMoneyFixture } from './fixtures/legacyMoney';
import { expect, it } from 'vitest';
import { changeManualPartner } from '../domain/pureLove/apply';
import { emptyPureLove, relationshipMode } from '../domain/pureLove/schema';
import { GameStateSchema } from '../domain/state';
import { backupSummary, parseBackup, serializeBackup } from '../services/storage/backup';
import { migrateSave } from '../services/storage/migrations';
import { game, gameTime, npc, story } from './fixtures/game';

const source = { at: gameTime, turnId: 'memory', reason: '搬家时一起整理旧物' };
const later = '2026-10-18T09:00:00+08:00';
const target = { npcId: 'partner', identityKey: 'identity-partner' };
const body = '  这是第一行。\n\n' + '沿着小路回家。'.repeat(300) + '\n';

function archive(gender: 'female' | 'male' = 'male') {
  const state = game();
  const love = emptyPureLove();
  state.relationshipMode = 'pureLove';
  state.pureLove = love;
  state.haremGenderPreference = gender;
  state.npc.partner = { ...npc('partner'), gender, age: 30, phoneContact: { status: 'known' } };
  state.npc.child = { ...npc('child'), age: 4 };
  state.contactNpcIds = ['partner'];
  changeManualPartner(state, target);
  state.revision = state.turnNumber = 1;
  state.journal.push({ turnId: source.turnId, revision: 1, story, relatedActorRefs: [] });
  const segmentId = love.activeSegmentId!;
  const segment = love.segments[segmentId];
  segment.activity = { ...source, text: '收拾书架', startedAt: gameTime, expectedEndAt: later, observedLocationId: 'chongqing' };
  segment.innerThought = { ...source, text: '想念老街' };
  segment.longTermGoals = { ...source, goals: ['完成学业', '开一家书店'] };
  segment.livingSituation = { ...source, text: '住在同一栋楼的不同楼层' };
  segment.timeline.push({ ...source, id: 'meeting', occurredAt: null, text: '在老街认识' });
  segment.keepsakes.push({ ...source, id: 'ticket', name: '老车票', obtainedAt: null,
    description: '褪色的纸质车票', meaning: '第一次同行', status: '夹在书中' });
  segment.promises.push({ id: 'visit', history: [
    { ...source, content: '下周回老街', status: 'pending' },
    { ...source, content: '下个月回老街', status: 'renegotiated' },
  ] });
  segment.jointPlans.push({ id: 'store', history: [{ ...source, content: '一起看店面', status: 'preparing' }] });
  love.children.push({ ...source, segmentId, childNpcId: 'child', childIdentityKey: 'identity-child', parentNpcId: 'partner',
    protagonistParentage: 'confirmed', kinship: 'adoptive', bornAt: '2022-01-01T10:00:00+08:00', visibility: 'internal' });
  love.diaries.push({ id: 'diary', ...target, segmentId, at: gameTime, turnId: source.turnId, body });
  return { state, love, segment };
}

it.each(['female', 'male'] as const)('未确立关系的 %s 档案可记录全部业务信息，归档后备份往返保留原文与来源', async gender => {
  const { state, love, segment } = archive(gender);
  expect(segment.status).toBe('unconfirmed');
  const people = structuredClone(state.npc);
  changeManualPartner(state, null);
  expect(segment.status).toBe('ended');
  expect(state.npc).toEqual(people);
  const encoded = await serializeBackup([{ state, summary: backupSummary(state) }], 'test');
  const { entries: [entry] } = await parseBackup(encoded);
  if (!entry.ok) throw Error(entry.error);
  expect(entry.state.pureLove).toEqual(love);
  expect(entry.state.pureLove!.diaries[0].body).toBe(body);
  expect(entry.state.haremGenderPreference).toBe(gender);
  expect(entry.state.npc).toEqual(people);
  expect(entry.state.items).toEqual({});
  expect(entry.state).not.toHaveProperty('harem');
});

it('档案拒绝重复的 NPC 变量和新感情分值，日记只存原文与归属信息', () => {
  const { state, segment, love } = archive();
  for (const key of ['name', 'age', 'locationId', 'activeGoals', 'affinity', 'relationshipText', 'loveScore']) {
    Object.assign(segment, { [key]: 10 });
    expect(GameStateSchema.safeParse(state).success, key).toBe(false);
    Reflect.deleteProperty(segment, key);
  }
  Object.assign(love.diaries[0], { summary: '不应另存摘要' });
  expect(() => migrateSave(state)).toThrow();
});

it('存档层拒绝跨段落、错误身份、无效纪念物与悬空地点、未来事件和不合法历史', () => {
  const invalid = [
    ({ segment }) => { segment.origin = 'opening'; },
    ({ segment }) => { segment.history.length = 0; },
    ({ segment }) => { segment.status = 'dating'; },
    ({ segment }) => { segment.activity!.startedAt = later; },
    ({ segment }) => { segment.activity!.observedLocationId = 'missing'; },
    ({ segment }) => { segment.timeline[0].occurredAt = later; },
    ({ segment }) => { segment.timeline.push(segment.timeline[0]); },
    ({ segment }) => { segment.keepsakes[0].obtainedAt = later; },
    ({ segment }) => { segment.keepsakes.push({ ...segment.keepsakes[0] }); },
    ({ segment }) => { Object.assign(segment.keepsakes[0], { itemRef: 'ticket' }); },
    ({ segment }) => { Object.assign(segment.keepsakes[0], { quantity: 1 }); },
    ({ segment }) => { segment.promises[0].history[1].at = later; },
    ({ love }) => { love.diaries[0].turnId = 'missing'; },
    ({ segment }) => { segment.timeline[0].turnId = 'missing'; },
    ({ love }) => { love.diaries[0].segmentId = 'other'; },
    ({ love }) => { love.diaries[0].identityKey = 'other'; },
    ({ love }) => { love.diaries.push(love.diaries[0]); },
    ({ love }) => { love.children[0].childIdentityKey = 'other'; },
    ({ love }) => { love.children[0].bornAt = later; },
    ({ love, segment }) => { love.segments.other = { ...segment, id: 'other' }; },
  ] satisfies Array<(entry: ReturnType<typeof archive>) => void>;
  for (const corrupt of invalid) {
    const entry = archive();
    corrupt(entry);
    expect(() => migrateSave(entry.state), String(corrupt)).toThrow(expect.objectContaining({ code: 'CORRUPT_SAVE' }));
  }
});

it('旧存档按后宫读取，无新字段持久化；伪装成旧版本的纯爱档案不能被迁移', () => {
  const legacy = game();
  for (const schemaVersion of [15, 16]) {
    const migrated = migrateSave(legacyMoneyFixture({ ...legacy, schemaVersion }));
    expect(relationshipMode(migrated)).toBe('harem');
    expect(migrated).not.toHaveProperty('relationshipMode');
    expect(migrated).not.toHaveProperty('pureLove');
  }
  const { state } = archive();
  for (const schemaVersion of [10, 12, 14, 15])
    expect(() => migrateSave(legacyMoneyFixture({ ...state, schemaVersion }))).toThrow(expect.objectContaining({ code: 'CORRUPT_SAVE' }));
});
