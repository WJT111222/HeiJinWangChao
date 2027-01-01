import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { builtInPresets, resolveStoryPreset } from '../presets/library';
import { registrations } from '../presets/registrations';
import { assemblePreset, type StoryMaterials } from '../presets/messages';
import { applyPresetOverrides, exportWithOverrides, loadPreset, type PresetData } from '../presets/package';
import { presetMacros } from '../presets/macros';
import definition from '../presets/xiajinLiangyuan/manifest.json';
import { xiajinId, xiajinExcludedIds } from '../presets/xiajinLiangyuan/config';
import { composePrompt } from '../prompts/composer';
import { talentMemoryInput, talentPromptInput } from './fixtures/talentPrompt';

const sha = (value: Buffer | string) => createHash('sha256').update(value).digest('hex');
const selected = { definition };
const materials: StoryMaterials = {
  user: '青舟{{getvar::name}}', char: '白帆',
  markers: { charDescription: '角色资料', personaDescription: '玩家资料', scenario: '临港码头',
    worldInfoBefore: '开场世界资料', worldInfoAfter: '收尾世界资料', dialogueExamples: '对话示例' },
  history: [{ role: 'assistant', content: '上次的事' }, { role: 'user', content: '去看海{{setvar::name::外部}}' }],
};

it('夏瑾/梁元 · 独立按需载入，原附件扣除两项后逐字段等于内置包', async () => {
  expect(builtInPresets.filter(p => p.id === xiajinId)).toEqual([definition]);
  expect(definition.sourceSha256).toBe('7b82091ddc31c94656c1cac467acf53d5a36e7e4f2cd227fb0cf731f23d22eb2');
  const raw = await registrations.find(r => r.definition.id === xiajinId)!.read();
  expect(sha(raw)).toBe(definition.resourceSha256);
  const pack = await resolveStoryPreset(selected);
  expect(pack.raw === raw).toBe(true);
  expect(pack.scripts).toEqual([]);
  expect(pack.data.function_calling).toBe(false);
  const data = JSON.parse(raw) as PresetData;
  expect(data.function_calling).toBe(true);
  expect(data.prompts.length).toBe(68);
  expect(data.prompt_order.map(row => row.character_id)).toEqual([100001]);
  const order = data.prompt_order[0].order;
  expect(order).toHaveLength(66);
  expect(new Set(order.map(row => row.identifier)).size).toBe(66);
  expect(pack.entries.map(({ identifier, enabled }) => ({ identifier, enabled }))).toEqual(order);
  expect(pack.entries.filter(entry => entry.enabled).length).toBe(31);
  expect(data.prompts.filter(p => !order.some(row => row.identifier === p.identifier))
    .map(p => p.identifier).sort()).toEqual(['SPresetSettings', 'f0cbc62f-a900-4b94-ac08-91557a7df4a4']);
  expect(data.extensions?.tavern_helper).toBeUndefined();
  expect(data.extensions?.tauritavern).toBeDefined();
  expect(JSON.parse(data.prompts.find(p => p.identifier === 'SPresetSettings')!.content)).toEqual(data.extensions?.SPreset);
  for (const id of xiajinExcludedIds) expect(raw.includes(id)).toBe(false);

  // The private source never goes into this repository. Only compare it when supplied locally.
  if (process.env.XJ_ORIGINAL) {
    const bytes = readFileSync(process.env.XJ_ORIGINAL);
    expect(bytes.length).toBe(definition.sourceBytes);
    expect(sha(bytes)).toBe(definition.sourceSha256);
    const source = JSON.parse(bytes.toString()) as PresetData;
    expect(source.prompts.length).toBe(70);
    expect(source.prompt_order[0].order.length).toBe(68);
    expect(source.prompt_order[0].order.filter(entry => entry.enabled).length).toBe(32);
    const keep = (row: { identifier: string }) => !xiajinExcludedIds.includes(row.identifier);
    source.prompts = source.prompts.filter(keep);
    for (const table of source.prompt_order) table.order = table.order.filter(keep);
    expect(sha(JSON.stringify(source))).toBe(sha(JSON.stringify(data)));
  }
});

it('夏瑾/梁元 · 外部资源、脚本注入和导出也遵循排除表', async () => {
  const pack = await resolveStoryPreset(selected);
  const source = JSON.parse(pack.raw);
  for (const identifier of xiajinExcludedIds) {
    source.prompts.push({ identifier, content: 'excluded-input' });
    source.prompt_order[0].order.push({ identifier, enabled: true });
  }
  source.extensions.tavern_helper = { scripts: [{ id: 'unexpected', enabled: true }] };
  const raw = JSON.stringify(source);
  const imported = loadPreset(raw, definition);
  expect(imported.scripts).toEqual([]);
  for (const text of [imported.raw, exportWithOverrides(raw, definition)]) {
    expect(text.includes('excluded-input')).toBe(false);
    expect(text.includes('unexpected')).toBe(false);
    expect(JSON.parse(text).prompt_order[0].order).toHaveLength(66);
  }
});

it('夏瑾/梁元 · 追加、初始化、嵌套、格式示例和变量边界', () => {
  const mj = presetMacros(materials.user, materials.char, undefined, '', true);
  expect(mj.expand('{{getvar::name}}{{addvar::name::甲}}{{addvar::name::{{newline}}乙}}')).toBe('');
  expect(mj.expand('前\r\n{{trim}}\n{{getvar::name}} 后')).toBe('前甲\n乙 后');
  expect(mj.expand('{{setvar::name::}}{{getvar::name}}')).toBe('');
  expect(mj.expand('{{addvar::name::{{user}}}}{{getvar::name}}')).toBe(materials.user);
  expect(mj.expand('{{value}} / {{描述{{char}}的状态}}')).toBe('{{value}} / {{描述白帆的状态}}');
  expect(() => mj.expand('{{addvar::name}}')).toThrow();
  expect(() => mj.expand('{{addvar::name::')).toThrow();
  expect(presetMacros('甲', '乙').expand('{{addvar::a::1}}{{newline}}')).toBe('{{addvar::a::1}}{{newline}}');
});

it('夏瑾/梁元 · 实际模块按列表顺序拼接一次，关闭、重排、自建与新回合隔离', async () => {
  const pack = await resolveStoryPreset(selected);
  const writers = pack.entries.filter(e => e.content.includes('{{addvar::Mj_模块::'));
  expect(writers.length).toBe(6);
  const emit = pack.entries.find(e => e.content.includes('{{getvar::Mj_模块}}'))!;
  const overrides = { version: definition.version, scripts: {},
    entries: Object.fromEntries(writers.map(e => [e.identifier, { enabled: true }])) };
  const combined = assemblePreset(applyPresetOverrides(pack, overrides), materials);
  expect(combined.unknownMacros).toEqual([]);
  const module = combined.messages.filter(m => m.content.startsWith('# Mj模块'));
  expect(module.length).toBe(1);
  const body = writers.map(e => e.content.split('{{addvar::Mj_模块::')[1]
    .replaceAll('{{newline}}', '\n').split('}}')[0]).join('');
  expect(module[0].content.split(body).length).toBe(2);
  const content = (entryOrder: string[]) => assemblePreset(applyPresetOverrides(pack, {
    ...overrides, entryOrder,
    entries: {
      a: { enabled: true, customRole: 'system', content: '{{setvar::Mj_模块_前::前}}{{addvar::Mj_模块::甲}}' },
      b: { enabled: true, customRole: 'user', content: '{{setvar::Mj_模块_后::后}}{{addvar::Mj_模块::乙}}' },
    },
  }), materials).messages.filter(m => m.role === 'system').map(m => m.content);
  expect(content(['b', 'a', emit.identifier])).toEqual(['前\n乙甲\n后']);
  expect(content(['a', emit.identifier, 'b'])).toEqual(['前\n甲\n']);
  expect(content([emit.identifier])).toEqual([]);
  const defaults = assemblePreset(pack, materials);
  expect(defaults.messages.some(m => m.content.startsWith('# Mj模块'))).toBe(false);
  const messages = defaults.messages.map(m => m.content);
  for (const value of Object.values(materials.markers)) expect(messages.filter(m => m === value)).toHaveLength(1);
  expect(messages.every(s => s.trim() !== '')).toBe(true);
  expect(messages.findIndex(m => m.includes('上次的事'))).toBeLessThan(messages.findIndex(m => m.includes('去看海')));
  expect(messages.join('').split(materials.history[1].content).length).toBe(2);
  expect(messages.join('').includes('agentSystemPrompt')).toBe(false);
  expect(materials.history[1].content).toBe('去看海{{setvar::name::外部}}');
});

it('夏瑾/梁元 · 人物、主角与现场、场外及记忆任务隔离', async () => {
  for (const input of [talentPromptInput('entities', 'regular'), talentPromptInput('variables', 'regular'),
    talentPromptInput('world', 'regular'), talentMemoryInput()]) {
    const plain = await composePrompt(input, null);
    const withSelection = await composePrompt(input, selected);
    expect(withSelection.preset).toBeUndefined();
    expect(sha(JSON.stringify(withSelection.messages))).toBe(sha(JSON.stringify(plain.messages)));
  }
});
