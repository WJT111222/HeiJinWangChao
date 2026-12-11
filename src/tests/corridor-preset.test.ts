import { expect, it } from 'vitest';
import type { AiMessage } from '../services/ai/protocols';
import { composePrompt } from '../prompts/composer';
import manifest from '../presets/corridor/manifest.json';
import { corridorScript } from '../presets/corridor/config';
import { corridorHistory, corridorRules } from '../presets/corridor/regex';
import { corridorPartial, corridorResponse } from '../presets/corridor/response';
import { captureStoryWriting, resolveStoryPreset } from '../presets/library';
import { presetStreamTags } from '../presets/streaming';
import { StoryStream } from '../workflows/storyStream';
import { parseStoryEnvelope } from '../services/validation/aiOutputs';
import { talentPromptInput } from './fixtures/talentPrompt';
import deliveryTool from '../presets/corridor/delivery-tool.json';

it('按现代宿主使用原生正则，空列表时按旧宿主回退且不并跑', async () => {
  const base = await resolveStoryPreset({ definition: manifest });
  expect(base.entries).toHaveLength(104);
  expect(base.entries.slice(81).every(entry => !entry.enabled)).toBe(true);
  expect(base.entries.filter(entry => manifest.lockedOff.includes(entry.identifier)).every(entry => !entry.enabled)).toBe(true);
  expect(corridorRules(base)).toHaveLength(15);
  const legacy = structuredClone(base);
  legacy.data.extensions!.regex_scripts = [];
  expect(corridorRules(legacy)).toHaveLength(17);
  expect(corridorRules(base).find(row => row.scriptName.startsWith('隐藏用户发言'))?.disabled).toBe(true);
  expect(corridorRules(legacy).find(row => row.scriptName.startsWith('隐藏用户发言'))?.disabled).toBe(false);
  const messages: AiMessage[] = Array.from({ length: 13 }, (_, index) => ({
    role: index === 12 ? 'user' : 'assistant', content: '原始正文-' + index,
  }));
  const outgoing = corridorHistory(messages, base, new Map([[0, '旧回合摘要'], [11, '近期摘要']]));
  expect(outgoing[0].content.includes('旧回合摘要')).toBe(true);
  expect(outgoing[0].content.includes('原始正文-0')).toBe(false);
  expect(outgoing[11].content.includes('原始正文-11')).toBe(true);
  expect(outgoing[11].content.includes('近期摘要')).toBe(false);
  expect(messages[0].content).toBe('原始正文-0');
  expect(outgoing.at(-1)).toEqual(messages.at(-1));
});

it('正文组装使用各自文本槽，非正文请求沿用原模板', async () => {
  const selection = { definition: manifest, overrides: { version: manifest.version, entries: {}, scripts: {}, scriptVariables: {
    [corridorScript]: { textLibraryPromptEnabled: true, systemPromptSlot: 1, systemPromptSlots: ['', '合成头部槽', '', ''],
      userInputSlot: 1, userInputSlots: ['', '合成用户槽', '', ''] },
  } } };
  const input = talentPromptInput('story', 'regular');
  const { messages } = await composePrompt(input, selection);
  expect(messages.some(message => message.role === 'system' && message.content === '合成头部槽')).toBe(true);
  expect(messages.some(message => message.role === 'user' && message.content.endsWith('合成用户槽') && message.content.includes(input.userInput))).toBe(true);
  const world = talentPromptInput('world', 'regular');
  expect((await composePrompt(world, selection)).messages).toEqual((await composePrompt(world, null)).messages);
  const writing = await captureStoryWriting(selection, input.settings.prompts);
  expect(writing).toMatchObject({ source: 'preset', id: manifest.id });
});

it('流式阅读跳过时间栏，结算只把原版的正文、摘要和王朝回执投影进原协议', () => {
  const raw = '<think>合成提纲</think><scene_time>预设时钟</scene_time><now_plot>纯正文<action>预设行动</action></now_plot><summary>合成摘要</summary><变量规划>[]</变量规划><行动选项>原生行动</行动选项>';
  const stream = new StoryStream(presetStreamTags(manifest.id));
  for (const part of ['<think>合成提纲</think><scene_', 'time>预设时钟</scene', '_time><now_', 'plot>纯正文']) stream.push(part);
  expect(stream.push('<act')).toBe('纯正文');
  expect(stream.push('ion>预设行动</action>继续阅读</now_plot>')).toBe('纯正文继续阅读');
  const native = corridorResponse(raw);
  const { settings } = talentPromptInput('story', 'regular');
  const result = parseStoryEnvelope(native, 'regular', { ...settings, prompts: { ...settings.prompts, actionOptions: false } }, null);
  expect(result.story).toMatchObject({ narrative: '纯正文', summary: '合成摘要', variableGuide: [] });
  expect(native).not.toContain('原生行动');
  expect(corridorResponse(raw, true)).toContain('<行动选项>原生行动</行动选项>');
  expect(corridorPartial('<scene_time>测试</scene_time><now_plot>未完')).toBe('<正文>未完');
});

it.each(['now_plot', '正文'])('原版 draft 的规划和 %s 正文分别进入现有阅读与结算路径', bodyTag => {
  const head = '<scene_time>合成时钟</scene_time>';
  const draft = '<draft>合成草稿。</draft>';
  const story = `<${bodyTag}>船靠岸了。</${bodyTag}>`;
  const tail = bodyTag === '正文' ? '<短期记忆>船抵达码头。</短期记忆>' : '<summary>船抵达码头。</summary>';
  const stream = new StoryStream(presetStreamTags(manifest.id));
  for (const part of [head, '<dra', 'ft>合成草稿。', '</dra', `ft><${bodyTag}>船靠岸了。`]) stream.push(part);
  expect(stream.planning).toBe('合成草稿。');
  expect(stream.push(`</${bodyTag}>`)).toBe('船靠岸了。');

  const { settings } = talentPromptInput('story', 'regular');
  const parse = (raw: string) => parseStoryEnvelope(corridorResponse(raw), 'regular',
    { ...settings, prompts: { ...settings.prompts, actionOptions: false } }, null);
  const result = parse(head + draft + story + tail);
  expect(result).toMatchObject({ planning: '合成草稿。', story: { narrative: '船靠岸了。', summary: '船抵达码头。' } });
  expect(() => parse(head + draft + story)).toThrow(expect.objectContaining({ code: 'invalid_output' }));
  expect(corridorPartial(head + '<draft>合成草稿。')).toBe('<thinking>合成草稿。');
});

it('未闭合的 draft 不改变原版正文和摘要的既有结算结果', () => {
  const raw = '<draft>未闭合草稿。<now_plot>船靠岸了。</now_plot><summary>船抵达码头。</summary>';
  expect(corridorResponse(raw)).toBe('<正文>船靠岸了。</正文>\n<短期记忆>船抵达码头。</短期记忆>');
});

it('交付工具直接引用出站消息和本轮格式要求', () => {
  const { description, parameters } = deliveryTool.function;
  expect(description).toContain('已传入的完整对话消息');
  expect([description, parameters.properties.content.description].join('\n')).not.toMatch(/read_everything_here|full_prompt/u);
});
