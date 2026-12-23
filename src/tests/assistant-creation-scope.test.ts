import { IDBFactory } from 'fake-indexeddb';
import { expect, it } from 'vitest';
import { delegation } from '../assistant/delegation';
import { readSession } from '../assistant/session';
import { SaveRepository } from '../services/storage/saveRepository';
import { defaultSettings } from '../ui/settings/model';
import { gameTime } from './fixtures/game';
import { worldState } from './fixtures/world';

const state = worldState();
state.npc.scene.name = '苏瑾';
state.npc['npc-a'].name = '方原';
const set = (path: string, value: unknown) => ({ path, op: 'set', value });
const push = (path: string, value: unknown) => ({ path, op: 'push', value });
const npc = (id: string, name: string) => set('/npc/' + id, {
  name, kind: 'ordinary', aliases: [], skills: [], memories: [], knownInformation: [],
  affinity: 0, relationshipText: '暂无记录', onScene: false,
});
const weather = set('/weatherText', '小雨');
const clock = set('/worldClock', '2026-10-18T09:00:00+08:00');
const zhao = npc('zhao', '赵念');
const shi = npc('shi', '石磊');
const alias = push('/npc/scene/aliases', '小苏');
const memory = (text: string) => push('/memories/short', {
  id: 'player-note', text, sourceTurnIds: [], affectedEntityRefs: [],
  visibility: 'player_known', createdAtGameTime: gameTime,
});
const settings = defaultSettings();
const permits = (question: string, ...changes: ReturnType<typeof set>[]) =>
  delegation(question).permits('variables_edit', { changes }, settings, { state });
const original = '把赵念和石磊追加进NPC，删掉苏瑾';
const one = '新增一位NPC，名叫赵念';
const appendix = '请在短期记忆追加明天去渡口会面';

it.each([
  ['修改世界书', clock],
  ['修改世界书条目', weather],
  ['修改世界书模板里的时区条目', clock],
] as const)('世界书请求没有存档写授权 %s', (question, row) => {
  expect(permits(question, row)).toBe(false);
  expect(delegation(question).allows('variables_edit')).toBe(false);
});

it('明确另行委托的世界字段仍可写入', () => {
  expect(permits('修改世界书条目，然后把天气改为小雨', weather)).toBe(true);
  expect(permits('修改世界书条目，然后把天气改为小雨', weather, clock)).toBe(false);
  expect(permits('修改世界观', weather)).toBe(false);
  expect(permits('把世界时间改为2026-10-18T09:00:00+08:00', clock)).toBe(true);
});

it('多个授权姓名必须使用不同的新 ID', () => {
  expect(permits(original, zhao, npc('zhao', '石磊'))).toBe(false);
  expect(permits(original, zhao, shi)).toBe(true);
});

it('姓名份额和未命名的数量均按整批扣除', () => {
  expect(permits('新增一位 NPC', zhao, npc('zhao-copy', '赵念'))).toBe(false);
  expect(permits('新增一位 NPC', zhao, shi)).toBe(false);
  expect(permits('新增两位 NPC', zhao, shi)).toBe(true);
  expect(permits('新增 NPC 两位', zhao, shi)).toBe(true);
  expect(permits(original, zhao, npc('zhao-copy', '赵念'))).toBe(false);
  expect(permits(original, zhao, npc('zhao-copy', ' 赵念 '))).toBe(false);
});

it.each([one, '新增加一位 NPC：赵念', '新增一位NPC，名字叫赵念'])('后置补充的姓名也是明确目标 %s', question => {
  expect(permits(question, zhao)).toBe(true);
  expect(permits(question, shi)).toBe(false);
});

it('别名精确绑定到姓名和内容', () => {
  expect(permits('给苏瑾添加别名小苏', alias)).toBe(true);
  expect(permits('给苏瑾添加别名小苏', push('/npc/scene/aliases', '其他称呼'))).toBe(false);
  expect(permits('给苏瑾添加别名小苏', push('/npc/npc-a/aliases', '小苏'))).toBe(false);
  expect(permits('给苏瑾添加别名小苏，可以吗？', alias)).toBe(false);
});

it.each([appendix, '把明天去渡口会面补录进短期记忆', '把明天去渡口会面加进短期记忆', '在 /memories/short 追加明天去渡口会面'])('未加引号的记忆原文也须一致 %s', question => {
  expect(permits(question, memory('明天去渡口会面'))).toBe(true);
  expect(permits(question, memory('明天去车站会面'))).toBe(false);
});

it('以上下文识别列表内容，即使明确原文以设置类词语开头', () => {
  const note = '设置明早七点的闹钟';
  const question = '请在短期记忆追加' + note;
  expect(permits(question, memory(note))).toBe(true);
  expect(permits(question, memory('任意笔记'))).toBe(false);
  expect(permits('在短期记忆补录内容：记忆', memory('记忆'))).toBe(true);
  expect(permits('在短期记忆补录内容：记忆', memory('任意笔记'))).toBe(false);
});

async function transaction(question: string) {
  const repository = await SaveRepository.open('assistant-creation-scope', new IDBFactory());
  await repository.create(state);
  const initial = await repository.loadGame(state.saveId);
  const scope = { saveId: state.saveId, instance: initial.instance, createdAt: state.createdAt };
  const session = readSession({ repository, scope, settings: defaultSettings,
    actions: { onVariablesSaved: () => {}, saveSettings: (next) => next },
  }, [], question, []);
  await session.beforeModel();
  const signal = new AbortController().signal;
  const tool = session.tools.find('variables_edit');
  return { repository, initial, tool, run: async (...changes: ReturnType<typeof set>[]) =>
    (await tool!.run({ changes }, signal)).evidence.operation };
}

it.each([['修改世界书', clock], ['修改世界书条目', weather]] as const)('真实存档 %s 不开放写工具', async (question, row) => {
  const { repository, initial, tool } = await transaction(question);
  try {
    expect(tool, row.path).toBeUndefined();
    expect(await repository.loadGame(state.saveId)).toEqual(initial);
  } finally { repository.close(); }
});

it('真实存档整批阻止新 ID 冲突，修正后执行原始玩家委托', async () => {
  const { repository, initial, run } = await transaction(original);
  const remove = { path: '/npc/scene', op: 'delete', value: undefined };
  try {
    expect(await run(zhao, npc('zhao', '石磊'), remove)).toMatchObject({ status: 'failed', changes: [] });
    expect(await repository.loadGame(state.saveId)).toEqual(initial);
    expect(await run(zhao, shi, remove)).toMatchObject({ status: 'applied' });
    const saved = await repository.load(state.saveId);
    expect(saved.npc.zhao.name).toBe('赵念');
    expect(saved.npc.shi.name).toBe('石磊');
    expect(saved.npc.scene).toBeUndefined();
  } finally { repository.close(); }
});

it('同一委托拆成多次调用也不能重复使用姓名或数量', async () => {
  const { repository, initial, run } = await transaction(one);
  try {
    expect(await run(shi)).toMatchObject({ status: 'failed', changes: [] });
    expect(await run(zhao, npc('zhao-copy', '赵念'))).toMatchObject({ status: 'failed', changes: [] });
    expect(await repository.loadGame(state.saveId)).toEqual(initial);
    expect(await run(zhao)).toMatchObject({ status: 'applied' });
    expect(await run(zhao)).toMatchObject({ status: 'applied', replayed: true });
    const saved = await repository.loadGame(state.saveId);
    expect(await run(npc('zhao-copy', '赵念'))).toMatchObject({ status: 'failed', changes: [] });
    expect(await repository.loadGame(state.saveId)).toEqual(saved);
  } finally { repository.close(); }
});

it.each([
  ['给苏瑾添加别名小苏', alias, push('/npc/scene/aliases', '其他称呼')],
  [appendix, memory('明天去渡口会面'), memory('明天去车站会面')],
] as const)('真实存档保留明确追加值 %s', async (question, correct, wrong) => {
  const { repository, initial, run } = await transaction(question);
  try {
    expect(await run(wrong)).toMatchObject({ status: 'failed', changes: [] });
    expect(await repository.loadGame(state.saveId)).toEqual(initial);
    expect(await run(correct)).toMatchObject({ status: 'applied' });
    const saved = await repository.load(state.saveId);
    expect(correct.path.startsWith('/npc') ? saved.npc.scene.aliases : saved.memories.short)
      .toContainEqual(correct.value);
  } finally { repository.close(); }
});

it('多个明示的列表值逐条匹配，记忆中的操作词保留为正文', () => {
  const question = '给苏瑾添加别名小苏，给方原添加别名小方';
  const result = delegation(question).variableBatch({ changes: [alias, push('/npc/npc-a/aliases', '小方')] }, { state });
  expect(result.denial).toBeUndefined();
  expect(permits(question, alias, push('/npc/npc-a/aliases', '改名'))).toBe(false);
  const note = '明晚碰面，重试场外只是他的话';
  const record = '往短期记忆补录原文：' + note;
  expect(permits(record, memory(note))).toBe(true);
  expect(permits(record, memory('明晚碰面'))).toBe(false);
  expect(delegation(record).allows('workflow_resume')).toBe(false);
  expect(permits('给NPC苏瑾添加别名小苏', npc('other', '小苏'))).toBe(false);
});

it('明确额度在分批调用中累积，拒绝后保留已有操作结果', async () => {
  const { repository, run } = await transaction('新增一位NPC');
  try {
    expect(await run(zhao)).toMatchObject({ status: 'applied' });
    const settled = await repository.loadGame(state.saveId);
    expect(await run(shi)).toMatchObject({ status: 'failed', changes: [], detail: expect.stringContaining('数量') });
    expect(await repository.loadGame(state.saveId)).toEqual(settled);
  } finally { repository.close(); }
});
