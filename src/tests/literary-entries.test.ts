import { exportWithOverrides, loadPreset, type PackageOverride } from '../presets/package';
import { readPresetSettings, savePresetSettings } from '../presets/settings';
import { runtimePreset } from '../presets/tavern/runtimePreset';
import { composePrompt } from '../prompts/composer';
import { talentMemoryInput, talentPromptInput } from './fixtures/talentPrompt';
import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { builtInPresets, resolveStoryPreset } from '../presets/library';
import { assemblePreset } from '../presets/messages';

const materials = {
  user: '林舟', char: '店主', markers: { charDescription: '城南', scenario: '下雨', worldInfoBefore: '街道' },
  history: [{ role: 'assistant' as const, content: '旧事' }, { role: 'user' as const, content: '等车' }],
};
const assemble = (pack: Awaited<ReturnType<typeof resolveStoryPreset>>) => assemblePreset(pack, materials, () => 0.42).messages;

it('七套发行预设的消息角色、内容与次序保持不变', async () => {
  const hashes: Record<string, string> = {};
  for (const definition of builtInPresets) {
    const preset = await resolveStoryPreset({ definition });
    hashes[definition.id] = createHash('sha256').update(JSON.stringify(assemble(preset))).digest('hex');
  }
  expect(hashes).toMatchInlineSnapshot(`
    {
      "creation-corridor-086": "947531327978c50799f219bbf409bf647ad10717e8193c7cfb2362e4c9009209",
      "huluhulu-120": "a3026edb51390f514beca188fb46730bd7d7e4e3b4a532fcf6fbc2db42f22e59",
      "meowssiah": "9acfa965a7c1e78836d4cba919607a5ca9e6988559a77e63ada9ff7debd498a2",
      "meowssiah-219": "3b225364c6a8ec858c9634bb10ce9f94348d95122e04e25de0392e215f636d23",
      "peinture-1118": "603a97ef1aeb57d38b59480c223eb26820a7634ea8a408a653a927f780dae2eb",
      "peinture-1124": "294fcc8849413ea224154ce64f118f77b642aae1d0ae1c3d4553d474ac6b43ae",
      "peinture-1203": "8c2d268118914ce3f485b7f4da033fc17cb47a2e1f1d890bbea887c68156343c",
    }
  `);
});

it.each(builtInPresets)('$id 自定义消息与原词条共用宏、顺序、角色和脚本视图', async definition => {
  const base = await resolveStoryPreset({ definition });
  const history = assemblePreset(base, materials, () => 0.42).history;
  const original = base.entries.find(row => row.enabled && !row.marker && row.content)!;
  const id = original.identifier;
  const overrides: PackageOverride = {
    version: definition.version, scripts: {},
    entryOrder: ['intro', id, 'chatHistory', 'outro', 'off'],
    entries: {
      intro: { name: '起', customRole: 'user', enabled: true, content: '{{setvar::who::{{user}}}}来信' },
      [id]: { name: '承', content: '给{{getvar::who}}' },
      chatHistory: { prefix: '回顾{{char}}' },
      outro: { name: '合', customRole: 'assistant', enabled: true, content: '{{lastUserMessage}}' },
      off: { name: '', customRole: 'system', enabled: false, content: '禁用' },
    },
  };
  const edited = await resolveStoryPreset({ definition, overrides });
  expect(assemble(edited)).toEqual([
    { role: 'user', content: '来信' }, { role: original.role, content: '给林舟' },
    { role: base.entries.find(row => row.identifier === 'chatHistory')!.role, content: '回顾店主' },
    ...history, { role: 'assistant', content: '等车' },
  ]);
  const exported = loadPreset(exportWithOverrides(base.raw, definition, overrides), definition);
  expect(exported.entries).toEqual(edited.entries);
  const bridge = runtimePreset(base, () => {}, () => {});
  bridge.syncSaved(overrides);
  expect(bridge.getPreset().prompts.map(p => p.id)).toEqual(overrides.entryOrder);
  expect(bridge.getPreset().prompts[1].name).toBe('承');
  bridge.syncSaved();
  expect(bridge.getPreset().prompts.map(p => p.id)).toEqual(base.entries.map(p => p.identifier));
  const empty = await resolveStoryPreset({ definition, overrides: { ...overrides, entryOrder: [], entries: {} } });
  expect(assemble(empty)).toEqual([history.at(-1)]);
});

it('已有覆盖与新增词条分版本保存，变量、世界和记忆请求保持一致', async () => {
  let raw = '';
  const storage = { getItem: () => raw, setItem: (_: string, value: string) => { raw = value; } };
  const [first, second] = builtInPresets;
  const old = { version: first.version, entries: { 'wave-pace-fast': { enabled: true, content: '原稿' } }, scripts: {} };
  const overrides: PackageOverride = { version: second.version, scripts: {}, entryOrder: ['new'],
    entries: { new: { name: '新增', enabled: true, customRole: 'system', content: '新稿' } } };
  savePresetSettings({ selected: second.id, enabled: true, packages: { [first.id]: old, [second.id]: overrides } }, storage);
  const { packages } = readPresetSettings(storage);
  expect(packages[first.id]).toEqual(old);
  expect(packages[second.id]).toEqual(overrides);
  const selected = { definition: second, overrides: packages[second.id] };
  for (const input of [talentPromptInput('variables', 'regular'), talentPromptInput('world', 'regular'), talentMemoryInput()]) {
    expect((await composePrompt(input, selected)).messages).toEqual((await composePrompt(input, null)).messages);
  }
});

it('显式排序后，呼噜呼噜的深度词条也跟随界面位置', async () => {
  const definition = builtInPresets.find(item => item.id === 'huluhulu-120')!;
  const preset = await resolveStoryPreset({ definition });
  const depth = preset.entries.find(row => row.injection_position === 1 && row.enabled)!;
  const overrides: PackageOverride = {
    version: definition.version, scripts: {}, entryOrder: ['chatHistory', depth.identifier, 'custom'],
    entries: {
      [depth.identifier]: { content: '深度词条' },
      custom: { name: '结尾', customRole: 'user', content: '末尾插入', enabled: true },
    },
  };
  const ordered = await resolveStoryPreset({ definition, overrides });
  expect(assemble(ordered)).toEqual([...materials.history,
    { role: depth.role, content: '深度词条' }, { role: 'user', content: '末尾插入' }]);
  const bridge = runtimePreset(ordered, () => {}, () => {});
  bridge.native.prompts.find(item => item.identifier === 'custom')!.content = '脚本更新';
  bridge.applyChanges(overrides);
  expect(overrides.entries.custom).toEqual({ name: '结尾', customRole: 'user', content: '脚本更新', enabled: true });
});
