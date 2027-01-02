import { expect, it } from 'vitest';
import { historyForSending } from '../presets/history';
import { resolveStoryPreset } from '../presets/library';
import { presetStreamTags } from '../presets/streaming';
import { presetResponseText } from '../presets/tavern/responsePostprocess';
import manifest from '../presets/xiajinLiangyuan/manifest.json';
import reading from '../presets/xiajinLiangyuan/reading-rules.json';
import { applyXiajinRules, manuscript, xiajinReadingText, xiajinRules } from '../presets/xiajinLiangyuan/regex';
import { xiajinContinuation, xiajinPartial, xiajinStatus } from '../presets/xiajinLiangyuan/response';
import { mergeContinuation } from '../domain/storyContinuation';
import type { AiMessage } from '../services/ai/protocols';
import { parseStoryEnvelope } from '../services/validation/aiOutputs';
import { presetReadingPosition, presetReadingSections } from '../ui/game/presetPresentation';
import { defaultSettings } from '../ui/settings/model';
import { StoryStream } from '../workflows/storyStream';

const load = () => resolveStoryPreset({ definition: manifest });
const tail = '<短期记忆>船靠岸。</短期记忆><变量规划>[]</变量规划>';
const choices = '<suggestions>\n1. 观察丨看海\n2. 行动丨下船\n3. 休息丨停留\n4. 观察丨看海\n</suggestions>';
const numbered = (old: boolean) => [...(old ? '①②③④⑤⑥' : '一二三四五六')].map((n, i) => {
  const tag = old ? n : '第' + n + '个选项';
  return '<' + tag + '>方向' + (i + 1) + '</' + tag + '>';
}).join('\n');
const parse = (raw: string, actions = false, complete = true) => {
  const settings = defaultSettings();
  settings.prompts.actionOptions = actions;
  return parseStoryEnvelope(presetResponseText(manifest.id, raw, actions), 'regular', settings, null, complete);
};

it('从原生和旧绑定各读十四条，阅读投影只移除三处 HTML 替换串，不叠加 SPresetSettings', async () => {
  const preset = await load();
  const rules = xiajinRules(preset);
  expect(rules).toHaveLength(14);
  expect(rules.flatMap((r, index) => r.disabled ? [index] : [])).toEqual([6, 13]);
  for (const [index, row] of reading.entries()) {
    const rule = rules[index];
    const { replaceString, ...fields } = row;
    expect(rule).toMatchObject(fields);
    expect(replaceString === ([0, 3, 10].includes(index) ? '' : rule.replaceString)).toBe(true);
    expect(rule.substituteRegex).toBe(0);
    expect(rule.trimStrings).toEqual([]);
  }
  const ext = preset.data.extensions!;
  const prompt = preset.data.prompts.find(p => p.identifier === 'SPresetSettings')!;
  expect(JSON.stringify(JSON.parse(prompt.content)) === JSON.stringify(ext.SPreset)).toBe(true);
  ext.regex_scripts = ext.regex_scripts!.map(r => ({ ...r, disabled: true }));
  expect(xiajinRules(preset).every(r => r.disabled)).toBe(true);
  ext.regex_scripts = [];
  const legacy = xiajinRules(preset);
  expect(legacy).toHaveLength(14);
  expect(legacy.flatMap((r, index) => r.findRegex !== rules[index].findRegex ? [index] : [])).toEqual([10, 11]);
  expect(legacy.flatMap((r, index) => r.maxDepth !== rules[index].maxDepth ? [index] : [])).toEqual([10]);
  delete ext.SPreset;
  expect(xiajinRules(preset)).toHaveLength(0);
});

it('0–4、9：分离提纲、保护格式示例、提取建议、清除辅助块和展示状态，HTML 保持不执行', async () => {
  const rules = xiajinRules(await load());
  const run = (n: number, body: string, view: 'display' | 'prompt' = 'display') =>
    applyXiajinRules(body, [rules[n]], 'assistant', view, 0);
  for (const end of ['</planning>', '</thinking>', manuscript]) {
    const text = '前段\n后段' + end + '正文';
    expect(run(0, text).text).toBe('正文');
    expect(run(0, text, 'prompt').text).toBe(text);
    expect(run(2, text, 'prompt').text).toBe('正文');
    expect(run(2, text).text).toBe(text);
  }
  expect(run(1, '\x60<例>\x60').text).toBe('\x60<\u200b例\u200b>\x60');
  expect(run(3, choices.toUpperCase()).options).toEqual(['观察丨看海', '行动丨下船', '休息丨停留', '观察丨看海']);
  for (const view of ['display', 'prompt'] as const) {
    expect(run(4, choices + '正文<disclaimer>隐藏\n说明</disclaimer>', view).text).toBe('正文');
  }
  const status = '<状态栏><details><summary>局内状态</summary><script>never()</script><b onclick="never()">码头</b></details></状态栏>';
  expect(run(9, '正文' + status)).toEqual({ text: '正文', options: [], status: '局内状态码头' });
  expect(xiajinStatus('<content>正文</content>' + status + tail)).toBe('局内状态码头');
});

it('5–8、12–13：当前和历史输入仅包一次，阅读、发送副本独立，保留正式正文和非输入角色', async () => {
  const preset = await load();
  const source = '船，像白羽。\n微不可察的光——雨——晴。';
  const cleaned = '船。\n光，雨，晴。';
  const input = '{{setvar::example::1}}\n玩家原句——';
  const wrapped = '<reader-request>\n\n' + input + '\n\n</reader-request>';
  const history: AiMessage[] = [
    { role: 'system', content: source }, { role: 'user', content: input },
    { role: 'assistant', content: '<planning>隐藏</planning>' + source + choices },
    { role: 'user', content: input },
  ];
  const original = structuredClone(history);
  const sent = historyForSending(history, preset);
  expect(sent.map(m => m.content)).toEqual([source, wrapped, cleaned, wrapped]);
  expect(historyForSending(sent, preset)).toEqual(sent);
  expect(history).toEqual(original);
  expect(parse('<content>' + source + '</content>' + tail).story.narrative).toBe(source);
  expect(presetReadingSections(manifest.id, source)).toEqual([{ kind: 'text', value: cleaned }]);
  expect(presetReadingPosition(manifest.id, source, 3)).toEqual({ paragraph: 0, index: 3 });
  expect(presetReadingSections(undefined, source)).toEqual([{ kind: 'text', value: source }]);
  expect(xiajinReadingText('<content>第一行\n第二行</content>')).toBe('<content>第一行\n第二行</content>');
});

it('10–11：六组捕获在两列表分别按 1 和 2 楼生效，超深只清理，发送不输出交互模板', async () => {
  const preset = await load();
  for (const fallback of [false, true]) {
    if (fallback) preset.data.extensions!.regex_scripts = [];
    const rules = xiajinRules(preset);
    const limit = fallback ? 2 : 1;
    const sample = '正文' + numbered(fallback);
    const run = (depth: number, surface: 'display' | 'prompt') => applyXiajinRules(sample, rules, 'assistant', surface, depth);
    expect(run(limit, 'display')).toEqual({ text: '正文', options: ['方向1', '方向2', '方向3', '方向4', '方向5', '方向6'], status: '' });
    expect(run(limit + 1, 'display')).toEqual({ text: '正文', options: [], status: '' });
    expect(run(0, 'prompt')).toEqual({ text: '正文', options: [], status: '' });
    expect(applyXiajinRules(numbered(!fallback), rules, 'assistant', 'display', 0).text).toBe(numbered(!fallback));
    expect(applyXiajinRules(sample, rules, 'user', 'display', 0).text).toBe(sample);
  }
});

it('建议遵守宿主开关和上限，优先使用唯一原生列表，辅助内容不入正文和变量', () => {
  const body = '<content>正文<状态栏>模拟值</状态栏></content>' + choices + numbered(false) + tail;
  const result = parse(body, true);
  expect(result.story).toMatchObject({ narrative: '正文', summary: '船靠岸。', variableGuide: [], actionOptions: ['观察丨看海', '行动丨下船', '休息丨停留'] });
  expect(parse(body, false).story.actionOptions).toBeUndefined();
  const native = body + '<行动选项>原生一\n原生二\n原生三</行动选项>';
  expect(parse(native, true).story.actionOptions).toEqual(['原生一', '原生二', '原生三']);
  expect(parse(native, false).story.actionOptions).toBeUndefined();
  expect(parse('<content>正文</content>' + numbered(false) + tail, true).story.actionOptions)
    .toEqual(['方向1', '方向2', '方向3', '方向4', '方向5']);
});

it.each(['content', '正文', 'plain'])('流式和正式阅读一致，按 UTF-8 单字节切分 %s，未闭合部分不泄露', name => {
  const planning = '<planning>临时提纲，引用<content>。</planning>' + manuscript;
  const text = '<reader-response>读者回答。</reader-response>港口——灯亮。<状态栏>不可见</状态栏>落雨。';
  const raw = planning + (name === 'plain' ? text : '<' + name + '>' + text + '</' + name + '>') + choices + tail;
  const stream = new StoryStream(presetStreamTags(manifest.id));
  const decoder = new TextDecoder();
  for (const byte of new TextEncoder().encode(raw)) {
    const value = stream.push(decoder.decode(Uint8Array.of(byte), { stream: true }));
    expect(value).not.toMatch(/<|临时|不可见|方向|观察|船靠岸|\uFFFD/);
  }
  const final = parse(raw, true);
  expect(final.story.narrative).toBe('读者回答。港口——灯亮。落雨。');
  expect(stream.planning).toBe('临时提纲，引用<content>。');
  expect(stream.push(decoder.decode())).toBe('读者回答。港口，灯亮。落雨。');
  expect(stream.push('')).toBe(xiajinReadingText(final.story.narrative));
});

it('半标签、错位辅助块、手动续写和普通缺尾严格沿用宿主恢复边界', () => {
  const partial = xiajinPartial('<planning>提纲</planning><content>旅人走向码头</con');
  expect(partial).toBe('<thinking>提纲</thinking><正文>旅人走向码头');
  expect(parse(mergeContinuation(partial, xiajinPartial('<content>走向码头，等船。</content>' + tail))).story.narrative).toBe('旅人走向码头，等船。');
  const merged = mergeContinuation(partial, xiajinContinuation('<content>走向码头，等船。</content>' + choices + tail));
  expect(parse(merged, true).story).toMatchObject({ narrative: '旅人走向码头，等船。', actionOptions: ['观察丨看海', '行动丨下船', '休息丨停留'] });
  expect(parse('<content>靠岸。</con' + tail).story.narrative).toBe('靠岸。');
  expect(parse('<正文><content>靠岸。</content></正文>' + tail).story.narrative).toBe('靠岸。');
  expect(parse('<content>靠岸。<状态栏>不完整</content>' + tail).story.narrative).toBe('靠岸。');
  expect(parse('<content>靠岸。</content><suggestions>不完整' + tail).story.narrative).toBe('靠岸。');
  expect(() => parse('<content>没有回执</content>')).toThrow();
  expect(() => parse('<content>未闭合' + tail, false, false)).toThrow();
  expect(presetResponseText('other', '<content>原样</content>')).toBe('<content>原样</content>');
});

it('普通正文断点使用可续写的原生开头，宿主摘要与规划中的字面标签保留原值', () => {
  expect(xiajinPartial('船还没有靠岸')).toBe('<正文>船还没有靠岸');
  expect(xiajinPartial('<planning>场景</planning>未写完')).toBe('<thinking>场景</thinking><正文>未写完');
  expect(xiajinPartial('{"protocol":"example"}')).toBe('{"protocol":"example"}');
  const native = '<短期记忆>举例<content>。</短期记忆><变量规划>[{"example":"<状态栏>示例</状态栏>"}]</变量规划>';
  const example = '<content>靠岸。</content>' + native;
  expect(presetResponseText(manifest.id, example)).toBe('<正文>靠岸。</正文>' + native);
  expect(xiajinStatus(example)).toBe('');
  const stream = new StoryStream(presetStreamTags(manifest.id));
  stream.push('<content>票价 3 <');
  expect(stream.push(' 5 元。</content>')).toBe('票价 3 < 5 元。');
});

it('续写重开 content 后复述上一句时，临时阅读与正式拼接只显示一次', () => {
  const partial = xiajinPartial('<content>书信已经寄出。');
  const addition = '<content>书信已经寄出。船到港了。</content>' + choices + tail;
  const tags = presetStreamTags(manifest.id)!;
  const preview = tags.continuationPreview!(partial);
  const stream = new StoryStream(tags);
  stream.push(partial);
  for (const delta of addition) {
    const shown = stream.push(preview.push(delta));
    expect(shown).not.toContain('寄出。书信');
  }
  const expected = parse(mergeContinuation(partial, xiajinContinuation(addition)), true);
  expect(expected.story.narrative).toBe('书信已经寄出。船到港了。');
  expect(stream.push('')).toBe(expected.story.narrative);
  expect(expected.story.actionOptions).toHaveLength(3);
});

it('普通多段重复句不参与续写去重，临时提纲和状态栏不进正文', () => {
  const text = '钟响了四次。\n钟响了四次。';
  const raw = '<planning>公开标签</planning><content>' + text + '<状态栏>栏</状态栏></content>' + tail;
  const stream = new StoryStream(presetStreamTags(manifest.id));
  expect(stream.push(raw)).toBe(text);
  expect(parse(raw)).toMatchObject({ planning: '公开标签', story: { narrative: text } });
});

it.each(['票价 3 < 5 元。', '潮高 6 > 5 米。', '旧价3<5，新价8>6。'])('无标签正文保留比较符 %s', text => {
  const stream = new StoryStream(presetStreamTags(manifest.id));
  let seen = '';
  for (const delta of text + tail) seen = stream.push(delta);
  expect(seen).toBe(text);
  expect(parse(text + tail).story.narrative).toBe(text);
  expect(xiajinPartial(text)).toBe('<正文>' + text);
  expect(presetResponseText(manifest.id, '<unknown>' + text + tail)).toBe('<unknown>' + text + tail);
});

const suggestions = '<suggestions>\n1. 看海\n2. 下船\n3. 等人\n</suggestions>';
const response = '<content>船靠岸了。</content>\n' + suggestions + '\n' + tail;
const nativeActions = '<行动选项>原生一\n原生二\n原生三</行动选项>';

it.each([
  ['planning', '格式示例为“<行动选项>”。'],
  ['planning', '格式示例为“<行动选项>示例</行动选项>”。'],
  ['thinking', '引用<行动选项>。'],
])('P2-01 %s 内的 %s 不占用正式行动选项', (tag, example) => {
  const result = parse('<' + tag + '>' + example + '</' + tag + '>\n' + response, true);
  expect(result.planning).toBe(example);
  expect(result.story.actionOptions).toEqual(['看海', '下船', '等人']);
});

it('P2-01 状态栏里的标签示例不会截断辅助块或抢占建议', () => {
  const raw = '<状态栏>示例<行动选项>占位</行动选项>保密</状态栏>' + response;
  expect(parse(raw, true).story).toMatchObject({ narrative: '船靠岸了。', actionOptions: ['看海', '下船', '等人'] });
});

it('P2-01 正式原生列表优先，关闭时仅移除正式列表', () => {
  const example = '引用<行动选项>，或<行动选项>示例</行动选项>。';
  const raw = '<planning>' + example + '</planning>' + response + nativeActions;
  expect(parse(raw, true).story.actionOptions).toEqual(['原生一', '原生二', '原生三']);
  expect(presetResponseText(manifest.id, raw, true).split('</变量规划>')[1]).toBe(nativeActions);
  const disabled = parse(raw, false);
  expect(disabled.planning).toBe(example);
  expect(disabled.story.actionOptions).toBeUndefined();
  expect(presetResponseText(manifest.id, raw, false).trimEnd()).toMatch(/<\/变量规划>$/);
});

it('P2-01 正常建议照常转换，缺摘要或中断的原生列表仍交给宿主校验', () => {
  expect(parse(response, true).story.actionOptions).toEqual(['看海', '下船', '等人']);
  expect(() => parse('<content>靠岸。</content>' + suggestions, true)).toThrow();
  const unfinished = response + '<行动选项>未完';
  expect(presetResponseText(manifest.id, unfinished, true)).toMatch(/<行动选项>未完$/);
  expect(() => parse(unfinished, true, false)).toThrow();
});

const lesson = '黑板上写着 A<B，老师继续讲课。';
const lessonTail = '<短期记忆>老师正在讲课。</短期记忆><变量规划>[]</变量规划>';
it.each([
  ['整段', [lesson]],
  ['小于号后分块', ['黑板上写着 A<', 'B，老师继续讲课。']],
  ['字母后分块', ['黑板上写着 A<B', '，老师继续讲课。']],
  ['等号和大于号', ['A<', '=B，A', '>B。']],
  ['同一句内多个比较', ['A<', 'B、A', '>B、A<=B。']],
  ['数字', ['3<', '5，6 > 5。']],
  ['紧跟正文闭合', ['A<B']],
] as const)('P2-02 %s，完整解析与分块预览一致', (_, chunks) => {
  const raw = '<content>' + chunks.join('') + '</content>' + lessonTail;
  const narrative = parse(raw).story.narrative;
  expect(narrative).toBe(chunks.join(''));
  const stream = new StoryStream(presetStreamTags(manifest.id));
  const deltas = chunks.length === 1 ? [raw] : ['<content>', ...chunks, '</con', 'tent>', lessonTail];
  let previous = '';
  for (const delta of deltas) {
    const shown = stream.push(delta);
    expect(shown.startsWith(previous) && narrative.startsWith(shown)).toBe(true);
    previous = shown;
  }
  expect(previous).toBe(narrative);
  expect(stream.push('尾部不可见')).toBe(narrative);
});

it('P2-02 比较后逐字送入真实辅助标签，正文不闪回、不重复、不泄漏', () => {
  const raw = '<planning>提纲</planning><content>A<B<状态栏>隐藏</状态栏>继续。</content>' + suggestions + lessonTail;
  const expected = parse(raw, true).story.narrative;
  expect(expected).toBe('A<B继续。');
  const stream = new StoryStream(presetStreamTags(manifest.id));
  let previous = '';
  for (const char of raw) {
    const shown = stream.push(char);
    expect(shown.startsWith(previous) && expected.startsWith(shown)).toBe(true);
    previous = shown;
  }
  expect(stream.planning).toBe('提纲');
  expect(previous).toBe(expected);
});

it('P2-02 后续正文无需等到闭合标签才显示，跨块思考和宿主字段保持隔离', () => {
  const stream = new StoryStream(presetStreamTags(manifest.id));
  stream.push('<thin');
  stream.push('king>隐藏</thinking><content>黑板上写着 A<B');
  expect(stream.push('，老师继续讲课。')).toBe(lesson);
  expect(stream.push('</con')).toBe(lesson);
  expect(stream.push('tent><短期')).toBe(lesson);
  expect(stream.push('记忆>不可见</短期记忆><变量规划>[]</变量规划>')).toBe(lesson);
});

it('P2-02 比较符后遇到残缺正文闭合时不展示半个标签', () => {
  const raw = '<content>A<B</con' + lessonTail;
  const expected = parse(raw).story.narrative;
  expect(expected).toBe('A<B');
  const stream = new StoryStream(presetStreamTags(manifest.id));
  stream.push('<content>A<B</con');
  expect(stream.push(lessonTail)).toBe(expected);
});

it.each([
  '黑板上写着 A<B<C', 'A<C', 'A<B<C', 'A<CO', 'A<CON', 'A<C 且 B>D', '3<5<8',
  '已知 A<B 且 C>D，求解。', 'A<B 且 C>D', 'A<B && C>D', 'A<=B 且 C>=D',
  'A<B，C>D', 'A < B 且 C > D', '3<5，8>6', 'left<right and total>limit',
])('R2 正式正文与流式比较表达式 %s', text => {
  const body = '<content>' + text + '</content>';
  const raw = body + lessonTail;
  expect(parse(raw).story.narrative).toBe(text);
  const whole = new StoryStream(presetStreamTags(manifest.id));
  expect(whole.push(raw)).toBe(text);
  expect(xiajinContinuation(body)).toBe('<正文>' + text + '</正文>');
  expect(xiajinPartial('<content>' + text)).toBe('<正文>' + text);
  expect(xiajinPartial(text)).toBe('<正文>' + text);
  expect(parse(text + lessonTail).story.narrative).toBe(text);
  for (const chunks of [raw.split(/(?=[<>])|(?<=[<>])/), [...raw]]) {
    const stream = new StoryStream(presetStreamTags(manifest.id));
    let prior = '';
    for (const chunk of chunks) {
      const shown = stream.push(chunk);
      expect(shown.startsWith(prior) && text.startsWith(shown)).toBe(true);
      prior = shown;
    }
    expect(prior).toBe(text);
  }
});

it.each(['planning', 'thinking'])('R2 比较与辅助标签相邻，%s 和建议保持隔离', tag => {
  const raw = '<' + tag + '>提纲 A<C</' + tag + '><content>A<B<C<状态栏>不展示</状态栏>'
    + '，X<Y && Z>W。</content>' + suggestions + lessonTail;
  const expected = 'A<B<C，X<Y && Z>W。';
  expect(parse(raw, true)).toMatchObject({
    planning: '提纲 A<C',
    story: { narrative: expected, summary: '老师正在讲课。', variableGuide: [], actionOptions: ['看海', '下船', '等人'] },
  });
  const stream = new StoryStream(presetStreamTags(manifest.id));
  for (const char of raw) expect(expected.startsWith(stream.push(char))).toBe(true);
  expect(stream.push('不可见')).toBe(expected);
});

it.each(['</c', '</con', '</conten', '</content'])('R2 真实残缺闭合 %s 不误删比较项', close => {
  const input = '<content>A<CO' + close;
  expect(xiajinPartial(input)).toBe('<正文>A<CO');
  expect(xiajinContinuation(input)).toBe('<正文>A<CO');
  expect(parse(input + lessonTail).story.narrative).toBe('A<CO');
  const stream = new StoryStream(presetStreamTags(manifest.id));
  for (const char of input + lessonTail) stream.push(char);
  expect(stream.push('')).toBe('A<CO');
});
