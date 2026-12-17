import { expect, it } from 'vitest';
import { fingerprint } from '../domain/commands';
import { parsePointer, validateVariableEdit } from '../domain/playerVariables';
import { PureLoveCommandSchema } from '../domain/pureLove/schema';
import { privatePartnerRecord, registeredPaths, revisePath, rootsFor, sections } from '../ui/settings/variableSections';
import { partnerVariables, stagePartnerVariables } from '../ui/settings/partnerVariables';
import { partnerAlbum } from './fixtures/partnerAlbum';
import { worldState } from './fixtures/world';

it('实际存档根字段各归一个分区，登记表可检索准确的 JSON Pointer', () => {
  const state = worldState();
  expect(sections.flatMap((name) => rootsFor(state, name)).filter(key => Object.hasOwn(state, key)).sort()).toEqual(
    Object.keys(state).sort(),
  );
  expect(registeredPaths(state, '/npc/scene/age', 40)).toHaveLength(
    state.npc.scene.age === undefined ? 0 : 1,
  );
  expect(registeredPaths(state, '/protagonist/name', 40)).toEqual([
    { path: ['protagonist', 'name'], type: 'string' },
  ]);
  expect(registeredPaths(state, '', 4)).toHaveLength(5);
});

it('通用存档分区与路径索引不展开未公开亲子和日记原始归档', () => {
  const state = partnerAlbum();
  expect(state.pureLove!.children.some(row => row.visibility === 'internal')).toBe(true);
  expect(state.pureLove!.diaries.length).toBeGreaterThan(0);
  expect(rootsFor(state, '存档')).not.toContain('pureLove');
  expect(registeredPaths(state, '/pureLove', 40)).toEqual([]);
});

it('纯爱命令指纹不会经历史分区、路径检索或直接读取暴露未公开亲子，幂等原值不变', () => {
  const state = partnerAlbum();
  const child = state.pureLove!.children.find(row => row.visibility === 'internal')!;
  const { segmentId, childNpcId, childIdentityKey, kinship, visibility } = child;
  const { npcId, identityKey } = state.pureLove!.segments[segmentId];
  const command = PureLoveCommandSchema.parse({
    type: 'ApplyPureLoveChanges', commandId: 'change', expectedRevision: state.revision, evidence: child.reason,
    changes: [{ op: 'child', segmentId, npcId, identityKey, childNpcId, childIdentityKey, kinship, visibility }],
  });
  const raw = fingerprint(command);
  state.appliedCommands = [{ turnId: child.turnId, commandId: command.commandId, fingerprint: raw }];
  expect(raw).toContain(child.childIdentityKey);
  expect(rootsFor(state, '历史')).toEqual(['timeline', 'journal']);
  expect(registeredPaths(state, '/appliedCommands', 40)).toEqual([]);
  const legacy = worldState();
  for (const path of ['/appliedCommands', '/appliedCommands/0', '/appliedCommands/0/fingerprint']) {
    const [root] = parsePointer(path);
    expect(privatePartnerRecord(state, root)).toBe(true);
    expect(privatePartnerRecord(legacy, root)).toBe(false);
  }
  expect(rootsFor(legacy, '历史')).toContain('appliedCommands');
  expect(state.appliedCommands[0].fingerprint).toBe(raw);
});

it('路径操作保留类型与数组顺序，保护规则在同一份候选上执行', () => {
  const state = worldState();
  const aged = revisePath(state, '/protagonist/age', 'add', 1);
  const skills = revisePath(aged, '/protagonist/skills', 'push', '区域调查');
  expect(validateVariableEdit(state, skills).protagonist.skills).toEqual([
    ...state.protagonist.skills,
    '区域调查',
  ]);
  const result = revisePath(
    skills,
    '/protagonist/skills/' + state.protagonist.skills.length,
    'delete',
    undefined,
  );
  expect(validateVariableEdit(state, result)).toEqual({
    ...state,
    protagonist: { ...state.protagonist, age: state.protagonist.age + 1 },
  });
  expect(() => revisePath(state, '/npc', 'push', {})).toThrow();
  expect(() => revisePath(state, '/protagonist/age', 'add', '1')).toThrow();
  expect(() => revisePath(state, '/npc/__proto__', 'set', 'x')).toThrow();
  expect(() =>
    validateVariableEdit(state, revisePath(state, '/npc/scene/id', 'delete', undefined)),
  ).toThrow();
});

it('伴侣分区仅在纯爱模式登记可见业务值，拒绝内部身份、原文、技术字段与错误类型', () => {
  const state = partnerAlbum();
  expect(rootsFor(state, '伴侣')).toEqual(['pureLove']);
  expect(rootsFor(state, '后宫')).toEqual([]);
  expect(rootsFor(worldState(), '伴侣')).toEqual([]);
  const view = partnerVariables(state)!;
  const find = (path: string) => registeredPaths(state, '/pureLove/' + path, 40, view);
  expect(find('segments/reunion/activity/text')).toEqual([{
    path: ['pureLove', 'segments', 'reunion', 'activity', 'text'], type: 'string',
  }]);
  for (const path of ['children/1', 'diaries', 'autoDiary', 'segments/reunion/identityKey', 'segments/reunion/history'])
    expect(find(path)).toEqual([]);
  for (const path of ['children/1', 'diaries', 'segments/reunion/history', 'segments/reunion/identityKey',
    'segments/reunion/activity/text', 'segments/reunion/longTermGoals/goals']) {
    const next = revisePath(view, '/' + path, 'set', { id: 'forged' });
    expect(() => stagePartnerVariables(state, state, view, next)).toThrow();
  }
  expect(stagePartnerVariables(state, state, view, JSON.parse(JSON.stringify(view)))).toEqual(state);
});
