import { expect, it } from 'vitest';
import { applySystemDelivery } from '../domain/commands';
import { NpcCreationSchema } from '../domain/npc/schema';
import { pendingOpeningClock } from '../domain/openingTime';
import { GameStateSchema } from '../domain/state';
import { checkRedParticipants, settleSystemSources } from '../domain/systemFlow/autonomous';
import { initializeSystemDoll, systemDollId } from '../domain/systemFlow/doll';
import { applySystemCommand, attentionConversion, convertAttention, systemPoints } from '../domain/systemFlow/rules';
import type { SystemTemplateId } from '../domain/systemFlow/schema';
import { createSystemConfig, defaultAffinitySources, initializeSystem } from '../domain/systemFlow/templates';
import { game, gameTime, npc } from './fixtures/game';

const bound = (template: SystemTemplateId) => Object.assign(game(), { system: initializeSystem(createSystemConfig(template)) });
const after = (hours: number) => new Date(Date.parse(gameTime) + hours * 3600000).toISOString();
const adult = (id: string, name: string, affinity = 0) => ({ ...npc(id), name, age: 18, gender: 'female' as const, affinity });
const adjust = (s: ReturnType<typeof bound>, statId: string, delta: number, from = gameTime) =>
  applySystemCommand(s, { type: 'AdjustSystemStat', commandId: 'adjust', evidence: '现场有人围观', statId, delta },
    'current-turn', applySystemDelivery, from);

it('好感按每个 NPC 与档位一次结算，跳档逐档给奖，回落、重放和其他人的分数互不影响', () => {
  const s = bound('custom');
  s.system.pointSources = defaultAffinitySources();
  s.npc.first = adult('first', '林青', 60);
  s.npc.second = adult('second', '马元', 20);
  const before = structuredClone(s);
  settleSystemSources(s, before, 'one');
  expect(systemPoints(s.system).value).toBe(65);
  expect(s.system.records).toHaveLength(4);
  s.npc.first.affinity = 0;
  settleSystemSources(s, before, 'two');
  s.npc.first.affinity = 80;
  settleSystemSources(s, before, 'three');
  settleSystemSources(s, before, 'three');
  expect(systemPoints(s.system).value).toBe(85);
  expect(s.system.sourceProgress?.affinity).toEqual({ first: [20, 40, 60, 80], second: [20] });
  const replay = structuredClone(before);
  settleSystemSources(replay, before, 'one');
  expect(systemPoints(replay.system).value).toBe(65);
  expect(GameStateSchema.parse(s).system).toEqual(s.system);
});

it('定时按游戏时间补齐多期，跨回合保留零头，暂停和未确定的开场时钟不发分', () => {
  const s = bound('custom');
  s.system.pointSources = [{ kind: 'periodic', intervalHours: 6, points: 4 }];
  const before = structuredClone(s);
  s.worldClock = after(5);
  settleSystemSources(s, before, 'five');
  expect(systemPoints(s.system).value).toBe(30);
  const atFive = structuredClone(s);
  s.worldClock = after(19);
  settleSystemSources(s, atFive, 'nineteen');
  settleSystemSources(s, atFive, 'nineteen');
  expect(systemPoints(s.system).value).toBe(42);
  s.worldClock = after(24);
  settleSystemSources(s, atFive, 'twenty-four');
  expect(systemPoints(s.system).value).toBe(46);
  const pending = { ...before, worldClock: pendingOpeningClock, openingTimePending: true as const };
  const opened = structuredClone(before);
  settleSystemSources(opened, pending, 'unknown');
  expect(opened).toEqual(before);
});

it('同一回合先升档再回落时，只给已经采纳过的真实关系写入发放一次', () => {
  const s = bound('red');
  s.npc.person = adult('person', '于梅', 19);
  const before = structuredClone(s);
  const changes = { relationshipText: '如实记录本次关系变化' };
  const batch = [[19, 40], [40, 19]].map(([from, to], i) => ({
    commandId: 'rel-' + i, type: 'UpdateNpc' as const, npcId: 'person', expectedRevision: s.revision, changes, evidence: '本回合相处',
    affinityChange: { from, to, reason: '实际相处后的态度' },
  }));
  settleSystemSources(s, before, 'turn', batch);
  settleSystemSources(s, before, 'turn', batch);
  expect(s.npc.person.affinity).toBe(19);
  expect(systemPoints(s.system).value).toBe(45);
  const isolated = structuredClone(before);
  settleSystemSources(isolated, before, 'turn');
  expect(systemPoints(isolated.system).value).toBe(30);
});

it('关注度只衰减已过的完整游戏日，跨日逐期取整，先衰减旧关注再处理本回合调整', () => {
  const s = bound('clown');
  const attention = s.system.stats.find(stat => stat.id === 'attention')!;
  attention.value = 35;
  const before = structuredClone(s);
  s.worldClock = after(23.9);
  settleSystemSources(s, before, 'evening');
  expect(attention.value).toBe(35);
  const evening = structuredClone(s);
  s.worldClock = after(48);
  settleSystemSources(s, evening, 'second-day');
  settleSystemSources(s, evening, 'second-day');
  expect(attention.value).toBe(22);
  const same = structuredClone(before);
  for (const day of [1, 2]) {
    const prior = structuredClone(same);
    same.worldClock = after(day * 24);
    settleSystemSources(same, prior, 'day-' + day);
  }
  expect(same.system.stats[1].value).toBe(22);
  const fresh = bound('clown');
  fresh.system.stats[1].value = 9;
  fresh.worldClock = after(24);
  adjust(fresh, 'attention', 2);
  expect(fresh.system.stats[1].value).toBe(9);
  expect(systemPoints(fresh.system).value).toBe(30);
});

it('红颜任务引用全部为年满十八岁的女性，原文明确指向未成年或年龄未知的人物不会混入任务', () => {
  const s = bound('red');
  s.npc.ok = adult('ok', '林棠', 40);
  s.npc.young = { ...adult('young', '陈小花', 80), age: 17 };
  s.npc.unknown = { ...adult('unknown', '方暮', 80), age: undefined };
  s.npc.man = { ...npc('man'), gender: 'male', age: 30, affinity: 80 };
  const task = { npcId: 'ok', goal: '了解林棠的工作', condition: '完成会面' };
  expect(() => checkRedParticipants(s, task)).not.toThrow();
  for (const id of ['young', 'unknown', 'man', 'missing']) {
    expect(() => checkRedParticipants(s, { ...task, npcId: id })).toThrow();
    expect(() => checkRedParticipants(s, { ...task, participantNpcIds: [id] })).toThrow();
  }
  expect(() => checkRedParticipants(s, { ...task, goal: '带陈小花散步' })).toThrow();
  expect(() => checkRedParticipants(s, { ...task, condition: '与方暮见面' })).toThrow();
  s.npc.young.name = '林棠';
  expect(() => checkRedParticipants(s, task)).not.toThrow();
  settleSystemSources(s, structuredClone(s), 'one');
  expect(systemPoints(s.system).value).toBe(45);
});

it('小丑保留高关注度直到主动兑换，积分容量不足时只扣实换部分，同一操作不重复扣除', () => {
  const s = bound('clown'), p = systemPoints(s.system);
  adjust(s, 'attention', 825);
  expect(s.system.stats[1].value).toBe(825);
  expect(p.value).toBe(30);
  expect(attentionConversion(s.system)).toEqual({ points: 82, units: 820, unitsPerPoint: 10 });
  p.max = 33;
  expect(attentionConversion(s.system)).toEqual({ points: 3, units: 30, unitsPerPoint: 10 });
  convertAttention(s, 'exchange');
  convertAttention(s, 'exchange');
  expect(s.system.stats[1].value).toBe(795);
  expect(p.value).toBe(33);
  expect(s.system.records.filter(row => row.source === 'conversion')).toHaveLength(1);
  expect(() => convertAttention(s, 'no-space')).toThrow();
  expect(attentionConversion(bound('custom').system)).toBeUndefined();
});

it('灵偶在开局建立正式独立人物，同名与已有 ID 不会劫持，程序标记无法由模型创建', () => {
  const s = bound('doll');
  const configured = s.system.specialFeatures.doll!;
  configured.name = '光羽'; configured.appearance = '淡紫光影'; configured.personality = '喜欢推理';
  s.npc['system-doll'] = adult('system-doll', '光羽', 80);
  initializeSystemDoll(s);
  initializeSystemDoll(s);
  const id = systemDollId(s)!;
  expect(id).not.toBe('system-doll');
  expect(s.npc[id]).toMatchObject({ name: '光羽', appearance: '淡紫光影', temperament: '喜欢推理', protagonistOnly: true,
    affinity: 0, onScene: true, locationId: s.protagonist.locationId });
  expect(NpcCreationSchema.safeParse(s.npc[id]).success).toBe(false);
  s.npc[id].affinity = 40;
  settleSystemSources(s, structuredClone(s), 'doll-affinity');
  expect(systemPoints(s.system).value).toBe(45);
  expect(s.system.stats.map(stat => stat.id)).toEqual(['points']);
  expect(Object.keys(s.npc)).toHaveLength(2);
  expect(GameStateSchema.parse(s)).toEqual(s);
});
