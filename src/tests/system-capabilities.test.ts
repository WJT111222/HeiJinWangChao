import { expect, it } from 'vitest';
import { followProtagonist } from '../domain/sceneTransitions';
import { checkRedParticipants, settleSystemSources } from '../domain/systemFlow/autonomous';
import { hasSystemCapability } from '../domain/systemFlow/capabilities';
import { initializeSystemDoll, systemDollId } from '../domain/systemFlow/doll';
import { dollCommand } from '../domain/systemFlow/dollCommands';
import { isProtagonistOnly, privateNpcMemory } from '../domain/systemFlow/publicity';
import { attentionConversion, systemPoints } from '../domain/systemFlow/rules';
import { systemTemplateIds } from '../domain/systemFlow/schema';
import { createSystemConfig, initializeSystem } from '../domain/systemFlow/templates';
import { applySystemCompletion } from '../services/ai/systemCreationCompletion';
import { game, npc } from './fixtures/game';

it.each([...systemTemplateIds, undefined])('模板 %s 的能力与原正反条件等价', id => {
  expect(hasSystemCapability(id, 'privateCompanion')).toBe(id === 'doll');
  expect(hasSystemCapability(id, 'companionOnlyAffinity')).toBe(id === 'doll');
  expect(!hasSystemCapability(id, 'adultWomenOnlyTasks')).toBe(id !== 'red');
  expect(hasSystemCapability(id, 'adultWomenOnlyAffinity')).toBe(id === 'red');
  expect(!hasSystemCapability(id, 'attentionDecay')).toBe(id !== 'clown');
  expect(hasSystemCapability(id, 'attentionConversion')).toBe(id === 'clown');
  expect(hasSystemCapability(id, 'customStats')).toBe(id === 'custom');
});

it('仅主角可见标记、普通人物和旧配置残留的灵偶引用各自独立', () => {
  const state = game();
  state.npc.friend = npc('friend');
  state.system = initializeSystem(createSystemConfig('doll'));
  initializeSystemDoll(state);
  const id = systemDollId(state)!;
  const move = { type: 'UpdateNpc' as const, commandId: 'move', expectedRevision: 0, evidence: '移动',
    npcId: id, changes: { locationId: 'dock' } };
  const ordinary = { ...move, npcId: 'friend' };
  const memory = { affectedEntityRefs: [{ kind: 'npc' as const, id }] };
  expect(dollCommand(state, move, 'world')).toBeUndefined();
  expect(dollCommand(state, ordinary, 'world')).toBe(ordinary);
  expect(privateNpcMemory(state, 'friend', memory)).toBe(true);
  expect(privateNpcMemory(state, id, memory)).toBe(false);
  state.protagonist.locationId = 'dock';
  followProtagonist(state);
  expect(state.npc[id].locationId).toBe('dock');
  expect(state.npc.friend.locationId).toBe('chongqing');

  state.system = initializeSystem({ ...createSystemConfig('custom'), specialFeatures: state.system.specialFeatures });
  expect(state.system.specialFeatures.doll?.npcId).toBe(id);
  expect(isProtagonistOnly(state.npc[id])).toBe(true);
  expect(systemDollId(state)).toBeUndefined();
  expect(privateNpcMemory(state, 'friend', memory)).toBe(false);
  expect(dollCommand(state, move, 'world')).toBe(move);
  state.protagonist.locationId = 'chongqing';
  followProtagonist(state);
  expect(state.npc[id].locationId).toBe('dock');
});

it('缺少系统或尚未分配灵偶时不借用普通人物的好感', () => {
  const state = game();
  state.npc.friend = npc('friend');
  initializeSystemDoll(state);
  expect(Object.keys(state.npc)).toEqual(['friend']);
  state.system = initializeSystem({ ...createSystemConfig('doll'), specialFeatures: {} });
  expect(systemDollId(state)).toBeUndefined();
  const points = systemPoints(state.system).value;
  settleSystemSources(state, structuredClone(state), 'turn-1');
  expect(systemPoints(state.system).value).toBe(points);
  initializeSystemDoll(state);
  expect(isProtagonistOnly(state.npc[systemDollId(state)!])).toBe(true);
});

it('任务目标限制由红颜模板决定，关注兑换也不能只看残留的数值和来源', () => {
  const state = game();
  state.npc.friend = npc('friend');
  const check = () => checkRedParticipants(state, { npcId: 'friend' });
  expect(check).not.toThrow();
  state.system = initializeSystem(createSystemConfig('red'));
  expect(check).toThrow(/成年/);
  state.system = initializeSystem(createSystemConfig('clown'));
  expect(check).not.toThrow();
  expect(attentionConversion(state.system)).toBeDefined();
  expect(attentionConversion({ ...state.system, templateId: 'custom' })).toBeUndefined();
});

it('只有自定义模板接受新增属性，不能用开局补全重命名积分', () => {
  const patch = JSON.stringify({ stats: [{ id: 'custom-1', name: '阅历' }, { id: 'points', name: '替代名' }] });
  for (const id of systemTemplateIds) {
    const config = createSystemConfig(id);
    const result = applySystemCompletion(patch, config);
    expect(result.stats.find(s => s.id === 'points')).toEqual(config.stats.find(s => s.id === 'points'));
    expect(result.stats.find(s => s.id === 'custom-1')?.name).toBe(id === 'custom' ? '阅历' : undefined);
  }
});
