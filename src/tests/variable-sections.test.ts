import { expect, it } from 'vitest';
import { fingerprint } from '../domain/commands';
import { parsePointer, validateVariableEdit } from '../domain/playerVariables';
import { PureLoveCommandSchema } from '../domain/pureLove/schema';
import { privatePartnerRecord, registeredPaths, revisePath, rootsFor, sections } from '../ui/settings/variableSections';
import { partnerVariables, stagePartnerVariables, variableDiffView } from '../ui/settings/partnerVariables';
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

it('伴侣分区在同一草稿补录、删除和改写时保留原记录归属，不因子女移位误显内部事实', () => {
  const state = partnerAlbum();
  const love = state.pureLove!, segment = love.segments.reunion;
  const view = partnerVariables(state)!;
  const input = JSON.parse(JSON.stringify(view));
  const changes = input.segments.reunion;
  delete changes.keepsakes[0];
  changes.keepsakes[1].meaning = '旧杯子';
  changes.keepsakes.new = {
    name: '船票', description: '纸票', status: '装裱', meaning: '过江', obtainedAt: null,
  };
  delete changes.activity;
  delete input.children[0];
  const pending = stagePartnerVariables(state, state, view, input);
  const visible = partnerVariables(pending, state)!;
  expect(Object.keys(visible.children)).toEqual([]);
  expect(JSON.stringify(visible)).not.toContain(love.children[1].reason);
  const updated = validateVariableEdit(state, pending);
  const { children, segments } = updated.pureLove!;
  expect(children).toEqual([love.children[1]]);
  expect(updated.npc).toEqual(state.npc);
  expect(segments.reunion.activity).toBeUndefined();
  expect(segments.reunion.keepsakes).toHaveLength(2);
  expect(segments.reunion.keepsakes[0]).toMatchObject({ id: segment.keepsakes[1].id, meaning: '旧杯子' });
  expect(segments.reunion.keepsakes[1].name).toBe('船票');
  expect(segments.reunion.keepsakes[1].id).not.toBe(segment.keepsakes[0].id);
});

it('已知子女按可见序号编辑，隐藏行前置及重复编辑未保存的新记录不改变归属', () => {
  const original = partnerAlbum();
  const [hidden, visible] = original.pureLove!.children.reverse();
  const first = partnerVariables(original)!;
  expect(Object.keys(first.children)).toEqual(['0']);
  const input = JSON.parse(JSON.stringify(first));
  input.children[0].kinship = 'step';
  input.children.new = { segment: 'reunion', child: 'xu', kinship: 'other' };
  input.segments.reunion.promises.new = { history: [{ content: '散步', status: 'pending' }] };
  const next = stagePartnerVariables(original, original, first, input);
  const second = partnerVariables(next, original)!;
  expect(JSON.stringify(second)).not.toContain(hidden.reason);
  const revision = JSON.parse(JSON.stringify(second));
  revision.children.new0.bornAt = '2017-01-01T00:00:00+08:00';
  revision.segments.reunion.promises.new0.history[0].content = '骑车';
  delete revision.segments.reunion.promises[0];
  const edited = stagePartnerVariables(next, original, second, revision);
  const result = validateVariableEdit(original, edited).pureLove!;
  expect(result.children[0]).toEqual(hidden);
  expect(result.children[1]).toMatchObject({ childNpcId: visible.childNpcId, kinship: 'step' });
  expect(result.children[2]).toMatchObject({ childNpcId: 'xu', bornAt: revision.children.new0.bornAt });
  expect(result.segments.reunion.promises[0]).toEqual(original.pureLove!.segments.reunion.promises[1]);
  expect(result.segments.reunion.promises[1].history[0].content).toBe('骑车');
});

it('同一次编辑清除再补回想法，仍保留原有只读来源', () => {
  const state = partnerAlbum();
  const path = '/segments/reunion/innerThought';
  const view = partnerVariables(state)!;
  const removed = stagePartnerVariables(state, state, view, revisePath(view, path, 'delete', undefined));
  const cleared = partnerVariables(removed, state)!;
  const text = '重新核对目录';
  const pending = stagePartnerVariables(removed, state, cleared, revisePath(cleared, path + '/text', 'set', text));
  expect(validateVariableEdit(state, pending).pureLove!.segments.reunion.innerThought)
    .toEqual({ ...state.pureLove!.segments.reunion.innerThought, text });
});


it('清除已有空目标列表和单独清空开始时间均能进入修改差异', () => {
  const state = partnerAlbum();
  state.pureLove!.segments.reunion.longTermGoals!.goals = [];
  const view = partnerVariables(state)!;
  const raw = revisePath(view, '/segments/reunion/longTermGoals', 'delete', undefined);
  const input = revisePath(raw, '/segments/reunion/activity/startedAt', 'delete', undefined);
  const pending = stagePartnerVariables(state, state, view, input);
  const old = variableDiffView(state, view), next = variableDiffView(pending, partnerVariables(pending, state));
  expect(old.pureLove!.segments.reunion.longTermGoals).toBeDefined();
  expect(next.pureLove!.segments.reunion.longTermGoals).toBeUndefined();
  const updated = validateVariableEdit(state, pending);
  expect(updated.pureLove!.segments.reunion.activity!.startedAt).toBeNull();
  expect(updated.pureLove!.segments.reunion.longTermGoals).toBeUndefined();
});

it('未通过权限检查的模式变更不能令修改差异回退到原始伴侣档案', () => {
  const state = partnerAlbum();
  const pending = { ...state, relationshipMode: 'harem' as const };
  expect(rootsFor(pending, '伴侣', state)).toEqual(['pureLove']);
  expect(rootsFor(pending, '后宫', state)).toEqual([]);
  const preview = variableDiffView(pending, partnerVariables(pending, state));
  const visible = JSON.stringify(preview.pureLove ?? {});
  expect(visible).not.toContain(state.pureLove!.diaries[0].body);
  expect(visible).not.toContain(state.pureLove!.children[1].reason);
  expect(() => validateVariableEdit(state, pending)).toThrow(/只读/);
});
