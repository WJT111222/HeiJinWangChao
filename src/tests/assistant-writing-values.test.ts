import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readSession } from '../assistant/session';
import { builtInPresets } from '../presets/library';
import { readPresetSettings, savePresetSettings } from '../presets/settings';
import { promptOverrides } from '../prompts/overrides';
import { defaultSettings } from '../ui/settings/model';

const id = 'peinture-1118';
const entry = 'wave-usage';
const prompt = 'writing.no_control';
const docs = new Map<string, string>();
const store = vi.fn((key: string, value: string) => { docs.set(key, value); });
const saved = () => readPresetSettings().packages[id];

beforeEach(() => {
  docs.clear();
  store.mockClear();
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('localStorage', { getItem: (key: string) => docs.get(key) ?? null, setItem: store });
  vi.stubGlobal('fetch', vi.fn(() => { throw Error('禁止发送模型请求'); }));
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

function task(question: string) {
  const session = readSession({
    scope: null, settings: defaultSettings, actions: { onVariablesSaved: vi.fn(), saveSettings: vi.fn() },
  }, [], question, []);
  async function run(name: string, args: object) {
    await session.beforeModel();
    return (await session.tools.find(name)!.run(args, new AbortController().signal)).evidence.operation;
  }
  return {
    tools: session.tools,
    preset: (patch: object) => run('preset_edit', { id, ...patch }),
    template: (patch: object) => run('prompt_edit', { id: prompt, ...patch }),
  };
}

it('精确替换提示词时保留引号内的原文和标点，文本中的命令不单独授权', async () => {
  const text = '关闭文学预设，改用现场描写。';
  const { tools, template } = task('请把提示词 writing.no_control 改为“' + text + '”。');
  expect(tools.find('preset_edit')).toBeUndefined();
  expect(await template({ text: '只写现场' })).toMatchObject({ status: 'failed', changes: [] });
  expect(await template({ reset: true })).toMatchObject({ status: 'failed', changes: [] });
  expect(store).not.toHaveBeenCalled();
  expect(await template({ text })).toMatchObject({ status: 'applied' });
  expect(promptOverrides()).toEqual({ [prompt]: text });
});

it('同一委托的两项不同文本不能串用，即使都属于玩家提供的值', async () => {
  const { template, preset } = task('把提示词 writing.no_control 改为保留选择权，同时把预设 peinture-1118 的词条 wave-usage 改名为使用说明。');
  expect(await template({ text: '使用说明' })).toMatchObject({ status: 'failed' });
  expect(await preset({ entry, name: '保留选择权' })).toMatchObject({ status: 'failed' });
  expect(store).not.toHaveBeenCalled();
  expect(await template({ text: '保留选择权' })).toMatchObject({ status: 'applied' });
  expect(await preset({ entry, name: '使用说明' })).toMatchObject({ status: 'applied' });
  expect(promptOverrides()[prompt]).toBe('保留选择权');
  expect(saved().entries[entry].name).toBe('使用说明');
});

it.each([
  ['改名为使用说明', { name: '新名称' }, { name: '使用说明' }],
  ['的内容替换为“保留行动，等待回应。”', { content: '等待回应。' }, { content: '保留行动，等待回应。' }],
  ['移动到第3位', { position: 4 }, { position: 3 }],
  ['设为开启', { enabled: false }, { enabled: true }],
] as const)('文学预设词条%s，拒绝同字段的错误目标且允许纠正', async (request, wrong, right) => {
  const { preset } = task('请把文学预设 peinture-1118 的词条 wave-usage ' + request + '。');
  expect(await preset({ entry, ...wrong })).toMatchObject({ status: 'failed', changes: [] });
  expect(store).not.toHaveBeenCalled();
  expect(await preset({ entry, ...right })).toMatchObject({ status: 'applied' });
  expect(store).toHaveBeenCalledOnce();
  if ('position' in right) expect(saved().entryOrder?.[right.position - 1]).toBe(entry);
  else expect(saved().entries[entry]).toMatchObject(right);
});

it('预设温度明确到小数时不能换成另一个合法值', async () => {
  const { preset } = task('请把文学预设 peinture-1118 的温度调到 0.65。');
  expect(await preset({ sampling: { temperature: 0.95 } })).toMatchObject({ status: 'failed', changes: [] });
  expect(store).not.toHaveBeenCalled();
  expect(await preset({ sampling: { temperature: 0.65 } })).toMatchObject({ status: 'applied' });
  expect(saved().sampling).toEqual({ temperature: 0.65 });
});

it('调低温度以玩家覆盖后的实际值为准，具体降幅仍由助手决定', async () => {
  const version = builtInPresets.find(p => p.id === id)!.version;
  savePresetSettings({ enabled: false, selected: null, packages: {
    [id]: { version, entries: {}, scripts: {}, sampling: { temperature: 0.4 } },
  } });
  store.mockClear();
  const { preset } = task('请调低文学预设 peinture-1118 的温度。');
  expect(await preset({ sampling: { temperature: 0.6 } })).toMatchObject({ status: 'failed' });
  expect(store).not.toHaveBeenCalled();
  expect(saved().sampling?.temperature).toBe(0.4);
  expect(await preset({ sampling: { temperature: 0.25 } })).toMatchObject({ status: 'applied' });
  expect(saved().sampling?.temperature).toBe(0.25);
});

it('未覆盖采样参数时以预设包内的温度为准，位置移动以实际顺序为准', async () => {
  const { preset } = task('请调高文学预设 peinture-1118 的温度。请将预设 peinture-1118 的词条 wave-usage 下移2位。');
  expect(await preset({ sampling: { temperature: 0.7 } })).toMatchObject({ status: 'failed' });
  expect(await preset({ entry, position: 2 })).toMatchObject({ status: 'failed' });
  expect(store).not.toHaveBeenCalled();
  expect(await preset({ sampling: { temperature: 1.2 } })).toMatchObject({ status: 'applied' });
  expect(await preset({ entry, position: 3 })).toMatchObject({ status: 'applied' });
  expect(saved().entryOrder?.[2]).toBe(entry);
  expect(saved().sampling?.temperature).toBe(1.2);
});

it('开放式优化不覆盖同一问题中另行指定的精确值', async () => {
  const { template, preset } = task('请优化提示词。请把提示词 writing.no_control 改为“保留选择权”。'
    + '请自行调整预设 peinture-1118 的采样参数。请把预设 peinture-1118 的温度调到0.65。');
  expect(await template({ text: '替玩家作答' })).toMatchObject({ status: 'failed' });
  expect(await preset({ sampling: { temperature: 0.75, top_p: 0.9 } })).toMatchObject({ status: 'failed' });
  expect(store).not.toHaveBeenCalled();
  expect(await template({ text: '保留选择权' })).toMatchObject({ status: 'applied' });
  expect(await preset({ sampling: { temperature: 0.65, top_p: 0.9 } })).toMatchObject({ status: 'applied' });
});

it('开放式优化保留自行拟定文案、词条内容和组合采样参数的能力', async () => {
  const { template } = task('请帮我优化提示词 writing.no_control，具体文案由你自行制定。');
  expect(await template({ text: '尊重玩家选择。' })).toMatchObject({ status: 'applied' });
  const { preset } = task('请润色文学预设 peinture-1118 的词条 wave-usage 内容。请自行调整预设 peinture-1118 的采样参数。');
  expect(await preset({ entry, content: '先观察局势，再描述变化。' })).toMatchObject({ status: 'applied' });
  expect(await preset({ sampling: { temperature: 0.7, top_p: 0.85 } })).toMatchObject({ status: 'applied' });
  expect(promptOverrides()[prompt]).toBe('尊重玩家选择。');
  expect(saved()).toMatchObject({
    entries: { [entry]: { content: '先观察局势，再描述变化。' } }, sampling: { temperature: 0.7, top_p: 0.85 },
  });
});
