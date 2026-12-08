import { expect, it } from 'vitest';
import { composePrompt } from '../prompts/composer';
import { formatTailMessage } from '../prompts/formatTail';
import { parseStoryEnvelope } from '../services/validation/aiOutputs';
import { parseVariableText } from '../parsers/variableText';
import { parseVariableResponse } from '../parsers/variableText/response';
import { storyActionOptionRange } from '../domain/storyContent';
import { defaultSettings } from '../ui/settings/model';
import { stageContext } from './fixtures/eventStages';
import { buildCreationState, newCreation } from '../ui/creation/model';

// 最终格式提醒：紧贴生成点重复输出骨架，降低长上下文末端掉格式的概率。
// 骨架会被模型照抄，所以下面同时用正式解析器验证"模板自身是合法形状"。
const regular = () => {
  const a = stageContext();
  a.draft.turnKind = 'regular';
  a.draft.story!.turnKind = 'regular';
  return a;
};
const slice = (text: string, from: string, to: string) =>
  text.slice(text.indexOf(from), text.indexOf(to) + to.length);

it('正文阶段：提醒并入确认历史后的收尾 user 消息，含骨架与最低字数', async () => {
  const a = regular();
  const settings = defaultSettings();
  const prompt = await composePrompt({ stage: 'story', mode: 'regular', state: a.state, draft: a.draft, userInput: '继续', settings, cotAllowed: true });
  const last = prompt.messages.at(-1)!;
  expect(last.role).toBe('user');
  expect(last.content).toContain('【最终格式提醒】');
  expect(last.content).toContain('<变量规划>[]</变量规划>');
  expect(last.content).toContain(`不少于 ${settings.prompts.minNarrativeChars} 字`);
  expect(last.content).toContain('<行动选项>');
  expect(last.content).toContain('请按已确认的本阶段协议生成当前回合。');
  // 确认历史仍然在提醒之前；GAME_CONTEXT 消息保持原样可被程序解析。
  expect(prompt.messages.at(-2)!.role).toBe('assistant');
  const context = prompt.messages.find((m) => m.content.startsWith('<GAME_CONTEXT>'))!;
  expect(context.content.endsWith('</GAME_CONTEXT>')).toBe(true);
});

it('正文阶段关闭行动选项与确认历史时：提醒是末尾独立 user 消息且声明不要行动选项块', async () => {
  const a = regular();
  const settings = defaultSettings();
  settings.prompts.actionOptions = false;
  const prompt = await composePrompt({ stage: 'story', mode: 'regular', state: a.state, draft: a.draft, userInput: '继续', settings, cotAllowed: false });
  const last = prompt.messages.at(-1)!;
  expect(last.role).toBe('user');
  expect(last.content).toContain('【最终格式提醒】');
  expect(last.content).toContain('不要输出<行动选项>块');
  expect(last.content).not.toContain('请按已确认');
  expect(prompt.messages.at(-2)!.content.startsWith('<GAME_CONTEXT>')).toBe(true);
});

it('变量与世界阶段：末尾分别是三区块骨架与五数组空形状提醒', async () => {
  const a = regular();
  const variables = await composePrompt({ stage: 'variables', mode: 'regular', state: a.state, draft: a.draft, userInput: '继续', settings: defaultSettings() });
  const variablesTail = variables.messages.at(-1)!;
  expect(variablesTail.role).toBe('user');
  expect(variablesTail.content).toContain('<说明>');
  expect(variablesTail.content).toContain('</命令>');
  const world = await composePrompt({ stage: 'world', mode: 'regular', state: a.state, draft: a.draft, userInput: '继续', settings: defaultSettings() });
  const worldTail = world.messages.at(-1)!;
  expect(worldTail.role).toBe('user');
  expect(worldTail.content).toContain('{"worldCommands":[],"taskCommands":[],"eventCommands":[],"visibleHooks":[],"unresolved":[]}');
  expect(worldTail.content).not.toContain('<正文>');
});

it('正文模板把说明放在骨架外，填入各区内容后可直接解析', () => {
  const settings = defaultSettings();
  settings.prompts.minNarrativeChars = 5;
  const tail = formatTailMessage('story', { ...settings.prompts })!;
  const skeleton = slice(tail, '<thinking>', '</行动选项>');
  expect(skeleton).toBe('<thinking></thinking>\n<正文></正文>\n<短期记忆></短期记忆>\n<变量规划>[]</变量规划>\n<行动选项>\n</行动选项>');
  const { min, max } = storyActionOptionRange;
  expect(tail.slice(tail.indexOf('</行动选项>') + '</行动选项>'.length))
    .toContain(`行动选项写 ${min}～${max} 行，每行一条短行动。`);
  const filled = skeleton
    .replace('<正文></正文>', '<正文>一路继续走到街尽头</正文>')
    .replace('<短期记忆></短期记忆>', '<短期记忆>已走到街尽头。</短期记忆>')
    .replace('<行动选项>\n</行动选项>', '<行动选项>查看周围\n继续交谈\n离开房间</行动选项>');
  expect(parseStoryEnvelope(filled, 'regular', settings)).toMatchObject({
    planning: '',
    story: { narrative: '一路继续走到街尽头', variableGuide: [], actionOptions: ['查看周围', '继续交谈', '离开房间'] },
  });
  const noThinking = filled.slice(filled.indexOf('<正文>'));
  expect(parseStoryEnvelope(noThinking, 'regular', settings).story.narrative).toBe('一路继续走到街尽头');
});

it.each([true, false])('待定开局的骨架须填写真实时间，变量阶段开启=%s', async useVariableStage => {
  const settings = defaultSettings();
  settings.runtime.useVariableStage = useVariableStage;
  settings.prompts.actionOptions = false;
  const state = buildCreationState({ ...newCreation(), person: { name: '林舟', age: '30', gender: '女性', appearance: '', personality: '' }, profession: '教师' }, settings);
  const prompt = await composePrompt({ stage: 'story', mode: 'opening', state, userInput: '', settings });
  const tail = prompt.messages.at(-1)!.content;
  expect(tail).toContain(useVariableStage ? '开局时间只作参考' : '<变量规划>必填');
  const skeleton = slice(tail, '<thinking>', '</变量规划>')
    .replace('<正文></正文>', '<正文>林舟走到站台。</正文>').replace('<短期记忆></短期记忆>', '<短期记忆>林舟到站。</短期记忆>');
  expect(skeleton).toContain('[{"group":"time","subjectHint":"time:opening","observedFact":{"startAt":"","endAt":""}}]');
  const parse = (s: string) => parseStoryEnvelope(s, 'opening', settings, 1, true, true);
  const unfilled = parse(skeleton);
  expect(unfilled.story.narrative).toBe('林舟走到站台。');
  expect(unfilled.notes.join(' ')).toMatch(useVariableStage
    ? /交由变量阶段确立.*开局时间未填写/
    : /结算前需确立开局时间.*开局时间未填写.*opening_missing/);
  const filled = skeleton.replace('"startAt":""', '"startAt":"2015-06-01T08:00:00+08:00"').replace('"endAt":""', '"endAt":"2015-06-01T08:03:00+08:00"');
  expect(parse(filled).story.variableGuide[0]).toMatchObject({ group: 'time', subjectHint: 'time:opening' });
});

it('变量模板可被严格解析：无变化骨架经正式解析返回 0 条命令', () => {
  const tail = formatTailMessage('variables', { actionOptions: true, minNarrativeChars: 1500 })!;
  expect(tail).toContain('按下列顺序各一次，均须闭合，块外勿加文字或围栏');
  expect(tail).toContain('set/add/push/delete，每行一条，不夹杂文字');
  expect(tail.endsWith('命令块闭合后立即结束。')).toBe(true);
  const skeleton = slice(tail, '<thinking>', '</命令>');
  const response = parseVariableResponse(skeleton);
  expect(response.ok).toBe(true);
  if (response.ok) {
    expect(response.value.analysis).toBe('分析');
    expect(response.value.description).toBe('变化及未处理事项');
  }
  const commands = parseVariableText(skeleton);
  expect(commands.ok).toBe(true);
  if (commands.ok) expect(commands.value).toEqual([]);
});

it('世界模板空形状是严格 JSON 且五数组齐全', () => {
  const tail = formatTailMessage('world', { actionOptions: true, minNarrativeChars: 1500 })!;
  const shape = tail.split('\n').find((line) => line.startsWith('{'))!;
  const parsed = JSON.parse(shape) as Record<string, unknown>;
  expect(Object.keys(parsed).sort()).toEqual(['eventCommands', 'taskCommands', 'unresolved', 'visibleHooks', 'worldCommands']);
  for (const value of Object.values(parsed)) expect(value).toEqual([]);
});

it('记忆阶段无格式提醒；提醒文本不含未替换占位符', () => {
  expect(formatTailMessage('memory', { actionOptions: true, minNarrativeChars: 1500 })).toBeUndefined();
  for (const stage of ['story', 'variables', 'world'] as const) {
    const text = formatTailMessage(stage, { actionOptions: true, minNarrativeChars: 1500 })!;
    expect(/\{\{[^{}]*\}\}/.test(text)).toBe(false);
  }
});
