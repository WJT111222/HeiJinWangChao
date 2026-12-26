import { safeFailureDiagnostic } from '../services/ai/failureDiagnostic';
import { describe, expect, it } from 'vitest';
import { parseStoryEnvelope } from '../services/validation/aiOutputs';
import { splitStoryEnvelope } from '../services/validation/storyEnvelopeRecovery';
import { defaultSettings } from '../ui/settings/model';
import { AiError } from '../services/ai/errors';
import { inlineRecoveryOutput, inlineRecoveryNarrative, inlineRecoveryTransition, missingNarrativeOpenOutput, recoveryNarrative, recoveryPlanning, recoveryTail, thinkingFormatExample, thinkingNonemptyExample, thinkingSelfReferences } from './fixtures/storyRecovery';
import { playerActions, playerGuide, playerNarrative, playerPreface, playerSummary, playerUnclosedReply } from './fixtures/storyUnclosedPlayerReply';

const narrative = '【旁白】雨停了，街边的灯亮起来。\n【吴思源】今晚把账本再看一遍。\n【旁白】两人拿起手机，继续核对生活费用。';
const tail = '<短期记忆>两人一起核对本周生活费。</短期记忆><变量规划>[]</变量规划>';
const choices = '<行动选项>继续讨论\n准备晚饭\n查看课表</行动选项>';
const plan = '<thinking>维持已有场景，不代玩家做重大选择。</thinking>';
const steps = Array.from({ length: 16 }, (_, i) => `Step ${i}｜本轮第${i}项创作方向\n- 根据现有世界事实保持人物连续性。`).join('\n\n');
const preface = `${steps}\n\n现在按照这些规划写正文，保证层次完整。\n`;

function settings(actions: boolean) {
  const value = defaultSettings(); value.prompts.minNarrativeChars = 10; value.prompts.actionOptions = actions;
  return value;
}
function fails(raw: string, actions = true, completeTransport?: boolean) {
  try { parseStoryEnvelope(raw, 'regular', settings(actions), undefined, completeTransport); }
  catch (error) { expect(error).toBeInstanceOf(AiError); return error as AiError; }
  throw Error('预期正文结构不应通过');
}

describe('Story optional project planning, without relaxing mandatory payloads', () => {
  it('复审同行双旁白：忽略元指令中的标签，仅恢复句末后的实际小说，1500字门槛不变', () => {
    const raw = inlineRecoveryOutput(), config = settings(true); config.prompts.minNarrativeChars = 1500;
    expect(Array.from(inlineRecoveryNarrative.replace(/\s/gu, '')).length).toBeGreaterThanOrEqual(1500);
    expect(raw).toContain('段落以【旁白】和【角色名】'); expect(raw).toContain('1500。【旁白】');
    const parsed = parseStoryEnvelope(raw, 'regular', config);
    expect(parsed.story.narrative).toBe(inlineRecoveryNarrative);
    expect(parsed.story.narrative).not.toContain('规划独有标记'); expect(parsed.story.narrative).not.toContain('段落以');
    expect(parsed.planning).toBe(''); expect(raw).not.toContain('<正文>');
  });
  it('同行短小说应在恢复后准确报告字数不足，而不是仍报缺正文或擅自补写', () => {
    const config = settings(true); config.prompts.minNarrativeChars = 1500;
    try { parseStoryEnvelope(inlineRecoveryOutput(recoveryNarrative), 'regular', config); throw new Error('must reject'); }
    catch (error) {
      expect(error).toBeInstanceOf(AiError);
      expect((error as AiError).details).toMatchObject({ storyRule: 'narrative_short', minimumCount: 1500,
        actualCount: Array.from(recoveryNarrative.replace(/\s/gu, '')).length });
    }
  });
  it('元指令引用旁白标签但小说另起独立行时，原路径完整保留', () => {
    const raw = `${recoveryPlanning}\n${inlineRecoveryTransition}\n${inlineRecoveryNarrative}\n${recoveryTail}`;
    const config = settings(true); config.prompts.minNarrativeChars = 1500;
    expect(parseStoryEnvelope(raw, 'regular', config).story.narrative).toBe(inlineRecoveryNarrative);
  });
  it('同行句末只认可明确句号，ASCII句号同样保留完整小说', () => {
    const raw = inlineRecoveryOutput(inlineRecoveryNarrative, inlineRecoveryTransition.replace(/。$/, '.'));
    expect(parseStoryEnvelope(raw, 'regular', settings(true)).story.narrative).toBe(inlineRecoveryNarrative);
  });
  it.each([
    ['guide_json', '<变量规划>{broken json}</变量规划>'],
    ['story_schema', '<变量规划>[{"group":"time","observedFact":42}]</变量规划>'],
  ])('同行恢复不绕过后续%s检查', (_rule, guide) => {
    const raw = inlineRecoveryOutput().replace(/<变量规划>[\s\S]*?<\/变量规划>/, guide);
    expect(parseStoryEnvelope(raw, 'regular', settings(true)).story.variableGuideRaw).toBe(guide.slice(6, -7));
  });
  it('同行恢复仍拒绝空摘要，保留单条行动', () => {
    expect(fails(inlineRecoveryOutput().replace(/<短期记忆>[\s\S]*?<\/短期记忆>/, '<短期记忆> </短期记忆>')).details)
      .toMatchObject({ storyRule: 'summary_empty' });
    expect(parseStoryEnvelope(inlineRecoveryOutput().replace(/<行动选项>[\s\S]*?<\/行动选项>/, '<行动选项>只有一项</行动选项>'), 'regular', settings(true)).story.actionOptions)
      .toEqual(['只有一项']);
  });
  it.each([
    ['多个同行候选', inlineRecoveryOutput('【旁白】候选甲。【旁白】候选乙。')],
    ['额外元指令句', inlineRecoveryOutput(inlineRecoveryNarrative, inlineRecoveryTransition + '请先输出额外分析。')],
    ['额外元指令分句', inlineRecoveryOutput(inlineRecoveryNarrative, inlineRecoveryTransition.replace('1500。', '1500，再输出内部预算。'))],
    ['重复转入句', inlineRecoveryOutput(inlineRecoveryNarrative, inlineRecoveryTransition + '\n现在按照这些规划写正文。')],
    ['只见说明中的旁白', `${recoveryPlanning}\n${inlineRecoveryTransition}不是小说。\n${recoveryTail}`],
    ['逗号不是句末边界', inlineRecoveryOutput(inlineRecoveryNarrative, inlineRecoveryTransition.replace(/。$/, '，'))],
    ['无效同行边界不能退到后面的独立行', inlineRecoveryOutput(inlineRecoveryNarrative, inlineRecoveryTransition.replace(/。$/, '，'))],
    ['额外转入指令出现在正文里', inlineRecoveryOutput(inlineRecoveryNarrative + '\n现在按照这些规划写正文，额外指令。')],
    ['无完整Step', inlineRecoveryOutput().replace('### Step 12｜', '### Step 13｜')],
    ['缺尾块', inlineRecoveryOutput().replace(/<短期记忆>[\s\S]*?<\/短期记忆>/, '')],
    ['畸形正文标签', inlineRecoveryOutput().replace('### Step 7｜', '<正文 invalid="x">\n### Step 7｜')],
    ['空小说', inlineRecoveryOutput('【旁白】 \n\t')],
    ['无Step的同行转入', inlineRecoveryTransition + inlineRecoveryNarrative + recoveryTail],
  ])('同行歧义/非法响应拒绝：%s', (_name, raw) => {
    expect(splitStoryEnvelope(raw, true).envelope).toBeUndefined();
    expect(fails(raw).code).toBe('invalid_output');
  });
  it.each(['opening', 'regular'] as const)('%s两种正式模式都接受有/无项目规划', mode => {
    for (const actions of [false, true]) {
      const suffix = tail + (actions ? choices : '');
      const noPlanning = parseStoryEnvelope(`<正文>${narrative}</正文>${suffix}`, mode, settings(actions));
      expect(noPlanning).toMatchObject({ planning: '', story: { turnKind: mode, narrative, summary: '两人一起核对本周生活费。', variableGuide: [] } });
      expect(noPlanning.story.actionOptions).toEqual(actions ? ['继续讨论', '准备晚饭', '查看课表'] : undefined);
      const withPlanning = parseStoryEnvelope(plan + `<正文>${narrative}</正文>` + suffix, mode, settings(actions));
      expect(withPlanning.planning).toContain('维持已有场景');
      expect(withPlanning.story).toEqual(noPlanning.story);
    }
  });

  it.each(['', '   \n  '])('空提纲与省略提纲得到相同的完整正文和选项：%j', whitespace => {
    const story = `<正文>${narrative}</正文>${tail}${choices}`;
    const parsed = parseStoryEnvelope(`<thinking>${whitespace}</thinking>${story}`, 'regular', settings(true));
    expect(parsed.planning).toBe('');
    expect(parsed).toEqual(parseStoryEnvelope(story, 'regular', settings(true)));
  });

  it('未闭合的规划可按段间边界恢复，嵌套与重复保留原诊断', () => {
    // 本轮返修（PR #150 审查第二节）：<thinking> 缺闭合但 <正文> 已出现属于边界明确的漏写，
    // 补回后规划归规划、小说归小说，不再整回合作废。
    {
      const recovered = parseStoryEnvelope(`<thinking>未闭合<正文>${narrative}</正文>${tail}${choices}`, 'regular', settings(true));
      expect(recovered.planning).toBe('未闭合'); expect(recovered.story.narrative).toBe(narrative);
    }
    expect(fails(`<正文>${narrative}<正文>重复</正文></正文>${tail}${choices}`).details)
      .toMatchObject({ storyRule: 'tag_nested', storyTag: '正文' });
  });

  it('正文及摘要必需，缺少规划或行动选项时不补写', () => {
    expect(fails(tail + choices).details).toMatchObject({ storyRule: 'tag_missing', storyTag: '正文' });
    expect(fails(`<正文>${narrative}</正文><变量规划>[]</变量规划>${choices}`).details)
      .toMatchObject({ storyRule: 'tag_missing', storyTag: '短期记忆' });
    expect(parseStoryEnvelope(`<正文>${narrative}</正文><短期记忆>已核对。</短期记忆>${choices}`, 'regular', settings(true)).story.variableGuideRaw).toBe('');
    expect(parseStoryEnvelope(`<正文>${narrative}</正文>${tail}`, 'regular', settings(true)).story.actionOptions).toEqual([]);
    expect(fails(`<正文>${narrative}</正文>${choices}${tail}`, false).details)
      .toMatchObject({ storyRule: 'tag_unexpected', storyTag: '行动选项' });
  });

  it('未标记的单一正文仅在明确旁白起点和完整后续结构时恢复，不修改原文', () => {
    const raw = `${narrative}\n${tail}\n${choices}`;
    const { envelope } = splitStoryEnvelope(raw, true);
    expect(envelope).toMatchObject({ blocks: { 正文: narrative, 短期记忆: '两人一起核对本周生活费。', 变量规划: '[]',
      行动选项: '继续讨论\n准备晚饭\n查看课表' }, storyEnvelope: ['missing_body_delimiters'] });
    const parsed = parseStoryEnvelope(raw, 'regular', settings(true));
    expect(parsed.planning).toBe('');
    expect(parsed.story.narrative).toBe(narrative);
    expect(raw.startsWith('【旁白】')).toBe(true);
  });

  it('真实掉格式形状：完整 Step 0–15 + 转入正文句 + 旁白小说 + 完整后续块，可无付费重试地恢复', () => {
    const raw = preface + narrative + '\n' + tail + '\n' + choices;
    const { envelope } = splitStoryEnvelope(raw, true);
    expect(envelope).toMatchObject({ blocks: { 正文: narrative }, storyEnvelope: ['missing_body_delimiters', 'untagged_preface'] });
    expect(JSON.stringify(envelope?.blocks)).not.toContain('Step 0');
    expect(JSON.stringify(envelope?.blocks)).not.toContain('现在按照这些规划写正文');
    const result = parseStoryEnvelope(raw, 'regular', settings(true));
    expect(result.planning).toBe('');
    expect(result.story.narrative).toBe(narrative);
    expect(result.story.actionOptions).toHaveLength(3);
  });

  it('已有完整封套不做恢复；有明确planning但漏正文标签时只包裹现成小说', () => {
    const tagged = plan + `<正文>${narrative}</正文>` + tail + choices;
    expect(splitStoryEnvelope(tagged, true).envelope?.storyEnvelope).toEqual([]);
    const raw = plan + '\n' + narrative + '\n' + tail + choices;
    expect(parseStoryEnvelope(raw, 'opening', settings(true))).toMatchObject({ planning: '维持已有场景，不代玩家做重大选择。', story: { narrative } });
  });

  it.each([
    ['断裂的Step前缀', steps.replace('Step 12｜', 'Step 13｜') + '\n现在按照这些规划写正文。\n' + narrative + tail + choices],
    ['没有明确转入正文语句', steps + '\n' + narrative + tail + choices],
    ['混入未知前言', '我随便先说点话。\n' + narrative + tail + choices],
    ['缺失摘要尾部', narrative + '<变量规划>[]</变量规划>' + choices],
    ['被截断的行动选项', narrative + tail + '<行动选项>等候'],
    ['有孤立正文闭合', narrative + '</正文>' + tail + choices],
    ['正文中含未闭合保留标签', narrative + '<thinking>坏标签' + tail + choices],
    ['多余顶层前缀', plan + '\n无依据的规划外文字\n' + narrative + tail + choices],
  ])('%s不能模糊猜测、补造或接受截断响应', (_case, raw) => {
    expect(splitStoryEnvelope(raw, true).envelope).toBeUndefined();
    expect(fails(raw).code).toBe('invalid_output');
  });

  it('恢复之后依然执行字数、JSON与 Schema 的全部正式规则', () => {
    expect(fails('【旁白】短。\n' + tail + choices).details).toMatchObject({ storyRule: 'narrative_short' });
    for (const guide of ['{坏JSON}', '[{"group":"time","observedFact":42}]']) {
      const raw = narrative + '<短期记忆>已核对。</短期记忆><变量规划>' + guide + '</变量规划>' + choices;
      expect(parseStoryEnvelope(raw, 'regular', settings(true)).story).toMatchObject({ narrative, variableGuideRaw: guide, variableGuide: [] });
    }
  });

  it.each(['step 9｜仍在规划', '### Step 9｜仍在规划', '**Step 9｜仍在规划**', '- Step 9：仍在规划'])('恢复正文中的规划标题 %s 必须拒绝，不能混入小说', heading => {
    const raw = preface + narrative + '\n' + heading + '\n- 内部创作预算。\n' + tail + choices;
    expect(splitStoryEnvelope(raw, true).envelope).toBeUndefined();
    expect(fails(raw).code).toBe('invalid_output');
  });

  it.each(['Step 16：额外步骤', '### Step 15｜重复步骤', '**Step 15｜重复步骤**'])('完整编号之外的 %s 不能因格式不同被悄然丢弃', heading => {
    const raw = steps + '\n' + heading + '\n现在按照这些规划写正文，保证层次完整。\n' + narrative + tail + choices;
    expect(splitStoryEnvelope(raw, true).envelope).toBeUndefined();
    expect(fails(raw).code).toBe('invalid_output');
  });

  it.each(['<thinking private="x">', '<正文 invalid="x">', '<THINKING>'])('无标签规划前缀中的畸形结构 %s 不能被恢复静默抹去', brokenTag => {
    const raw = preface.replace('Step 7｜', brokenTag + '\nStep 7｜') + narrative + tail + choices;
    expect(splitStoryEnvelope(raw, true).envelope).toBeUndefined();
    expect(fails(raw).code).toBe('invalid_output');
  });

  for (const inline of [false, true]) {
    it.each([
      '<正文?bad>', '<正文：>', '</正文?broken>', '<正文attr="x">', '<正文', '</正文',
      '<thinking?bad>', '<thinking：>', '</thinking?broken>', '<thinkingattr="x">', '<thinking', '</thinking',
      '<THINKING?broken>', '< think?bad>', '<think?bad>', '<正文!>',
      '<短期记忆?bad>', '</短期记忆：>', '<变量规划=bad>', '<行动选项.bad>', '<judge?bad>',
    ])(`${inline ? '同行' : '独立行'}恢复拒绝疑似保留标签残片 %s，不得随规划静默删除`, brokenTag => {
      const output = inline ? inlineRecoveryOutput() : preface + narrative + tail + choices;
      const raw = output.replace('Step 7｜', brokenTag + '\nStep 7｜');
      expect(raw).toContain(brokenTag);
      expect(splitStoryEnvelope(raw, true).envelope).toBeUndefined();
      expect(fails(raw).code).toBe('invalid_output');
      expect(raw).toContain(brokenTag);
    });
  }

  it.each(['。', '.', '：'])('完全相同的明确转正文句允许句末标点 %s', punctuation => {
    const raw = steps + '\n现在按照这些规划写正文' + punctuation + '\n' + narrative + tail + choices;
    expect(parseStoryEnvelope(raw, 'regular', settings(true)).story.narrative).toBe(narrative);
  });

  it.each(['### Step $n｜', '**Step $n：', 'Step $n:'])('完整0–15规划的明确标题格式 %s 不影响确定的正文边界', heading => {
    const formatted = steps.replace(/Step (\d+)｜/g, (_whole, n: string) => heading.replace('$n', n));
    const raw = formatted + '\n现在按照这些规划写正文。\n' + narrative + tail + choices;
    const result = parseStoryEnvelope(raw, 'regular', settings(true));
    expect(result.planning).toBe(''); expect(result.story.narrative).toBe(narrative);
    expect(result.story.summary).toBe('两人一起核对本周生活费。');
  });
});

// —— 漏写闭合标签的确定性补全（PR #150）：开标签已存在时的逐段补回与拒绝边界 ——
describe('Unclosed closing-tag repair keeps every boundary unambiguous', () => {
  const full = (withPlan = true) => `${withPlan ? plan : ''}<正文>${narrative}</正文>${tail}${choices}`;
  const drop = (raw: string, ...tags: string[]) => tags.reduce((value, tag) => value.replace(`</${tag}>`, ''), raw);
  const parsed = (raw: string) => parseStoryEnvelope(raw, 'regular', settings(true));
  const expectStory = (raw: string, planning: string) => {
    const result = parsed(raw);
    expect(result.planning).toBe(planning);
    expect(result.story.narrative).toBe(narrative);
    expect(result.story.summary).toBe('两人一起核对本周生活费。');
    expect(result.story.variableGuide).toEqual([]);
    expect(result.story.actionOptions).toEqual(['继续讨论', '准备晚饭', '查看课表']);
  };
  const planningText = '维持已有场景，不代玩家做重大选择。';

  it('标准完整输出：带项目规划与不带项目规划都照常解析', () => {
    expectStory(full(), planningText);
    expectStory(full(false), '');
  });
  it.each([
    ['只缺</正文>', drop(full(), '正文'), planningText],
    ['缺</thinking>', drop(full(), 'thinking'), planningText],
    ['缺</短期记忆>', drop(full(), '短期记忆'), planningText],
    ['启用行动选项时缺</变量规划>', drop(full(), '变量规划'), planningText],
    ['没有项目规划且缺</正文>', drop(full(false), '正文'), ''],
    ['连续两段缺闭合（正文+短期记忆）', drop(full(), '正文', '短期记忆'), planningText],
    ['连续三段缺闭合（thinking+正文+短期记忆）', drop(full(), 'thinking', '正文', '短期记忆'), planningText],
  ])('%s：下一段开标签已出现，补回后字段准确归位', (_name, raw, planning) => {
    expectStory(raw, planning);
  });
  it('最后一个必需区块缺闭合＝可能截断，仍拒绝：行动选项启用与否各自的末段', () => {
    expect(fails(drop(full(), '行动选项')).details).toMatchObject({ storyRule: 'tag_unclosed', storyTag: '行动选项' });
    const noChoices = `${plan}<正文>${narrative}</正文>${drop(tail, '变量规划')}`;
    expect(fails(noChoices, false).details).toMatchObject({ storyRule: 'tag_unclosed', storyTag: '变量规划' });
  });
  it('复审样例：损坏的</正文?broken>不能靠补一个正常闭合混入小说', () => {
    const raw = `<正文>\n【旁白】两人洗好碗。\n</正文?broken>\n${tail}`;
    expect(splitStoryEnvelope(raw, false).envelope).toBeUndefined();
    expect(fails(raw, false).details).toMatchObject({ storyRule: 'tag_unclosed', storyTag: '正文' });
  });
  it.each(['thinking', 'think', 'judge', '正文', '短期记忆', '变量规划', '行动选项'].flatMap(
    name => ['//', '\\', ':'].map(prefix => `<${prefix}${name}>`),
  ))('名称前的畸形分隔符 %s 不能被当作完全缺失的闭合标签', brokenTag => {
    const raw = drop(full(false), '正文').replace('<短期记忆>', `${brokenTag}\n<短期记忆>`);
    // All payloads otherwise satisfy the configured minimum; failure must be structural.
    expect(Array.from(narrative.replace(/\s/gu, '')).length).toBeGreaterThanOrEqual(settings(true).prompts.minNarrativeChars);
    expect(splitStoryEnvelope(raw, true).envelope).toBeUndefined();
    expect(fails(raw).details).toMatchObject({ storyRule: 'tag_unclosed', storyTag: '正文' });
    expect(raw).toContain(brokenTag);
  });
  it.each([
    ['开标签带参数 <正文?bad>', full().replace('<正文>', '<正文?bad><正文>')],
    ['损坏闭合 </正文?broken>', drop(full(), '正文').replace('<短期记忆>', '</正文?broken><短期记忆>')],
    ['全角冒号 <正文：>', drop(full(), '正文').replace('<短期记忆>', '<正文：><短期记忆>')],
    ['<thinking?bad>', `<thinking?bad>${drop(full(false), '正文')}`],
    ['<变量规划?bad>', drop(full(), '变量规划').replace('<行动选项>', '<变量规划?bad><行动选项>')],
    ['带空格的 < 正文 >', drop(full(), '正文').replace('<短期记忆>', '< 正文 ><短期记忆>')],
    ['非法后缀 <THINKING!>', `<THINKING!>x</THINKING>${drop(full(false), '正文')}`],
    ['残缺前缀 </正文（无右尖括号）', drop(full(), '正文').replace('<短期记忆>', '</正文\n<短期记忆>')],
  ])('畸形或疑似保留标签存在时一律不补：%s', (_name, raw) => {
    expect(splitStoryEnvelope(raw, true).envelope).toBeUndefined();
    expect(() => parsed(raw)).toThrow();
  });
  it('重复、乱序、嵌套照旧拒绝，不因补全改变结论', () => {
    expect(fails(full().replace(narrative, `${narrative}<正文>额外`)).details).toMatchObject({ storyRule: 'tag_nested' });
    const disordered = `${plan}${tail}<正文>${narrative}${choices}`;
    expect(splitStoryEnvelope(disordered, true).envelope).toBeUndefined();
    expect(() => parsed(disordered)).toThrow();
    expect(fails(full().replace(narrative, `<judge>判定</judge>${narrative}`)).details).toMatchObject({ storyRule: 'tag_nested', storyTag: 'judge' });
  });
  it('正常对白里的普通标点与无关尖括号不阻止补全', () => {
    const quoted = `${narrative}\n【吴思源】她说："3<5，这还用算？"`;
    const raw = drop(full(), '正文').replace(narrative, quoted);
    expect(parsed(raw).story.narrative).toBe(quoted);
  });
  it.each([
    ['guide_json', (raw: string) => raw.replace('<变量规划>[]</变量规划>', '<变量规划>{broken}</变量规划>')],
    ['story_schema', (raw: string) => raw.replace('<变量规划>[]</变量规划>', '<变量规划>[{"group":"time","observedFact":42}]</变量规划>')],
    ['summary_empty', (raw: string) => raw.replace('<短期记忆>两人一起核对本周生活费。</短期记忆>', '<短期记忆> </短期记忆>')],
    ['narrative_short', (raw: string) => raw.replace(narrative, '短')],
  ] as const)('补回中间闭合后仍执行%s业务校验', (rule, change) => {
    const raw = change(drop(full(false), '正文'));
    if (rule === 'guide_json' || rule === 'story_schema') expect(parsed(raw).story).toMatchObject({ narrative, variableGuide: [], variableGuideRaw: raw.match(/<变量规划>(.*?)<\/变量规划>/)![1] });
    else expect(fails(raw).details).toMatchObject({ storyRule: rule });
  });
  it('结构完整或无从补起时不产出修补副本', () => {
    expect(splitStoryEnvelope(full(), true).envelope?.storyEnvelope).toEqual([]);
    expect(splitStoryEnvelope(`${plan}<正文>${narrative}`, true).envelope).toBeUndefined(); // 后续开标签不存在
  });
});

describe('完整回包的顶层块恢复', () => {
  const parse = (text: string, actions = true, minimum = 1200) =>
    parseStoryEnvelope(text, 'opening', settings(actions), minimum, undefined, true, true);

  it('玩家回包的四个顶层块都缺闭合，正文前的裸规划不进入正文或公开规划', () => {
    expect(playerUnclosedReply).not.toMatch(/<\//u);
    expect(parse(playerUnclosedReply)).toMatchObject({
      planning: '',
      story: {
        narrative: playerNarrative, summary: playerSummary, actionOptions: playerActions,
        variableGuideRaw: playerGuide + '\n\n',
        variableGuide: [{ group: 'time', subjectHint: 'time:opening',
          observedFact: JSON.stringify({ startAt: '2024-09-12T16:10:00+08:00', endAt: '2024-09-12T16:35:00+08:00' }) }],
      },
      formatting: { storyEnvelope: ['untagged_preface', 'unclosed_blocks'],
        recovery: { attempted: true, rule: 'unclosed_blocks', succeeded: true } },
    });
  });

  it('已有闭合照常切分，已包裹的正式规划保留，末段可在行动选项关闭时结束', () => {
    const mixed = playerUnclosedReply.replace('<短期记忆>', '</正文>\n<短期记忆>')
      .replace('<变量规划>', '</短期记忆>\n<变量规划>').replace('<行动选项>', '</变量规划>\n<行动选项>');
    expect(parse(mixed.replace(playerPreface, playerPreface + '\n' + plan))).toMatchObject({
      planning: '维持已有场景，不代玩家做重大选择。', story: { narrative: playerNarrative, actionOptions: playerActions },
    });
    expect(parse(mixed + '</行动选项>').story.narrative).toBe(playerNarrative);
    const withoutActions = playerUnclosedReply.slice(0, playerUnclosedReply.indexOf('<行动选项>'));
    expect(parse(withoutActions, false).story).toMatchObject({ narrative: playerNarrative, summary: playerSummary });
  });

  it('全角尖括号、标签间距、thinking 大小写及整份 Markdown 围栏可组合', () => {
    const variants = (plan + '\n' + playerUnclosedReply.slice(playerPreface.length))
      .replace(plan, '＜ THINKING ＞核对已有场景＜ / Thinking ＞')
      .replace('<正文>', '＜ 正文 ＞')
      .replace('<短期记忆>', '< 短期记忆 >')
      .replace('<变量规划>', '＜变量规划＞')
      .replace('<行动选项>', '＜行动选项＞');
    const raw = '```xml\n' + variants + '\n```';
    expect(parse(raw)).toMatchObject({
      planning: '核对已有场景',
      story: { narrative: playerNarrative, summary: playerSummary, actionOptions: playerActions },
      formatting: { storyEnvelope: ['code_fence', 'fullwidth_brackets', 'tag_whitespace', 'thinking_case', 'unclosed_blocks'] },
    });
    expect(fails(raw, true, false).code).toBe('invalid_output');
  });

  it('连续重复的等同块只使用一次，引用标签不能用作正文边界', () => {
    const repeated = playerUnclosedReply.replace('<短期记忆>', `<正文>\n${playerNarrative}\n<短期记忆>`);
    const parsed = parse(repeated);
    expect(parsed.story.narrative).toBe(playerNarrative);
    expect(parsed.formatting?.storyEnvelope).toContain('identical_blocks');
    for (const quoted of ['“<短期记忆>”', '`<短期记忆>`', '「＜ 短期记忆 ＞」']) {
      const ambiguous = playerUnclosedReply.replace('<短期记忆>', quoted + '这段文字不确定属于哪一块。');
      expect(() => parse(ambiguous)).toThrow(expect.objectContaining({
        details: expect.objectContaining({ storyRule: 'tag_nested', storyTag: '短期记忆' }),
      }));
    }
  });

  it.each([
    ['块顺序错乱', playerUnclosedReply.replace('<短期记忆>', '<行动选项>').replace('<行动选项>\n冒雨', '<短期记忆>\n冒雨')],
    ['重复正文', playerUnclosedReply.replace('<短期记忆>', '<正文>重复\n<短期记忆>')],
    ['重复变量规划', playerUnclosedReply.replace('<行动选项>', '<变量规划>[]\n<行动选项>')],
    ['摘要为空', playerUnclosedReply.replace(playerSummary, '')],
    ['畸形闭合', playerUnclosedReply.replace('<行动选项>', '</变量规划?broken>\n<行动选项>')],
    ['闭合标签后的游离内容', playerUnclosedReply.replace('<短期记忆>', '</正文>游离文本\n<短期记忆>')],
  ])('%s 时拒绝恢复', (_case, raw) => {
    expect(() => parse(raw)).toThrow(expect.objectContaining({ code: 'invalid_output' }));
  });

  it('截断或缺少正常结束证据时保留原错误', () => {
    for (const completeTransport of [false, undefined]) {
      expect(fails(playerUnclosedReply, true, completeTransport).details)
        .toMatchObject({ storyRule: 'tag_unclosed', storyTag: '正文' });
    }
  });

  it('恢复标签后仍执行原有字数下限和变量规划解析', () => {
    expect(() => parse(playerUnclosedReply.replace(playerNarrative, '只有几字。'))).toThrow(expect.objectContaining({
      details: expect.objectContaining({ storyRule: 'narrative_short', actualCount: 5, minimumCount: 1200 }),
    }));
    const invalidGuide = parse(playerUnclosedReply.replace(playerGuide, '[破损'));
    expect(invalidGuide.story).toMatchObject({ variableGuide: [], variableGuideRaw: '[破损\n\n' });
    expect(invalidGuide.notes).toContain('正文未提供合法开局时间，交由变量阶段确立（开局时间未填写，缺少有效的起止时间）。');
    const invalidTime = parse(playerUnclosedReply.replace(playerGuide, '[{"group":"time",'));
    expect(invalidTime.notes).toContain('正文未提供合法开局时间，交由变量阶段确立（开局时间不是合法 JSON）。');
  });
});

describe('正文只有结尾标签', () => {
  const parse = (raw: string) => parseStoryEnvelope(raw, 'regular', settings(true), undefined, undefined, false, true);

  it('有明确结尾时保留全文起点，所有块走与完整封套相同的解析', () => {
    const plain = missingNarrativeOpenOutput.replace(/^【旁白】/u, '');
    for (const raw of [missingNarrativeOpenOutput, plain]) {
      const strict = parseStoryEnvelope('<正文>' + raw, 'regular', settings(true));
      expect(parse(raw)).toMatchObject({
        story: strict.story, planning: '', formatting: { storyEnvelope: ['missing_open_tag'] },
      });
    }
  });

  it('只从已闭合的 thinking 或已识别的 Step 规划之后取正文', () => {
    expect(parse(plan + '\n' + missingNarrativeOpenOutput)).toMatchObject({
      planning: '维持已有场景，不代玩家做重大选择。', story: { narrative: recoveryNarrative },
      formatting: { storyEnvelope: ['missing_open_tag'] },
    });
    expect(parse(preface + missingNarrativeOpenOutput)).toMatchObject({
      planning: '', story: { narrative: recoveryNarrative },
      formatting: { storyEnvelope: ['missing_open_tag', 'untagged_preface'] },
    });
  });

  it.each([
    ['重复结尾', missingNarrativeOpenOutput.replace('</正文>', '</正文></正文>')],
    ['短期记忆开头夹进正文', missingNarrativeOpenOutput.replace('</正文>', '<短期记忆></正文>')],
    ['后续块错序', missingNarrativeOpenOutput.replace('</正文>', '</正文>' + choices)],
    ['规划边界不明', preface.replace('Step 12｜', 'Step 13｜') + missingNarrativeOpenOutput],
  ])('%s时仍报告原有格式错误', (_case, raw) => {
    expect(() => parse(raw)).toThrow(expect.objectContaining({ code: 'invalid_output' }));
  });

  it('截断或缺少正常结束证据时不恢复', () => {
    for (const completeTransport of [false, undefined]) {
      expect(fails(missingNarrativeOpenOutput, true, completeTransport).details)
        .toMatchObject({ storyRule: 'tag_missing', storyTag: '正文' });
    }
  });

  it('切分成功后仍检查正文字数和摘要', () => {
    expect(() => parse(missingNarrativeOpenOutput.replace(recoveryNarrative, '短。'))).toThrow(expect.objectContaining({
      details: expect.objectContaining({ storyRule: 'narrative_short', minimumCount: 10 }),
    }));
    expect(() => parse(missingNarrativeOpenOutput.replace(/<短期记忆>[^<]+/u, '<短期记忆>'))).toThrow(expect.objectContaining({
      details: expect.objectContaining({ storyRule: 'summary_empty' }),
    }));
  });
});

describe('已有顶层结束标签可确定缺失的开始标签', () => {
  const blocks = {
    thinking: '\n策划与正文分别保留。\n',
    正文: '\n没有旁白前缀。\r\n\r\n下一个自然段原样保留。\n',
    短期记忆: '\n两人沿石阶返回。\n',
    变量规划: '\n[]\n',
    行动选项: '\n走向街口\n留在原地\n',
  };
  const tags = Object.keys(blocks);
  const wrap = (missing: string[]) => Object.entries(blocks)
    .map(([tag, content]) => (missing.includes(tag) ? '' : `<${tag}>`) + content + `</${tag}>`).join('');
  const strict = parseStoryEnvelope(wrap([]), 'regular', settings(true));

  it.each([...tags.map(tag => [[tag]]), [tags.slice(1)], [['正文', '变量规划']]])('补齐 %j，区块文本逐字相同', missing => {
    const raw = wrap(missing);
    expect(splitStoryEnvelope(raw, true).envelope).toMatchObject({ blocks, storyEnvelope: ['missing_open_tag'] });
    expect(parseStoryEnvelope(raw, 'regular', settings(true))).toMatchObject({ story: strict.story, planning: strict.planning });
  });
  it('可选区块缺省，摘要起点仍由正文结尾确定', () => {
    const raw = `<正文>${blocks.正文}</正文>${blocks.短期记忆}</短期记忆>`;
    expect(splitStoryEnvelope(raw, false).envelope?.blocks).toEqual({ 正文: blocks.正文, 短期记忆: blocks.短期记忆 });
  });
  it.each([
    '<正文>段内引用「</短期记忆>」</正文>摘要</短期记忆>',
    '<正文>嵌套<短期记忆>非顶层摘要</短期记忆></正文>',
    '<thinking>已闭思考</thinking>前一段</短期记忆>正文错序</正文>',
    '<thinking>未闭思考 正文无法分开</正文><短期记忆>摘要</短期记忆>',
    '<正文>已闭正文</正文><短期记忆>已闭摘要</短期记忆><错误标签>[]</变量规划>',
  ])('保留无法唯一识别的边界 %s', raw => {
    expect(splitStoryEnvelope(raw, true).envelope).toBeUndefined();
  });
});

describe('首套 Story 内容与封套之外的尾部', () => {
  const opening = `<正文>${narrative}</正文>`;
  const first = plan + opening + tail + choices;
  const different = '<短期记忆>另一份摘要。</短期记忆>'
    + '<变量规划>[{"group":"protagonist","observedFact":"另一份事实"}]</变量规划>'
    + '<行动选项>另一份选项</行动选项>';
  const expected = parseStoryEnvelope(first, 'regular', settings(true));

  it.each([
    ['正常完整', ''],
    ['一套重复尾部', tail + choices],
    ['多套重复尾部', (tail + choices).repeat(3)],
    ['重复整套', first],
    ['不同规划、摘要和选项', different],
    ['尾部错序', '<行动选项>另一项</行动选项>' + tail],
    ['尾部未闭合', '<短期记忆>另一份<变量规划>残缺</变量'],
    ['尾部 JSON 损坏', '<变量规划>{坏 JSON}</变量规划>'],
    ['尾部含保留标签与无关文字', '另起一段。<judge>残缺\n<正文!>'],
  ])('%s 均保持首套结果', (_name, suffix) => {
    expect(parseStoryEnvelope(first + suffix, 'regular', settings(true))).toEqual(expected);
  });

  it.each([true, false])('可选区块依实际顺序读取，行动开关 %s', actions => {
    const normal = (raw: string) => parseStoryEnvelope(raw, 'regular', settings(actions));
    const summary = '<短期记忆>首份摘要。</短期记忆>';
    const plan = '<变量规划>[{"group":"protagonist","observedFact":"首份规划。"}]</变量规划>';
    const partial = opening + summary;
    const configured = partial + plan + (actions ? choices : '');
    expect(normal(configured + different)).toEqual(normal(configured));
    expect(normal(partial + summary + plan + choices)).toEqual(normal(partial));
    expect(normal(partial + '游离尾部</')).toEqual(normal(partial));
    expect(normal(partial + '</变量规划>')).toEqual(normal(partial));
    if (actions) expect(normal(partial + choices + different)).toEqual(normal(partial + choices));
    else expect(normal(configured + choices)).toEqual(normal(configured));
  });

  it('围栏内首套可读，围栏关闭后保留不相干的原文', () => {
    const fenced = '\x60\x60\x60xml\n' + first + '\n\x60\x60\x60';
    expect(parseStoryEnvelope(fenced + '\n' + different, 'regular', settings(true)))
      .toEqual(parseStoryEnvelope(fenced, 'regular', settings(true)));
  });

  it('首套摘要为空时仍报告原错误，后续一套不能替换', () => {
    const invalid = first.replace('两人一起核对本周生活费。', '');
    expect(fails(invalid + first).details).toMatchObject({ storyRule: 'summary_empty' });
  });
});

describe('明确闭合的 thinking 保持内部标签原文', () => {
  const actual = `<正文>${narrative}</正文>` + tail + choices;
  it.each([
    '单个开始标签 <正文>',
    '引号“<正文>”、反引号`</正文>`与无引号<短期记忆>、<行动选项>',
    '示例还在撰写 <正文?示例、<judge>，这些都是思考原文。',
    '<正文>内部的小说示例。</正文><短期记忆>示例摘要</短期记忆>'
      + '<变量规划>[{"group":"protagonist","observedFact":"内部示例。"}]</变量规划><行动选项>示例选项</行动选项>',
  ])('内部标签 %s 保留为思考', thinking => {
    const parsed = parseStoryEnvelope(`<thinking>\r\n${thinking}\r\n</thinking>` + actual, 'regular', settings(true));
    expect(parsed.planning).toBe(thinking);
    expect(parsed.story).toEqual(parseStoryEnvelope(actual, 'regular', settings(true)).story);
  });

  it('thinking 引用、多处缺失开始标签、断流和任意尾部可同时恢复', () => {
    const thought = '`<正文>`示例</正文>，再填写<短期记忆>。';
    const damaged = actual.replace(/<(?:正文|短期记忆|变量规划|行动选项)>/gu, '');
    const parsed = parseStoryEnvelope(`<thinking>${thought}</thinking>` + damaged + '<短期记忆>残缺</',
      'regular', settings(true), undefined, false, false, false, [], true);
    expect(parsed.planning).toBe(thought);
    expect(parsed.story).toEqual(parseStoryEnvelope(actual, 'regular', settings(true)).story);
    expect(parsed.formatting?.storyEnvelope).toContain('missing_open_tag');
  });
});

describe('thinking 自身标签引用', () => {
  const guide = '[{"group":"protagonist","observedFact":"两人拿出账本。"}]';
  const formal = `<正文>${narrative}</正文>` + tail.replace('[]', guide) + choices;
  const repeated = plan + formal.replace('两人一起核对本周生活费。', '第二套摘要。');
  const expected = parseStoryEnvelope(formal, 'regular', settings(true)).story;
  const reply = (thought: string, body = formal) => `<thinking>\n${thought}\n</thinking>\n${body}`;

  it.each([
    ['普通规划', '先核对时间。'],
    ['单独开始', '先写<thinking>再写正文。'],
    ['单独结束', '用</thinking>标记结束，之后读正文。'],
    ['成对引用', '思考块举例 <thinking></thinking>。'],
    ['完整空骨架', thinkingFormatExample],
    ['玩家反馈结构（空骨架后跟未配对开始标签）', thinkingSelfReferences],
    ['相邻的闭合引用与成对示例', '可引用</thinking><thinking>示例</thinking>，然后继续规划。'],
    ['连续引用', '写 `<thinking>`、</thinking> <正文>，示例' + thinkingFormatExample + '</thinking> <thinking>。'],
  ])('%s 按原文读取规划和首套四个正式区块', (_label, thought) => {
    const raw = reply(thought);
    const parsed = parseStoryEnvelope(raw, 'regular', settings(true));
    expect(parsed.planning).toBe(thought);
    expect(parsed.story).toEqual(expected);
  });

  it.each([
    ['只缺正文开始标签', formal.replace('<正文>', ''), false],
    ['连续几个开始标签缺失', formal.replace(/<(?:正文|短期记忆|变量规划|行动选项)>/gu, ''), false],
    ['首套后有第二套 thinking 和正文', formal + repeated, false],
    ['完整首套后断流', formal, true],
    ['缺开始标签、第二套输出和断流同时出现',
      formal.replace(/<(?:正文|短期记忆|变量规划|行动选项)>/gu, '') + repeated + '</变量', true],
  ] as const)('%s 时仍只读取首套四个正式区块', (_label, body, interrupted) => {
    const parsed = parseStoryEnvelope(reply(thinkingSelfReferences, body), 'regular', settings(true),
      undefined, !interrupted, false, !interrupted, [], interrupted);
    expect(parsed.planning).toBe(thinkingSelfReferences);
    expect(parsed.story).toEqual(expected);
  });

  it('只有空示例时保留原有错误，正式首套为空时也不改读第二套', () => {
    expect(fails(reply(thinkingSelfReferences, thinkingFormatExample)).code).toBe('invalid_output');
    expect(fails(reply('普通规划。', formal.replace(narrative, '') + '\n' + repeated)).details)
      .toMatchObject({ storyRule: 'narrative_empty' });
  });

  it('首套缺少 thinking 闭合时不借用第二套的闭合标签', () => {
    const raw = '<thinking>首套规划。' + formal + repeated;
    const parsed = parseStoryEnvelope(raw, 'regular', settings(true), undefined, true);
    expect(parsed.planning).toBe('首套规划。');
    expect(parsed.story).toEqual(expected);
  });

  it.each([
    ['示例之后仍有思考', '继续真实规划。'],
    ['示例直接贴着外层闭合', ''],
  ])('完整非空五区块示例保持在外层 thinking：%s', (_label, end) => {
    const thought = thinkingNonemptyExample + end;
    const output = parseStoryEnvelope(reply(thought, formal + repeated), 'regular', settings(true));
    expect(output.planning).toBe(thought);
    expect(output.story).toEqual(expected);
  });

  const rejectWithRepeatedStory = (first: string, storyTag: string) => {
    expect(fails(first + repeated).details).toMatchObject({ storyRule: 'tag_order', storyTag });
    expect(splitStoryEnvelope(first + repeated, true).envelope).toBeUndefined();
  };

  it('正文内的 thinking 标签不能把前半段正文转为思考', () => {
    const first = '<thinking>正常规划</thinking><正文>前半段正文<thinking>内部标签</thinking>'
      + '后半段正文仍然有足够字数。</正文>' + tail.replace('[]', guide) + choices;
    expect(fails(first).details).toMatchObject({ storyRule: 'tag_order', storyTag: '正文' });
    expect(splitStoryEnvelope(first, true).envelope).toBeUndefined();
    rejectWithRepeatedStory(first, '正文');
  });

  it('正文内出现第二个非空正文开标签与尾部闭合标签时保持首套诊断', () => {
    const damaged = '<正文>前半段正文<thinking>内部标签</thinking><正文>后半段正文。</正文>' + tail + choices;
    const first = reply('正常规划。', damaged);
    expect(fails(first + '</thinking>' + formal).details).toEqual(fails(first).details);
    expect(splitStoryEnvelope(first + '</thinking>' + formal, true).envelope).toBeUndefined();
  });

  it('首套已进入正文但标签错序时，原诊断不受完整第二套影响', () => {
    const first = reply('正常规划', `<正文>${narrative}</正文>` + choices + tail.replace('[]', guide));
    expect(fails(first).details).toMatchObject({ storyRule: 'tag_order' });
    rejectWithRepeatedStory(first, '行动选项');
  });

  it('首套已进入正文但缺少摘要时，原诊断不受完整第二套影响', () => {
    const first = reply('正常规划', formal.replace(/<短期记忆>.*?<\/短期记忆>/u, ''));
    expect(fails(first).details).toMatchObject({ storyRule: 'tag_missing', storyTag: '短期记忆' });
    rejectWithRepeatedStory(first, '行动选项');
  });

  it('带未配对引用的正常首套正文之后，游离文字和完整第二套仍是尾部', () => {
    const thought = '在<thinking>里记录方向。';
    const output = parseStoryEnvelope(reply(thought, formal + '另一段未归属的文字。' + repeated), 'regular', settings(true));
    expect(output.planning).toBe(thought);
    expect(output.story).toEqual(expected);
  });
});

describe('正文格式误判回归', () => {
  const actions = ['继续讨论', '准备晚饭', '查看课表', '询问账本', '走到窗边'];
  const envelope = (lines: string[], close = '</行动选项>') =>
    `<正文>${narrative}</正文>${tail}<行动选项>${lines.join('\n')}${close}`;

  it.each(['每行一条短行动', '每行一条短行动：', '每行一条：', '可选行动：', '可选行动:'])(
    '移除占位或首行标题「%s」后保留五条原样选项', header => {
      const raw = envelope([header, ...actions]);
      const parsed = parseStoryEnvelope(raw, 'regular', settings(true));
      expect(parsed.story.actionOptions).toEqual(actions);
      expect(parsed.story.narrative).toBe(narrative);
      expect(parsed.formatting).toEqual({ removedActionLines: 1 });
    });

  it('先剔除说明再取前五条，后续以冒号结尾的真实行动保留', () => {
    const options = ['写下行动计划：', ...actions];
    const parsed = parseStoryEnvelope(envelope(['可选行动：', ...options]), 'regular', settings(true));
    expect(parsed.story.actionOptions).toEqual(options.slice(0, 5));
    expect(parsed.formatting).toEqual({ removedActionLines: 1 });
  });

  it.each([0, 1, 2])('去掉两条说明后保留 %i 条有效行动，诊断只记说明行数', count => {
    const raw = envelope(['可选行动：', '每行一条仅测试字符串', ...actions.slice(0, count)]);
    const parsed = parseStoryEnvelope(raw, 'regular', settings(true));
    expect(parsed.story.actionOptions).toEqual(actions.slice(0, count));
    expect(parsed.formatting).toEqual({ removedActionLines: 2 });
  });

  it.each(['', '</行动选', '</行动选项'])('完整传输下补回尾标签 · %j', ending => {
    const raw = envelope(['每行一条短行动：', ...actions], ending);
    const parsed = parseStoryEnvelope(raw, 'regular', settings(true), undefined, true);
    expect(parsed.story.actionOptions).toEqual(actions);
    expect(parsed.formatting).toMatchObject({
      removedActionLines: 1, recovery: { rule: 'unclosed_tags', attempted: true, succeeded: true },
    });
  });

  it.each(['', '</行动选'])('传输不完整时保留 tag_unclosed · %j', ending => {
    const raw = envelope(['每行一条短行动：', ...actions], ending);
    const failure = fails(raw, true, false);
    expect(failure.details).toMatchObject({ storyRule: 'tag_unclosed', storyTag: '行动选项' });
    expect(safeFailureDiagnostic(failure)?.recovery).toMatchObject({ succeeded: false, reason: 'not_applicable' });
  });

  it('行动选项关闭时只补当前实际最后一段', () => {
    const prefix = `<正文>${narrative}</正文><短期记忆>两人在一起。`;
    expect(parseStoryEnvelope(prefix + '</短期记', 'regular', settings(false), undefined, true).story.summary).toBe('两人在一起。');
    const withGuide = prefix + '</短期记忆><变量规划>[]';
    expect(parseStoryEnvelope(withGuide, 'regular', settings(false), undefined, true).story.variableGuide).toEqual([]);
    expect(fails(prefix, true, true).details).toMatchObject({ storyRule: 'tag_unclosed', storyTag: '短期记忆' });
  });

  it('既有正文闭合恢复仍保留所有字段，畸形尾标签及不完整传输不触发恢复', () => {
    const raw = envelope(['每行一条：', ...actions]).replace('</正文>', '');
    expect(parseStoryEnvelope(raw, 'regular', settings(true)).story.narrative).toBe(narrative);
    expect(fails(raw, true, false).details).toMatchObject({ storyRule: 'tag_unclosed', storyTag: '正文' });
    expect(fails(envelope(actions, '</行动选项?损坏'), true, true).details).toMatchObject({ storyRule: 'tag_unclosed', storyTag: '行动选项' });
  });

  it('712 字仍不通过 1000 字最低要求，并展示两项操作建议', () => {
    const raw = envelope(actions).replace(narrative, '文'.repeat(712));
    expect(() => parseStoryEnvelope(raw, 'regular', settings(true), 1000, true)).toThrow(
      expect.objectContaining({
        details: expect.objectContaining({ storyRule: 'narrative_short', actualCount: 712, minimumCount: 1000 }),
        message: expect.stringMatching(/开启自动重试.*在设置中调低最低正文字数/),
      }),
    );
  });
});
