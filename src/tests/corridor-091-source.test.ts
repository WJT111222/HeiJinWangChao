import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { composePrompt } from '../prompts/composer';
import { talentMemoryInput, talentPromptInput } from './fixtures/talentPrompt';
import previous from '../presets/corridor/v0.86-2.json?raw';
import source from '../presets/corridor/v0.91_3.json?raw';
import definition from '../presets/corridor/manifest-091-3.json';
import { corridorPreferences, corridorScript } from '../presets/corridor/config';
import { corridorMessageSlots } from '../presets/corridor/request';
import { resolveStoryPreset } from '../presets/library';
import { assemblePreset } from '../presets/messages';
import type { PresetData } from '../presets/package';
import original from '../presets/corridor/manifest.json';
import hulu from '../presets/huluhulu/manifest-125.json';
import { corridorHostAdapters } from '../presets/corridor/hostAdapter';
import { registerRuntimeSettings, withTheaterChat } from '../presets/tavern/hostState';
import { TavernEvents, type GenerationData } from '../presets/tavern/events';
import { scriptOrder } from '../presets/scriptOrder';
import { presetStreamTags } from '../presets/streaming';
import { presetResponseText } from '../presets/tavern/responsePostprocess';
import { StoryStream } from '../workflows/storyStream';

const raw: PresetData = JSON.parse(source);
const old: PresetData = JSON.parse(previous);
const table = (data: PresetData) => data.prompt_order.find(t => t.character_id === 100001)!.order;
const order = table(raw);
const prompts = new Map(raw.prompts.map(p => [p.identifier, p]));
const script = scriptOrder(raw.extensions!.tavern_helper!.scripts!)[0];
const sha = (value: string) => createHash('sha256').update(value).digest('hex');
const time = '4e7173a8-6205-4299-835b-76c689dfb06d';

function library(name: 'SYSTEM_PROMPT' | 'USER_INPUT'): string {
  const prefix = 'const DEFAULT_' + name + '_LIBRARY_TEXT = ';
  const line = script.content.split('\n').find(line => line.trimStart().startsWith(prefix))!;
  return JSON.parse(line.trim().slice(prefix.length, -1));
}

it('回廊注册序列化分别保留 086 的历史字节和 091 的现有字节', async () => {
  const legacy = await resolveStoryPreset({ definition: original });
  const current = await resolveStoryPreset({ definition });
  expect(sha(legacy.raw)).toBe('ce9c8ad3b69bc1cada2dac30d4ee4cd397b662e138d860d16f70c4248593306b');
  expect(sha(current.raw)).toBe('b75b32da6eac6d11f7e700c99cc598c22e98ee2dc1da2ff486c6e82947948a2c');
});

it('091 原件、顺序表、移出项和有效开关逐条对齐，未列入的 25 项只在编辑区补齐', async () => {
  expect(sha(source)).toBe(definition.sourceSha256);
  expect(Buffer.byteLength(source)).toBe(998873);
  expect(sha(script.content)).toBe('60fd21cbe6bb7dfcdd3aa982e2df4c56c4dc8bf821bbffc8566619ac21d55bb7');
  expect(script).toMatchObject({ id: corridorScript, enabled: true,
    button: { enabled: true, buttons: [{ visible: true, name: '⚙ 创世回廊' }] } });
  expect(prompts.size).toBe(104);
  expect(new Set(old.prompts.map(p => p.identifier))).toEqual(new Set(prompts.keys()));
  expect(old.prompts.filter(p => p.content !== prompts.get(p.identifier)?.content)).toHaveLength(19);
  expect(order).toHaveLength(79);
  const enabled = new Map(order.map(row => [row.identifier, row.enabled]));
  expect(table(old).filter(row => !enabled.has(row.identifier)).map(row => row.identifier).sort()).toEqual([
    '4be291bd-dc50-48e7-81c2-29d8784ca560', '5281f000-bdc1-4d6f-b584-6cbf58e743dd',
  ]);
  expect(table(old).filter(row => enabled.has(row.identifier) && enabled.get(row.identifier) !== row.enabled)).toHaveLength(10);
  const preset = await resolveStoryPreset({ definition });
  expect(preset.entries.slice(0, order.length)).toMatchObject(order.map(row => ({ ...prompts.get(row.identifier), ...row })));
  expect(preset.entries.slice(order.length)).toMatchObject(raw.prompts.filter(p => !enabled.has(p.identifier))
    .map(p => ({ ...p, enabled: false })));
  expect(preset.entries.filter(row => row.enabled)).toHaveLength(47);
  expect(preset.entries.find(row => row.identifier === time)?.enabled).toBe(true);
  expect(preset.data.prompts).toEqual(expect.arrayContaining(raw.prompts.map(p => expect.objectContaining(p))));
  for (const [key, value] of Object.entries(preset.sampling)) expect(value).toBe(raw[key]);
  const copy = JSON.parse(preset.raw);
  copy.prompt_order[0].order.splice(order.length);
  copy.extensions.tavern_helper.scripts[0].content = script.content;
  expect(copy).toEqual(raw);
});

// The release has setvar/getvar and one nested random choice. Use the export
// itself as the source of truth, independently of the game's template parser.
it.each([0, 0.42, 0.999])('091 固定随机数 %f，逐项核对默认出站、角色与时间天气宏', async random => {
  const preset = await resolveStoryPreset({ definition });
  const markers = Object.fromEntries(raw.prompts.filter(p => p.marker).map(p => [p.identifier, '材料·' + p.identifier]));
  const action = '上船';
  const history = [{ role: 'assistant' as const, content: '抵达码头' }, { role: 'user' as const, content: action }];
  const variables = new Map<string, string>();
  const expected = order.flatMap(row => {
    if (!row.enabled) return [];
    const p = prompts.get(row.identifier)!;
    if (row.identifier === 'chatHistory') return history;
    const content = p.marker ? markers[p.identifier] : (p.content ?? '')
      .replace(/\{\{random::([^{}]*)\}\}/g, (_, choices: string) => {
        const parts = choices.split('::');
        return parts[Math.floor(random * parts.length)].trim();
      })
      .replace(/\{\{setvar::([^:]+)::([\s\S]*?)\}\}/g, (_, key, text) => { variables.set(key.trim(), text); return ''; })
      .replace(/\{\{getvar::([^}]+)\}\}/g, (_, key) => variables.get(key.trim()) ?? '');
    return content.trim() ? [{ role: p.role, content }] : [];
  });
  const assembled = assemblePreset(preset, { user: '林舟', char: '港湾', markers, history }, () => random);
  expect(assembled.unknownMacros).toEqual([]);
  expect(assembled.messages).toEqual(expected);
  expect(variables.get('shijianmingan')).toBeTruthy();
  expect(expected.filter(row => row.content.includes(variables.get('shijianmingan')!))).toHaveLength(1);
  expect(history[1].content).toBe(action);
});

it('091 两组内置槽保持原换行，超长槽按码点取样，关闭脚本时不注入', async () => {
  const prefs = corridorPreferences({}, definition.version);
  expect(prefs).toEqual({ toolTransport: false, toolChoiceStrategy: 'named', textLibraryPromptEnabled: false,
    textLibraryUserInputEnabled: true, systemPromptSlot: 0, userInputSlot: 0,
    systemPromptSlots: [library('SYSTEM_PROMPT'), '', '', ''], userInputSlots: [library('USER_INPUT'), '', '', ''] });
  const custom = '甲' + '🌊'.repeat(7514) + '乙';
  const overrides = { version: definition.version, entries: {}, scripts: {}, scriptVariables: {
    [corridorScript]: { textLibraryPromptEnabled: true, userInputSlot: 3, userInputSlots: ['', '', '', custom] },
  } };
  const preset = await resolveStoryPreset({ definition, overrides });
  const history = [{ role: 'user' as const, content: '行动{{LATEST_USER_INPUT}}完毕' }];
  corridorMessageSlots(preset, history, overrides, () => 0.5);
  const units = Array.from(library('SYSTEM_PROMPT'));
  const start = Math.floor((units.length - 14460 + 1) / 2);
  expect(history[0].content).toBe(units.slice(start, start + 14460).join('') + '\n\n行动' + '🌊'.repeat(7514) + '完毕');
  const disabled = await resolveStoryPreset({ definition, overrides: { ...overrides, scripts: { [corridorScript]: { enabled: false } } } });
  const copy = [{ role: 'user' as const, content: '行动{{LATEST_USER_INPUT}}完毕' }];
  corridorMessageSlots(disabled, copy, overrides);
  expect(copy[0].content).toBe('行动{{LATEST_USER_INPUT}}完毕');
});

const marker = '{{LATEST_USER_INPUT}}';
const bracket = String.raw`[\_USER_INPUT_LIBRARY\_]`;
const userPrefs = (value: string, enabled = true) => ({
  version: definition.version, entries: {}, scripts: {}, scriptVariables: { [corridorScript]: {
    textLibraryUserInputEnabled: enabled, userInputSlot: 1, userInputSlots: ['', value, '', ''],
  } },
});

it.each([
  ['上船', '上船'],
  ['前{{ LATEST_USER_INPUT }}后', '前库后'],
  ['前{{USER_INPUT_LIBRARY}}中{{占位2}}后', '前库中库后'],
  [String.raw`[\_LATEST_USER_INPUT\_][\_ 占位2 \_]` + bracket, '库库库'],
  ['{{latest_user_input}}[__LATEST_USER_INPUT__]{{未知}}', '{{latest_user_input}}[__LATEST_USER_INPUT__]{{未知}}'],
])('091 用户库在原位按名称精确替换 %s', async (input, expected) => {
  const preset = await resolveStoryPreset({ definition });
  const history = [{ role: 'user' as const, content: input }];
  const sent = assemblePreset(preset, { user: '甲', char: '乙', markers: {}, history }, undefined, userPrefs('库'));
  expect(sent.history).toEqual([{ role: 'user', content: expected }]);
  expect(sent.messages).toContainEqual({ role: 'user', content: expected });
  expect(history[0].content).toBe(input);
});

it('091 用户库关、空槽和无标记不采样长库，非空白字符与空白按原样写入', async () => {
  const preset = await resolveStoryPreset({ definition });
  const unused = () => { throw new Error('不应取随机数'); };
  for (const [text, enabled, expected] of [['', true, marker], ['长'.repeat(8000), false, marker],
    [' \r\n', true, ' \r\n'], ['$&', true, '$&']] as const) {
    const copy = [{ role: 'user' as const, content: '甲' + marker + '乙' }];
    corridorMessageSlots(preset, copy, userPrefs(text, enabled), unused);
    expect(copy[0].content).toBe('甲' + expected + '乙');
  }
  const plain = [{ role: 'user' as const, content: '上船' }];
  corridorMessageSlots(preset, plain, userPrefs('长'.repeat(8000)), unused);
  expect(plain[0].content).toBe('上船');
});

it('091 历史与宏展开后的全部角色共用一次码点取样，原始历史不变', async () => {
  const preset = await resolveStoryPreset({ definition });
  const history = [{ role: 'system' as const, content: bracket }, { role: 'assistant' as const, content: marker },
    { role: 'user' as const, content: marker + bracket }];
  const before = structuredClone(history);
  const slots = userPrefs('甲' + '🌊'.repeat(7514) + '乙');
  const sample = '🌊'.repeat(7514);
  const messages = structuredClone(history);
  let calls = 0;
  corridorMessageSlots(preset, messages, slots, () => { calls++; return 0.5; });
  expect(calls).toBe(1);
  expect(messages.map(m => m.content)).toEqual([sample, sample, sample + sample]);
  const entry = preset.entries.find(e => e.enabled && !e.marker && e.identifier !== 'chatHistory')!;
  entry.content = '起{{setvar::slot::' + marker + '}}{{getvar::slot}}末';
  const sent = assemblePreset(preset, { user: '甲', char: '乙', markers: {}, history }, () => 0.5, slots);
  expect(sent.messages.some(m => m.content.includes('起' + sample + '末'))).toBe(true);
  expect(sent.history.map(m => m.content)).toEqual([sample, sample, sample + sample]);
  expect(history).toEqual(before);
});

it('091 双花括号先于方括号，首个 system 独立前置一次，未启用用户库时保留标记', async () => {
  const preset = await resolveStoryPreset({ definition });
  const edit = userPrefs('[' + bracket + ']');
  const vars = edit.scriptVariables[corridorScript];
  Object.assign(vars, { textLibraryPromptEnabled: true, systemPromptSlot: 1, systemPromptSlots: ['', '前缀', '', ''] });
  const row = [{ role: 'user' as const, content: marker }, { role: 'system' as const, content: '主' },
    { role: 'system' as const, content: bracket }];
  corridorMessageSlots(preset, row, edit);
  expect(row.map(m => m.content)).toEqual(['[[' + bracket + ']]', '前缀\n\n主', '[' + bracket + ']']);
  vars.textLibraryUserInputEnabled = false;
  const solo = [{ role: 'user' as const, content: marker }];
  corridorMessageSlots(preset, solo, edit);
  expect(solo[0].content).toBe('前缀\n\n' + marker);
});

it('091 预设元数据与游戏结算隔离，流式与普通正文只投影一次', async () => {
  const stream = new StoryStream(presetStreamTags(definition.id)!);
  const parts = ['<scene_time>旧日</scene_time><draft>提纲</draft><now_', 'plot>靠岸<wea',
    'ther>雨</weather><action>转身</action>了</now_plot><summary>抵达</summary><变量规划>[]</变量规划>'];
  const before = parts.join('');
  const input = talentPromptInput('story', 'regular');
  const saved = structuredClone(input.state);
  await composePrompt(input, { definition });
  expect(input.state).toEqual(saved);
  const projected = presetResponseText(definition.id, before);
  expect(projected).toBe('<thinking>提纲</thinking>\n<正文>靠岸了</正文>\n<短期记忆>抵达</短期记忆><变量规划>[]</变量规划>');
  expect(presetResponseText(definition.id, projected)).toBe(projected);
  const updates = parts.map(part => stream.push(part));
  expect(updates.at(-1)).toBe('靠岸了');
  expect(updates.join('')).not.toMatch(/旧日|转身|提纲|weather|雨/);
});

it.each(['entities', 'variables', 'world', 'memory'] as const)('新预设不改变 %s 消息', async stage => {
  const input = stage === 'memory' ? talentMemoryInput() : talentPromptInput(stage, 'regular');
  for (const item of [definition, hulu])
    expect((await composePrompt(input, { definition: item })).messages).toEqual((await composePrompt(input, null)).messages);
});

it('同名脚本的工具回调仅服务所属版本，复用历史消息且不重复注册或覆盖已声明工具', async () => {
  const bus = new TavernEvents();
  const realm = { eventOn: bus.on.bind(bus) } as unknown as Window;
  for (const adapter of corridorHostAdapters) adapter.ready(realm);
  const chat = { id: 'synthetic', author: '林舟', task: '渡口' };
  for (const edition of [original, definition, original]) {
    registerRuntimeSettings(() => false, () => {}, { function_calling: true, squash_system_messages: false }, () => {}, edition.id);
    for (const strategy of ['named', 'required', 'auto'] as const) {
      for (const protocol of ['openai', 'anthropic', 'gemini'] as const) {
        const options = { version: edition.version, entries: {}, scripts: {},
          scriptVariables: { [corridorScript]: { toolTransport: true, toolChoiceStrategy: strategy } } };
        const data: GenerationData = { type: 'normal', model: 'mock', stream: false, n: 1, enable_web_search: false,
          request_images: false, chat_completion_source: 'custom', custom_prompt_post_processing: '',
          messages: [{ role: 'user', content: '本轮材料' }] };
        const before = structuredClone(data.messages);
        await withTheaterChat(chat, protocol, options, () => bus.emit('chat_completion_settings_ready', data));
        expect(data.messages).toEqual(before);
        expect(data.tools).toHaveLength(1);
        const fn = data.tools![0].function;
        expect(fn.name).toBe('output_everything_here');
        expect(fn.parameters.required).toEqual(['content']);
        expect(Object.hasOwn(fn.parameters, 'additionalProperties')).toBe(edition.id === original.id);
        expect(JSON.stringify(fn)).not.toMatch(/read_everything_here|full_prompt/);
        expect(data.tool_choice).toEqual(protocol === 'anthropic' ? 'auto'
          : strategy === 'named' ? { type: 'function', function: { name: fn.name } } : strategy);
        if (edition.id === definition.id) {
          const existing: GenerationData = { ...data, tools: [{ type: 'function', function: { name: 'other', parameters: {} } }] };
          const previous = structuredClone(existing);
          await withTheaterChat(chat, protocol, options, () => bus.emit('chat_completion_settings_ready', existing));
          expect(existing).toEqual(previous);
        }
      }
    }
  }
});

it.each(['entities', 'variables', 'world'] as const)('091 的 %s 阶段将玩家标记作为原始数据，未载入正文库', async stage => {
  const input = talentPromptInput(stage, 'regular');
  const draft = input.draft!;
  draft.storyWriting = { source: 'preset', id: definition.id, version: definition.version, configuration: '1'.repeat(64) };
  const action = '前{{ LATEST_USER_INPUT }}中{{\n占位2 }}后{{USER_INPUT_LIBRARY}}' + bracket;
  input.userInput = draft.userInput = action;
  const before = structuredClone(draft);
  const result = await composePrompt(input, null);
  const dynamic = result.messages.find(m => m.content.startsWith('<GAME_CONTEXT>'))!;
  const value = JSON.parse(dynamic.content.split('\n')[1]);
  expect(value.PLAYER_ACTION).toBe(action);
  expect(dynamic.content).not.toContain(library('USER_INPUT'));
  expect(draft).toEqual(before);
  input.userInput = draft.userInput = action + '{{unknown}}';
  await expect(composePrompt(input, null)).rejects.toMatchObject({ code: 'placeholder' });
  input.userInput = draft.userInput = action;
  draft.storyWriting = { ...draft.storyWriting, id: original.id, version: original.version };
  await expect(composePrompt(input, null)).rejects.toMatchObject({ code: 'placeholder' });
});
