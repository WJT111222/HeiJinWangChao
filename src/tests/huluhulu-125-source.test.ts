import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import source from '../presets/huluhulu/v1.2.5.json?raw';
import previous from '../presets/huluhulu/v1.2.0.json?raw';
import definition from '../presets/huluhulu/manifest-125.json';
import { adaptHuluPreset } from '../presets/huluhulu/compat';
import { resolveStoryPreset } from '../presets/library';
import { assemblePreset } from '../presets/messages';
import type { PresetData } from '../presets/package';
import { presetReadingSections } from '../ui/game/presetPresentation';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const raw: PresetData = JSON.parse(source);
const order = raw.prompt_order.find(t => t.character_id === 100001)!.order;
const prompts = new Map(raw.prompts.map(p => [p.identifier, p]));

it('125 原件、开关、采样与脚本元数据独立绑定，仅在脚本副本中连接宿主', async () => {
  expect(sha(source)).toBe(definition.sourceSha256);
  expect(Buffer.byteLength(source)).toBe(200334);
  const old: PresetData = JSON.parse(previous);
  expect(order).toEqual(old.prompt_order.find(t => t.character_id === 100001)!.order);
  expect(order).toHaveLength(71);
  expect(order.filter(row => row.enabled)).toHaveLength(31);
  expect(prompts.size).toBe(71);
  expect(old.prompts.filter(p => p.content !== prompts.get(p.identifier)?.content).map(p => p.identifier).sort())
    .toEqual(['bottom-compliance-note', 'braille-output-mask', 'director-mandate', 'guide']);
  const preset = await resolveStoryPreset({ definition });
  const copy = JSON.parse(preset.raw);
  const script = raw.extensions!.tavern_helper!.scripts![0].content as string;
  expect(sha(script)).toBe('2cf9189be6f5dfd23a25e878c34010facd08e58d06bb28b6115270d6ab5755a4');
  expect(copy.extensions.tavern_helper.scripts[0].content).not.toEqual(script);
  copy.extensions.tavern_helper.scripts[0].content = script;
  expect(copy).toEqual(raw);
  expect(preset.data.extensions?.regex_scripts).toHaveLength(5);
  expect(preset.entries).toMatchObject(order.map(row => ({ ...prompts.get(row.identifier), ...row })));
  for (const [key, value] of Object.entries(preset.sampling)) expect(value).toBe(raw[key]);
  expect(() => adaptHuluPreset(source)).toThrow('版本不匹配');
  const repeated = source.replace('injectDynamicBaselinePrompts(eventData);', 'injectDynamicBaselinePrompts(eventData); '.repeat(2));
  expect(() => adaptHuluPreset(repeated, definition.id)).toThrow('版本不匹配');
});

// Construct the release's expected messages from the raw order, independently of the host renderer.
it('125 逐条核对默认消息、宏、深度、历史副本和阅读分段', async () => {
  const preset = await resolveStoryPreset({ definition });
  const user = '林舟', char = '渡口';
  const history = [{ role: 'assistant' as const, content: '<thinking>旧提纲</thinking>旧事' },
    { role: 'user' as const, content: '等船' }];
  const markers = Object.fromEntries(raw.prompts.filter(p => p.marker).map(p => [p.identifier, '材料·' + p.identifier]));
  const expand = (text: string) => text.replace(/\{\{user\}\}/gi, user);
  const lock = prompts.get('closing-lock')!;
  expect(lock).toMatchObject({ injection_position: 1, injection_depth: 1, role: 'user' });
  const expected = order.flatMap(({ identifier, enabled }) => {
    if (!enabled || identifier === lock.identifier) return [];
    if (identifier === 'chatHistory') return [{ role: 'assistant', content: '旧事' },
      { role: 'user', content: expand(lock.content).trim() }, history[1]];
    const row = prompts.get(identifier)!;
    const content = row.marker ? markers[identifier] : expand(row.content ?? '');
    return content.trim() ? [{ role: row.role ?? 'system', content }] : [];
  });
  const sent = assemblePreset(preset, { user, char, history, markers }, () => 0.42);
  expect(sent.unknownMacros).toEqual([]);
  expect(sent.messages).toEqual(expected);
  expect(history[0].content).toContain('<thinking>');
  const reading = presetReadingSections(definition.id, '<think>提纲</think>港湾<scene_status>晴</scene_status><mini_theater>番外</mini_theater>');
  expect(reading.map(r => r.kind)).toEqual(['text', 'special', 'special']);
  expect(reading[0]).toMatchObject({ value: '港湾' });
});
