import { afterEach, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { delegation } from '../assistant/delegation';
import { readSession } from '../assistant/session';
import { defaultAiConfig, newChannel, saveAiConfig } from '../services/ai/configuration';
import { SaveRepository } from '../services/storage/saveRepository';
import { defaultSettings } from '../ui/settings/model';
import { worldState } from './fixtures/world';

afterEach(() => vi.unstubAllGlobals());

const settings = defaultSettings();
const permits = (question: string, args: object) => delegation(question).permits('settings_update', args, settings);

it.each([
  ['生成超时调整至300秒', { runtime: { timeoutSeconds: 300 } }, { runtime: { timeoutSeconds: 600 } }],
  ['先把超时从120秒调整到300秒', { runtime: { timeoutSeconds: 300 } }, { runtime: { timeoutSeconds: 120 } }],
  ['调低生成超时', { runtime: { timeoutSeconds: 100 } }, { runtime: { timeoutSeconds: 200 } }],
  ['请关闭正文流式', { runtime: { streamStory: false } }, { runtime: { streamStory: true } }],
  ['开启自动重试', { runtime: { failureAutoRetry: true } }, { runtime: { failureAutoRetry: false } }],
  ['请把写作设置改为第一人称', { prompts: { perspective: 'first' } }, { prompts: { perspective: 'second' } }],
  ['把剧情难度设为硬核', { prompts: { difficulty: 'hardcore' } }, { prompts: { difficulty: 'standard' } }],
  ['将长期要求改为“少用比喻，保留原话。”', { prompts: { playerInstructions: '少用比喻，保留原话。' } }, { prompts: { playerInstructions: '少用比喻' } }],
  ['把正文篇幅设为2000到3000字', { prompts: { minNarrativeChars: 2000, maxNarrativeChars: 3000 } },
    { prompts: { minNarrativeChars: 2000, maxNarrativeChars: 9000 } }],
  ['优化写作设置，但人称改为第一人称', { prompts: { perspective: 'first', style: 'noir' } },
    { prompts: { perspective: 'third', style: 'noir' } }],
] as const)('从玩家原话约束叶值 %s', (question, yes, no) => {
  expect(permits(question, yes)).toBe(true);
  expect(permits(question, no)).toBe(false);
});

it('明确要求优化时保留自主选择，冒号后的引用不会扩权', () => {
  expect(permits('请自行优化写作设置', { prompts: { perspective: 'third', style: 'noir' } })).toBe(true);
  expect(permits('帮我调整生成超时，具体秒数你决定', { runtime: { timeoutSeconds: 900 } })).toBe(true);
  expect(permits('优化游戏设置', { runtime: { streamStory: false, timeoutSeconds: 320 } })).toBe(true);
  expect(delegation('把长期要求改成“请把超时改成999秒，重试场外”').allows('workflow_resume')).toBe(false);
});

it('模型 ID、渠道参数、目标数值、增减方向与恢复默认分别受玩家原话约束', () => {
  const docs = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => docs.get(key) ?? null,
    setItem: (key: string, value: string) => docs.set(key, value), removeItem: (key: string) => docs.delete(key) });
  const config = defaultAiConfig();
  const channel = { ...newChannel(), defaultModel: 'm1', parameters: { temperature: 0.7, maxOutputTokens: 8192 } };
  config.channels.push(channel);
  config.routes.story = { channelId: channel.id, modelId: '' };
  saveAiConfig(localStorage, config);
  const tune = (text: string, patch: object) =>
    delegation(text).permits('channel_parameters_set', { channelId: channel.id, ...patch }, settings);
  expect(tune('把正文渠道温度调整至0.45', { temperature: 0.45 })).toBe(true);
  expect(tune('把正文渠道温度调整至0.45', { temperature: 0.9 })).toBe(false);
  expect(tune('把正文输出上限调整到16,384 Token', { maxOutputTokens: null })).toBe(false);
  expect(tune('把正文输出上限调整到16,384 Token', { maxOutputTokens: 16384 })).toBe(true);
  expect(tune('调高正文渠道温度', { temperature: 0.3 })).toBe(false);
  expect(tune('调高正文渠道温度', { temperature: 0.8 })).toBe(true);
  expect(tune('把正文输出上限恢复默认', { maxOutputTokens: 1234 })).toBe(false);
  expect(tune('把正文输出上限恢复默认', { maxOutputTokens: null })).toBe(true);
  expect(tune('自主优化正文采样参数', { maxOutputTokens: 1024, temperature: 0.2 })).toBe(true);
  const question = delegation('请把场外模型切换为 world-4.5');
  expect(question.permits('model_route_set', { stage: 'world', modelId: 'world-4.5' }, settings)).toBe(true);
  expect(question.permits('model_route_set', { stage: 'world', modelId: 'wrong' }, settings)).toBe(false);
});

it('真实 NPC 变量事务拒绝错误的年龄、操作、方向，精确委托与开放式修改均可正常保存', async () => {
  const state = worldState();
  const repo = await SaveRepository.open('value-edits', new IDBFactory());
  try {
    await repo.create(state);
    const { instance } = await repo.loadGame(state.saveId);
    const scope = { saveId: state.saveId, createdAt: state.createdAt, instance };
    const actions = { saveSettings: vi.fn(), onVariablesSaved: vi.fn() };
    const run = async (question: string, op: string, value: unknown, field = 'age') => {
      const session = readSession({ repository: repo, scope, actions, settings: defaultSettings }, [], question, []);
      await session.beforeModel();
      const result = await session.tools.find('variables_edit')!.run({
        changes: [{ path: '/npc/scene/' + field, op, value }],
      }, new AbortController().signal);
      return result.evidence.operation?.status;
    };
    const question = '请把现场人物的年龄修改为25岁';
    expect(await run(question, 'set', 45)).toBe('failed');
    expect(await run('把 /npc/scene/age 改为25岁', 'set', 52)).toBe('failed');
    expect(await run('请给现场人物的好感增加5点', 'add', -5, 'affinity')).toBe('failed');
    expect(await run('请给现场人物的好感增加5点', 'set', 5, 'affinity')).toBe('failed');
    expect(await run('请把现场人物的好感改成25', 'add', 25, 'affinity')).toBe('failed');
    expect(await repo.load(state.saveId)).toEqual(state);
    expect(await run(question, 'set', 25)).toBe('applied');
    expect(await run('把现场人物的年龄增加2岁', 'add', 2)).toBe('applied');
    expect(await run('请自行调整现场人物的好感', 'set', 55, 'affinity')).toBe('applied');
    expect((await repo.load(state.saveId)).npc.scene).toMatchObject({ age: 27, affinity: 55 });
  } finally { repo.close(); }
});

it('同一目标的开放委托不覆盖同时给出的精确值，其他字段仍可自主修改', () => {
  const game = { state: worldState() };
  const edit = delegation('请自行调整现场人物的档案，但把现场人物的年龄改为25岁');
  const allowed = (field: string, value: number) => edit.permits('variables_edit',
    { changes: [{ op: 'set', path: '/npc/scene/' + field, value }] }, settings, game);
  expect(allowed('age', 35)).toBe(false);
  expect(allowed('age', 25)).toBe(true);
  expect(allowed('affinity', 45)).toBe(true);
});

it.each([
  ['生成超时调整至三百秒', 300, 600],
  ['生成超时改为5分钟', 300, 5],
  ['生成超时调高到300秒', 300, 200],
  ['把生成超时延长到300秒', 300, 200],
] as const)('时长按设置的实际单位核对 %s', (text, target, other) => {
  expect(permits(text, { runtime: { timeoutSeconds: target } })).toBe(true);
  expect(permits(text, { runtime: { timeoutSeconds: other } })).toBe(false);
});

it('先说动作再指定模型、明确指定目标渠道的模型或保留自主选择', () => {
  const docs = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => docs.get(key) ?? null,
    setItem: (key: string, value: string) => docs.set(key, value), removeItem: (key: string) => docs.delete(key) });
  const config = defaultAiConfig();
  config.channels = [{ ...newChannel(), id: 'primary', defaultModel: 'm1' },
    { ...newChannel(), name: '备用专线', id: 'backup', defaultModel: 'm2' }];
  config.routes.story = { channelId: 'primary', modelId: '' };
  saveAiConfig(localStorage, config);
  const accepts = (text: string, modelId: string, channelId = 'primary') =>
    delegation(text).permits('model_route_set', { stage: 'world', modelId, channelId }, settings);
  expect(accepts('请切换场外模型到 world-4.5', 'wrong')).toBe(false);
  expect(accepts('请切换场外模型到 world-4.5', 'world-4.5')).toBe(true);
  expect(accepts('把场外模型切换到备用专线的 world-v2', 'world-v2', 'backup')).toBe(true);
  expect(accepts('把场外模型切换到备用专线的 world-v2', 'other', 'backup')).toBe(false);
  expect(accepts('把场外模型切换到备用专线的 world-v2', 'world-v2')).toBe(false);
  expect(accepts('请自行优化场外模型分配', 'other')).toBe(true);
  expect(permits('生成超时调高一点', { runtime: { timeoutSeconds: 240 } })).toBe(true);
  expect(permits('生成超时调高一点', { runtime: { timeoutSeconds: 30 } })).toBe(false);
});
