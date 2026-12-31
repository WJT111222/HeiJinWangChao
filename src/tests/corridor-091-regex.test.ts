import { createHash } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import previous from '../presets/corridor/manifest.json';
import latest from '../presets/corridor/manifest-091-3.json';
import readingRules from '../presets/corridor/reading-rules-091-3.json';
import raw from '../presets/corridor/v0.91_3.json?raw';
import { applyCorridorRules, corridorReadingText, corridorRules } from '../presets/corridor/regex';
import { historyForSending } from '../presets/history';
import { resolveStoryPreset } from '../presets/library';
import type { AiMessage } from '../services/ai/protocols';
import { presetReadingPosition, presetReadingSections } from '../ui/game/presetPresentation';

type Rules = ReturnType<typeof corridorRules>;
const extensions = JSON.parse(raw).extensions as {
  regex_scripts: Rules;
  SPreset: { RegexBinding: { regexes: Rules } };
};
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
// Keep author templates out of test failures, including those larger than 100 KB.
const signatures = (rules: Rules) => rules.map(r => [r.scriptName, r.disabled, r.placement,
  r.promptOnly, r.markdownOnly, r.minDepth, r.maxDepth, sha(r.findRegex), sha(r.replaceString)]);
const load = () => resolveStoryPreset({ definition: latest });

it('0.91_3 按原件顺序取 16 条原生规则，非空列表即使全部停用也不合并旧绑定', async () => {
  const preset = await load();
  const native = corridorRules(preset);
  expect(native.length).toBe(16);
  expect(native.filter(r => !r.disabled).length).toBe(13);
  expect(signatures(native)).toEqual(signatures(extensions.regex_scripts));
  expect(signatures(readingRules)).toEqual(signatures([0, 2, 4, 5].map(i => extensions.regex_scripts[i])));
  expect(native.filter(r => r.disabled).map(r => r.scriptName)).toEqual([
    '防思维链抢格式', '用户输入规范', '隐藏用户发言(重复上楼剧情开这个)',
  ]);
  const user = '合成玩家发言';
  expect(applyCorridorRules(user, native, 'user', 'prompt', 2)).toBe(user);
  const copy = structuredClone(preset);
  const ext = copy.data.extensions!;
  ext.regex_scripts = ext.regex_scripts!.map(r => ({ ...r, disabled: true }));
  expect(corridorRules(copy).map(r => r.disabled)).toEqual(Array(16).fill(true));
  expect(applyCorridorRules(user, corridorRules(copy), 'user', 'prompt', 2)).toBe(user);

  for (const missing of [false, true]) {
    if (missing) delete ext.regex_scripts;
    else ext.regex_scripts = [];
    const fallback = corridorRules(copy);
    expect(fallback.length).toBe(20);
    expect(signatures(fallback)).toEqual(signatures(extensions.SPreset.RegexBinding.regexes));
    expect(applyCorridorRules(user, fallback, 'user', 'prompt', 2)).toBe('');
  }
  delete ext.SPreset;
  expect(corridorRules(copy).length).toBe(0);
  expect(corridorRules(preset).length).toBe(16);
});

it('历史从当前行动反向计深，10 楼留正文、11 楼留摘要，角色与存储副本各自独立', async () => {
  const preset = await load();
  const history: AiMessage[] = Array.from({ length: 13 }, (_, i) => ({ role: 'assistant', content: '正文' + i }));
  const literal = '`<think>样例</think>`<action>旧选项</action>';
  history[0] = { role: 'user', content: literal };
  history[1].content = '上一页<action>上一项</action>';
  history[2].content = '新一页<thinking>规划</thinking><action>下一项</action>';
  history[3] = { role: 'system', content: literal };
  history[11].content = literal;
  history[12] = { role: 'user', content: literal };
  const saved = structuredClone(history);
  const summaries = new Map([[1, '远期'], [2, '近期']]);
  const sent = historyForSending(history, preset, summaries);
  expect(sent[1].content).toBe('<summary>\n远期\n</summary>');
  expect(sent[2].content).toBe('<now_plot>新一页</now_plot>\n');
  expect(sent[11].content).toBe('`<\u200bthink>样例<\u200b/think>`');
  for (const index of [0, 3, 12]) expect(sent[index]).toEqual(saved[index]);
  expect(history).toEqual(saved);
  expect(historyForSending(history, preset, summaries)).toEqual(sent);
});

it('行内标签先保护再清理，阅读、历史、阅读位置按各自版本投影', async () => {
  const code = '`<review>示例</review>`';
  const protectedCode = '`<\u200breview>示例<\u200b/review>`';
  const text = '<review>草稿</review>\n' + code + '靠岸';
  const expected = protectedCode + '靠岸';
  const rules = corridorRules(await load());
  expect(rules[0].scriptName).toBe('保护行内代码里的标签');
  for (const surface of ['prompt', 'display'] as const) {
    expect(applyCorridorRules(text, rules, 'assistant', surface, 10)).toBe(expected);
    expect(applyCorridorRules(text, rules, 'user', surface, 10)).toBe(text);
  }
  expect(corridorReadingText(text, 0, latest.id)).toBe(expected);
  expect(presetReadingSections(latest.id, text)).toEqual([{ kind: 'text', value: expected }]);
  expect(presetReadingPosition(latest.id, text, text.indexOf('靠岸'))).toEqual({ paragraph: 0, index: protectedCode.length });
  expect(corridorReadingText(text, 0, previous.id)).toBe('``靠岸');
  expect(corridorReadingText(text, 0)).toBe('``靠岸');
  expect(presetReadingSections(undefined, text)).toEqual([{ kind: 'text', value: text }]);
});

it('保留原件显示与发送的深度边界，王朝阅读正文不套用酒馆的交互模板', async () => {
  const rules = corridorRules(await load());
  const prompt = (text: string, depth: number) => applyCorridorRules(text, rules, 'assistant', 'prompt', depth);
  const display = (text: string, depth: number) => applyCorridorRules(text, rules, 'assistant', 'display', depth);
  for (const [index, clock] of [[7, '1982-01-02T08:30'], [8, '早晨']] as const) {
    const head = '<scene_time>' + clock + '|海港|晴|微风</scene_time>';
    const source = extensions.regex_scripts[index];
    const expected = head.replace(new RegExp(source.findRegex), source.replaceString);
    expect(sha(expected)).not.toBe(sha(head));
    expect(sha(display(head, 3))).toBe(sha(expected));
    expect(display(head, 4)).toBe(head);
    expect(prompt(head, 3)).toBe(head);
  }
  const text = '一丝风<review>附注</review>';
  for (const [depth, expected] of [[30, '风'], [31, '一丝风'], [100, '一丝风'], [101, text]] as const) {
    expect(prompt(text, depth)).toBe(expected);
    expect(corridorReadingText(text, depth, latest.id)).toBe(expected);
  }
  const action = '甲<action>候选</action>乙';
  expect(prompt(action, 100)).toBe('甲乙');
  expect(applyCorridorRules(action, corridorRules(await resolveStoryPreset({ definition: previous })),
    'assistant', 'prompt', 100, previous.id)).toBe(action);
  expect(prompt(action, 101)).toBe(action);
  expect(display(action, 0)).toBe(action);
  const note = '<summary>摘要测试</summary>';
  expect(display(note, 100)).toBe('<details><summary>摘要</summary>\n摘要测试\n</details>');
  expect(display(note, 101)).toBe(note);
  expect(corridorReadingText('纯正文', 0, latest.id)).toBe('纯正文');
});

it('新版停用防思维链抢格式，保留查看规则，通用正文美化匹配新版占位符模板', async () => {
  const old = corridorRules(await resolveStoryPreset({ definition: previous }));
  const current = corridorRules(await load());
  const thinking = '<draft>草稿</draft>保留';
  const body = '<now_plot>甲<div data-bbi-slot=""></div>乙<div data-bbi-slot=""></div>丙</now_plot>';
  // Hashes from applying just the respective original JSON expressions and replacements to these two samples.
  for (const [rules, active, thoughtHash, bodyHash] of [
    [old, true, '71f6c6bba019480576644c39b1d261e7fbbc3ec473afd5847aee4cf5abcd924d',
      'e533b605f2451f4e0ecb5bf45594bc943070fca336c489d299b885cbb9583465'],
    [current, false, '6e34a241fce7b9aa3e4461e77ffa7e6a724c882065d26cca15427456d4c80c74',
      '0efa108d9d1cd844d7c88da97d8a7845d62b6d17c481269d57f889340667c45c'],
  ] as const) {
    const chain = rules.filter(r => r.scriptName === '防思维链抢格式' || r.scriptName === '思维链查看');
    expect(chain.map(r => !r.disabled)).toEqual([active, true]);
    expect(sha(applyCorridorRules(thinking, chain, 'assistant', 'display', 10))).toBe(thoughtHash);
    expect(applyCorridorRules(thinking, chain, 'assistant', 'display', 11)).toBe(thinking);
    for (const role of ['user', 'assistant'] as const) {
      expect(sha(applyCorridorRules(body, rules, role, 'display', 10))).toBe(bodyHash);
      expect(applyCorridorRules(body, rules, role, 'display', 11)).toBe(body);
      expect(applyCorridorRules(body, rules, role, 'prompt', 0)).toBe(body);
    }
  }
  expect(corridorReadingText(thinking, 0, latest.id)).toBe('保留');
  expect(corridorReadingText(thinking, 0, previous.id)).toBe('<draft草稿</draft>保留');
});

it('旧浏览器不支持正则后顾时，行内标签及正文思考清理与原生规则结果一致', async () => {
  const rules = corridorRules(await load()).slice(0, 2);
  const old = corridorRules(await resolveStoryPreset({ definition: previous }))[0];
  const cases = [
    ['甲`<draft>内</draft>``<Z/>` 甲`<中文>`', '甲`<\u200bdraft>内<\u200b/draft>``<\u200bZ/>` 甲`<中文>`'],
    ['`<_x>` <a>\n`<a>`', '`<\u200b_x>` <a>\n`<\u200ba>`'],
    ['甲`<draft>\n</draft>`', '甲`<draft>\n</draft>`'],
    ['旧片段</thinking>续片</THINKING>正文', '正文'],
    ['甲<thinking x="1">试</thinking>续片</thinking>乙', '甲乙'],
    ['A<!--charThink note-->B<!--jp:note-->C', 'ABC'],
    ['甲<!--普通-->乙<thinking>末段', '甲<!--普通-->乙<thinking>末段'],
  ];
  const project = () => cases.map(([input]) => applyCorridorRules(input, rules, 'assistant', 'prompt', 10));
  const expected = cases.map(([, output]) => output);
  expect(project()).toEqual(expected);
  const rejected = new Set<string>();
  const original = RegExp;
  vi.stubGlobal('RegExp', new Proxy(original, {
    construct(target, args) {
      if (String(args[0]).includes('(?<=')) {
        rejected.add(String(args[0]));
        throw new SyntaxError('Unsupported lookbehind');
      }
      return Reflect.construct(target, args);
    },
  }));
  try {
    const result = project();
    expect(rejected.size).toBe(2);
    expect(result).toEqual(expected);
    expect(applyCorridorRules(cases[3][0], [old], 'assistant', 'prompt', 10)).toBe(cases[3][1]);
    const custom = { ...rules[1], findRegex: '/(?<=abc)xyz/g' };
    expect(applyCorridorRules(cases[3][0], [custom], 'assistant', 'prompt', 10)).toBe(cases[3][0]);
  } finally { vi.unstubAllGlobals(); }
});
