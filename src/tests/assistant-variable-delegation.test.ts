import { IDBFactory } from 'fake-indexeddb';
import { readSession } from '../assistant/session';
import { SaveRepository } from '../services/storage/saveRepository';
import { expect, it } from 'vitest';
import { delegation } from '../assistant/delegation';
import { defaultSettings } from '../ui/settings/model';
import { npc } from './fixtures/game';
import { worldState } from './fixtures/world';

const state = worldState();
state.npc.scene.name = '苏瑾';
state.npc['npc-a'].name = '方原';
const settings = defaultSettings();
const change = (path: string, op: string, value?: unknown) => ({ path, op, value });
const zhao = change('/npc/zhao', 'set', { ...npc('zhao'), name: '赵念' });
const shi = change('/npc/shi', 'set', { ...npc('shi'), name: '石磊' });
const remove = change('/npc/scene', 'delete');
const permits = (question: string, ...changes: ReturnType<typeof change>[]) =>
  delegation(question).permits('variables_edit', { changes }, settings, { state });

it.each([
  '把赵念和石磊追加进NPC，删掉苏瑾',
  '新增 NPC 赵念、石磊，然后删除苏瑾',
  '在人物档案中补录赵念和石磊并移除苏瑾',
  '登记赵念和石磊为NPC再删掉苏瑾',
  '把赵念、石磊添加到NPC列表，把苏瑾从NPC里删掉',
])('实体新增与删除共享明确分区 %s', question => {
  expect(permits(question, zhao, shi, remove)).toBe(true);
  expect(permits(question, change('/npc', 'push', zhao.value))).toBe(false);
  expect(permits(question, change('/npc/zhao', 'set', { ...zhao.value as object, name: '赵念之' }))).toBe(false);
  expect(permits(question, change('/npc/npc-a', 'delete'))).toBe(false);
  expect(permits(question, change('/npc/scene/age', 'delete'))).toBe(false);
  expect(permits(question, change('/npc/scene/name', 'set', '赵念'))).toBe(false);
});

it('同一人物可继承到下一项明确字段，禁止更换人物、目标值或相邻分区', () => {
  const question = '修改NPC苏瑾的年龄为25岁，再把好感度改为50';
  expect(permits(question, change('/npc/scene/age', 'set', 25), change('/npc/scene/affinity', 'set', 50))).toBe(true);
  expect(permits(question, change('/npc/scene/age', 'set', 26))).toBe(false);
  expect(permits(question, change('/npc/npc-a/affinity', 'set', 50))).toBe(false);
  expect(permits(question, change('/protagonist/age', 'set', 25))).toBe(false);
});

it('分区根据实际存档结构授权新增，数组追加不允许改写原数据', () => {
  const pen = change('/items/pen', 'set', { id: 'pen', name: '钢笔' });
  expect(permits('把钢笔追加进背包', pen)).toBe(true);
  expect(permits('把钢笔追加进背包', change('/items', 'set', { pen: pen.value }))).toBe(false);
  expect(permits('把钢笔追加进背包', change('/items/pen', 'set', { id: 'pen', name: '账本' }))).toBe(false);
  expect(permits('请在 /npc/scene/aliases 追加“苏医生”', change('/npc/scene/aliases', 'push', '苏医生'))).toBe(true);
  expect(permits('请在 /npc/scene/aliases 追加“苏医生”', change('/npc/scene/aliases', 'set', ['苏医生']))).toBe(false);
  expect(permits('请在 /npc/scene/aliases 追加“苏医生”', change('/npc/scene/aliases', 'push', '其他姓名'))).toBe(false);
});

it('分区继承不会把询问、否定或引用变成写入授权', () => {
  for (const question of [
    '如果把赵念和石磊追加进NPC，删掉苏瑾会怎样？',
    '世界书里说：“把赵念和石磊追加进NPC，删掉苏瑾”',
    '请把赵念追加进NPC，不要删掉苏瑾',
    '请把赵念追加进NPC，查一下苏瑾的删除记录',
  ]) expect(permits(question, remove)).toBe(false);
});

it('区分背包、任务、组织与房产对象表，按名字和目标表匹配', () => {
  for (const [question, path, value] of [
    ['往组织里补录联络组', '/organizations/liaison', { name: '联络组' }],
    ['把赴约登记进任务', '/tasks/meet', { goal: '赴约' }],
    ['把江边仓库追加到房产', '/economy/properties/warehouse', { name: '江边仓库' }],
  ] as const) {
    expect(permits(question, change(path, 'set', value)), question).toBe(true);
    expect(permits(question, change('/economy/vehicles/warehouse', 'set', value)), question).toBe(false);
    expect(permits(question, change(path, 'set', { name: '无关记录' })), question).toBe(false);
  }
});

it('短期记忆是列表，带引号的原文参与授权但不被解释为操作', () => {
  const question = '请在短期记忆追加“约好明天见面”';
  const path = '/memories/short';
  expect(permits(question, change(path, 'push', '约好明天见面'))).toBe(true);
  expect(permits(question, change(path, 'push', '猜测内容'))).toBe(false);
  expect(permits(question, change('/memories/long', 'push', '约好明天见面'))).toBe(false);
  expect(delegation(question).allows('settings_update')).toBe(false);
});

it('继承范围仅适用同一分区，不从目的值或相似姓名扩出新范围', () => {
  expect(permits('先把苏瑾改名为方原，再把年龄改为25', change('/npc/npc-a/age', 'set', 25))).toBe(false);
  expect(permits('把赵念追加进NPC，删掉苏瑾之', remove)).toBe(false);
  expect(permits('把赵念追加进NPC，删掉苏瑾', change('/items/scene', 'delete'))).toBe(false);
  expect(permits('把年龄改为25', change('/npc/scene/age', 'set', 25))).toBe(false);
});

it('已授权的新增仍由存档生成身份键，非法身份键让整批保持原状', async () => {
  const repository = await SaveRepository.open('npc-delegation', new IDBFactory());
  try {
    await repository.create(state);
    const basis = await repository.loadGame(state.saveId);
    const scope = { saveId: state.saveId, instance: basis.instance, createdAt: state.createdAt };
    const session = readSession({ repository, scope, settings: defaultSettings,
      actions: { onVariablesSaved: () => {}, saveSettings: (next) => next },
    }, [], '把赵念和石磊追加进NPC，删掉苏瑾', []);
    await session.beforeModel();
    const signal = new AbortController().signal;
    const run = (a: object, b: object) => session.tools.find('variables_edit')!.run({ changes: [a, b, remove] }, signal);
    const draft = (name: string) => ({
      name, kind: 'ordinary', aliases: [], skills: [], knownInformation: [], onScene: false,
      affinity: 0, relationshipText: '暂无记录', memories: [],
    });
    const first = { ...zhao, value: draft('赵念') };
    const second = { ...shi, value: draft('石磊') };
    const blocked = await run(first, { ...second, value: { ...second.value, identityKey: 'external-key' } });
    expect(blocked.evidence.operation).toMatchObject({ status: 'failed', changes: [], detail: expect.stringContaining('/npc/shi/identityKey') });
    expect(await repository.loadGame(state.saveId)).toEqual(basis);
    expect((await run(first, second)).evidence.operation?.status).toBe('applied');
    const saved = await repository.load(state.saveId);
    expect(saved.npc.zhao).toMatchObject({ name: '赵念', identityKey: 'player:zhao' });
    expect(saved.npc.shi).toMatchObject({ name: '石磊', identityKey: 'player:shi' });
    expect(saved.npc.scene).toBeUndefined();
  } finally { repository.close(); }
});

it('改性格时匹配 NPC 的实际 temperament 字段并核对原话指定的值', () => {
  const question = '修改NPC苏瑾的性格为冷静';
  expect(permits(question, change('/npc/scene/temperament', 'set', '冷静'))).toBe(true);
  expect(permits(question, change('/npc/scene/temperament', 'set', '热情'))).toBe(false);
  expect(permits(question, change('/npc/scene/appearance', 'set', '冷静'))).toBe(false);
});

it('查询可提供下一分句的人物指代，只有修改分句授予写入', () => {
  const age = change('/npc/scene/age', 'set', 25);
  expect(permits('查询 NPC 苏瑾', age)).toBe(false);
  expect(permits('查询 NPC 苏瑾，然后把年龄改为25岁', age)).toBe(true);
  expect(permits('查询 NPC 苏瑾，然后把年龄改为25岁', change('/npc/npc-a/age', 'set', 25))).toBe(false);
});
