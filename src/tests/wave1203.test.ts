import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import raw from '../presets/resources/peinture-1203.json?raw';
import manifest from '../presets/resources/peinture-1203-manifest.json';
import { adaptWave1203Preset } from '../presets/wave1203/compat';
import { wave1203ResponseText } from '../presets/wave1203/response';
import { editShieldMode, shieldMode, wave1203WritingVariables, shieldKey } from '../presets/wave1203/settings';
import { builtInPresets, captureStoryWriting, resolveStoryPreset } from '../presets/library';
import { controlsFor, emptyOverride } from '../presets/peintureSettings';
import { applyScheme, snapshotScheme } from '../presets/peintureScheme';
import { historyForSending, setHistoryTransform } from '../presets/history';
import { scriptOrder } from '../presets/scriptOrder';
import { StoryStream } from '../workflows/storyStream';
import { presetStreamTags } from '../presets/streaming';
import { wave1203ReadingSections } from '../presets/wave1203/reading';
import { parseStoryEnvelope } from '../services/validation/aiOutputs';
import { talentPromptInput } from './fixtures/talentPrompt';

it('1203 独立注册，原件保留，王朝停用重复游戏功能并保留历史发送规则', async () => {
  expect(builtInPresets.map(p => p.id)).toEqual(expect.arrayContaining(['peinture-1118', 'peinture-1124', manifest.id]));
  const source = JSON.parse(raw);
  expect(source.extensions.tavern_helper.scripts.map((s: { enabled: boolean }) => s.enabled)).toEqual([true, true, true]);
  const preset = await resolveStoryPreset({ definition: manifest });
  expect(preset.entries).toHaveLength(168);
  expect(preset.data.extensions?.regex_scripts?.filter(rule => rule.promptOnly && !rule.disabled)).toHaveLength(4);
  expect(scriptOrder(preset.scripts).filter(s => s.enabled).map(s => s.id)).toEqual([
    '86ab574f-a083-4590-944d-88e90585034f', 'f80c9901-cdef-4511-a234-123104501103',
  ]);
  for (const id of manifest.lockedOff) expect(preset.entries.find(row => row.identifier === id)?.enabled).toBe(false);
  expect(preset.entries.find(row => row.identifier === 'main')?.enabled).toBe(true);
  const ids = controlsFor(manifest.id).sections.flatMap(section => section.ids);
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids).not.toEqual(expect.arrayContaining(manifest.lockedOff));
  const defaultSettings = emptyOverride(preset);
  const scheme = snapshotScheme(preset, defaultSettings, '1203 方案');
  expect(scheme.peintureLength).toBeUndefined();
  expect(applyScheme(preset, defaultSettings, scheme).applied).toBe(ids.length);
  expect(shieldMode(defaultSettings)).toBe('deep');
  expect(shieldMode(editShieldMode(defaultSettings, 'off'))).toBe('off');
  expect(wave1203WritingVariables('86ab574f-a083-4590-944d-88e90585034f',
    { [shieldKey]: { mode: 'standard' } })?.[shieldKey]).toEqual({ mode: 'standard', enabled: true });
  const prompts = talentPromptInput('story', 'regular').settings.prompts;
  expect(await captureStoryWriting({ definition: manifest }, prompts)).not.toEqual(
    await captureStoryWriting({ definition: builtInPresets.find(p => p.id === 'peinture-1124')! }, prompts));
});

it('1203 历史校对只改发送副本，平行附页不会留在模型历史中', async () => {
  const preset = await resolveStoryPreset({ definition: manifest });
  const scripts = JSON.parse(adaptWave1203Preset(raw)).extensions.tavern_helper.scripts;
  const script = scripts.find((s: { id: string }) => s.id === 'f80c9901-cdef-4511-a234-123104501103');
  const realm: { wave1203History?: (messages: { role: string; content: string }[], parallel: boolean) => { role: string; content: string }[] } = {};
  new Function('globalThis', script.content)(realm);
  const history = [{ role: 'assistant' as const, content: '<content>旧正文</content><wave_parallel>另一页</wave_parallel>' },
    { role: 'user' as const, content: '继续' }];
  try {
    setHistoryTransform(manifest.id, (messages, selected) => realm.wave1203History!(messages,
      selected.entries.some(entry => entry.identifier === 'wave-extra-parallel' && entry.enabled)) as typeof messages);
    const sent = historyForSending(history, preset);
    expect(sent[0].content).toContain('旧正文');
    expect(sent[0].content).not.toContain('另一页');
    expect(history[0].content).toContain('另一页');
  } finally { setHistoryTransform(manifest.id); }
});

it('1203 外层规划和正文转为王朝封套，流式预览识别两套标签', () => {
  const settings = talentPromptInput('story', 'regular').settings;
  const input = '<wave_plan>提纲</wave_plan><content>港口响起汽笛。</content><wave_summary>港口见闻。</wave_summary>'
    + '<变量规划>[]</变量规划><wave_options>查看码头\n询问船员\n返回旅馆</wave_options>';
  const converted = wave1203ResponseText(input, true);
  expect(converted).toContain('<thinking>提纲</thinking>');
  expect(converted).toContain('<正文>港口响起汽笛。</正文>');
  expect(converted).toContain('<行动选项>查看码头');
  const story = parseStoryEnvelope(converted, 'regular', { ...settings, prompts: { ...settings.prompts, actionOptions: true } }, null).story;
  expect(story.narrative).toBe('港口响起汽笛。');
  expect(() => parseStoryEnvelope(wave1203ResponseText('<content>只有正文</content>', false), 'regular', settings, null)).toThrow();
  expect(wave1203ResponseText('<正文>原生正文</正文><短期记忆>记事</短期记忆>', false))
    .toBe('<正文>原生正文</正文><短期记忆>记事</短期记忆>');
  expect(wave1203ResponseText(input, false)).not.toContain('<行动选项>');
  const decorated = wave1203ResponseText('```text\n<content>正文<wave_mind>人物心声</wave_mind><wave_weather>雨</wave_weather></content>'
    + '<wave_review>成稿回看</wave_review><wave_summary>记事</wave_summary><变量规划>[]</变量规划>\n```', false);
  expect(decorated).toContain('<wave_review>成稿回看</wave_review>');
  expect(decorated).not.toContain('<wave_weather>');
  const body = decorated.match(/<正文>([\s\S]*?)<\/正文>/)?.[1] ?? '';
  const rendered = wave1203ReadingSections(body).map((part, index) =>
    createElement('div', { key: index }, part.kind === 'text' ? part.value : part.content));
  expect(renderToStaticMarkup(createElement('div', null, ...rendered))).toContain('人物心声');
  const stream = new StoryStream(presetStreamTags(manifest.id));
  stream.push('<wave_plan>提纲</wave_plan><con');
  expect(stream.push('tent>港口')).toBe('港口');
  expect(stream.bodyStarted).toBe(true);
  expect(stream.planning).toBe('提纲');
});

it('1203 只把明确的正文和文学附页写入小说，关闭行动选项时丢弃外部及嵌入选项', () => {
  const source = '<wave_plan>提纲</wave_plan><content>船靠岸。<wave_mind>她想起约定。</wave_mind>林舟下船。'
    + '<行动选项>不应进入正文</行动选项><wave_options>也不应进入正文</wave_options></content>'
    + '<wave_summary>林舟上岸</wave_summary><变量规划>[]</变量规划>'
    + '<行动选项>外部选项</行动选项><wave_options>外部预设选项</wave_options>未归类尾部';
  const disabled = wave1203ResponseText(source, false);
  expect(disabled.match(/<正文>([\s\S]*?)<\/正文>/)?.[1]).toBe('船靠岸。<wave_mind>她想起约定。</wave_mind>林舟下船。');
  expect(disabled).not.toContain('不应进入正文');
  expect(disabled).not.toContain('外部选项');
  expect(disabled).not.toContain('未归类尾部');
  const enabled = wave1203ResponseText(source, true);
  expect(enabled).toContain('<行动选项>外部选项</行动选项>');
  expect(enabled.match(/<正文>([\s\S]*?)<\/正文>/)?.[1]).toBe('船靠岸。<wave_mind>她想起约定。</wave_mind>林舟下船。');
});

it('1203 流式正文经过内嵌文学标签后继续显示，不泄露标签和尾部字段', () => {
  const expected = '船靠岸。她想起约定。林舟下船。';
  const source = '<wave_plan>提纲</wave_plan><content>船靠岸。<wave_mind>她想起约定。</wave_mind>林舟下船。'
    + '<wave_review note="尾声">已核对。</wave_review></content><wave_options>不能显示</wave_options>';
  for (let split = 0; split <= source.length; split++) {
    const stream = new StoryStream(presetStreamTags(manifest.id));
    const first = stream.push(source.slice(0, split));
    expect((expected + '已核对。').startsWith(first)).toBe(true);
    expect(stream.push(source.slice(split))).toBe(expected + '已核对。');
    expect(stream.push('迟到的内容')).toBe(expected + '已核对。');
  }
  const stream = new StoryStream(presetStreamTags(manifest.id));
  for (const char of source) expect((expected + '已核对。').startsWith(stream.push(char))).toBe(true);
  expect(stream.push('')).toBe(expected + '已核对。');
  expect(new StoryStream().push('<正文>可见<wave_mind>不能显示</wave_mind>')).toBe('可见');
});
