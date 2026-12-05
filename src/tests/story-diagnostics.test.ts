import { describe, expect, it } from 'vitest';
import { parseStoryEnvelope } from '../services/validation/aiOutputs';
import { AiError, safeAiError } from '../services/ai/errors';
import { defaultSettings } from '../ui/settings/model';
import type { StoryDiagnostic } from '../domain/storyDiagnostics';
import { storyFailure } from '../services/validation/storyDiagnostics';
import { runtimeLogEvent } from '../ui/game/runtimeLog';

const body = '<thinking>规划</thinking><正文>一二三四五六七八九十</正文><短期记忆>已到站。</短期记忆><变量规划>[]</变量规划><行动选项>等候\n离开\n询问</行动选项>';
function settings() { const value = defaultSettings(); value.prompts.minNarrativeChars = 10; return value; }
function failure(text: string) {
  try { parseStoryEnvelope(text, 'regular', settings()); } catch (error) { expect(error).toBeInstanceOf(AiError); return error as AiError; }
  throw Error('预期拒绝');
}
describe('Story failures report the actual existing rejection branch', () => {
  it.each([
    ['missing narrative', body.replace(/<正文>.*?<\/正文>/, ''), 'tag_missing', '正文'],
    ['unclosed final tag (possible truncation)', body.replace('</行动选项>', ''), 'tag_unclosed', '行动选项'],
    ['wrong order', body.replace('<正文>一二三四五六七八九十</正文><短期记忆>已到站。</短期记忆>', '<短期记忆>已到站。</短期记忆><正文>一二三四五六七八九十</正文>'), 'tag_order', '短期记忆'],
    ['duplicate', body.replace('</正文>', '</正文><正文>额外</正文>'), 'tag_nested', '正文'],
    ['nested', body.replace('一二三四五六七八九十', '<judge>私密内容</judge>一二三四五六七八九十'), 'tag_nested', 'judge'],
    ['empty summary', body.replace('已到站。', ' \n '), 'summary_empty', '短期记忆'],
    ['unrecognized tagged prefix', '<scratch>secret-prefix</scratch>' + body, 'structure_unrecognized', undefined],
  ])('%s', (_name, text, rule, tag) => {
    const error = failure(text!);
    expect(error.details).toMatchObject({ storyRule: rule, ...(tag ? { storyTag: tag } : {}) });
    const log = runtimeLogEvent(1, 'story', 'failed', error);
    expect(log).toMatchObject({ stage: 'story', storyRule: rule });
    expect(log.message).toContain('本次正文未保存');
    expect(JSON.stringify(log)).not.toContain('secret-');
  });
  it('历史 planning_empty 诊断仍可读取', () => {
    const error = new AiError('invalid_output', undefined, { storyRule: 'planning_empty', storyTag: 'thinking' });
    expect(runtimeLogEvent(1, 'story', 'failed', error)).toMatchObject({
      storyRule: 'planning_empty', message: expect.stringContaining('正文规划区块为空'),
    });
  });
  it('counts non-whitespace Unicode characters exactly; other blocks cannot compensate', () => {
    const error = failure(body.replace('一二三四五六七八九十', '一 \n😀二'));
    expect(error).toMatchObject({ code: 'invalid_output', details: { storyRule: 'narrative_short', actualCount: 3, minimumCount: 10 } });
    expect(error.message).toContain('3 字符'); expect(error.message).toContain('10 字符');
  });
  it('完整围栏只包裹既有正文协议，空摘要和正文最低字数仍然有效', () => {
    const wrap = (raw: string) => ['```xml', raw, '```'].join('\r\n');
    expect(parseStoryEnvelope(wrap(body), 'regular', settings())).toEqual({
      ...parseStoryEnvelope(body, 'regular', settings()), formatting: { storyEnvelope: ['code_fence'] },
    });
    expect(failure(wrap(body.replace('已到站。', ' '))).details?.storyRule).toBe('summary_empty');
    expect(failure(wrap(body.replace('一二三四五六七八九十', '短'))).details?.storyRule).toBe('narrative_short');
    expect(failure(wrap(body) + '\n额外小说').code).toBe('invalid_output');
    expect(failure('```xml\n' + body).code).toBe('invalid_output');
  });
  it.each([0, 1, 2, 6])('accepts %i action options and keeps the first five in order', count => {
    const options = Array.from({ length: count }, (_, i) => '行动' + i);
    const raw = body.replace('等候\n离开\n询问', options.join('\n'));
    expect(parseStoryEnvelope(raw, 'regular', settings()).story).toMatchObject({
      narrative: '一二三四五六七八九十', summary: '已到站。', actionOptions: options.slice(0, 5),
    });
  });
  it.each([
    '[{"group":"time","observedFact":42}]',
    '[{}, {"group":"secret-group","observedFact":"私密正文"}]',
    '[{"group":"npc","observedFact":"既有事实"},{"group":"time","observedFact":null}]',
    '{"secret-key":"secret-value"}',
  ])('retains malformed notes without exposing them in diagnostics: %s', guide => {
    const parsed = parseStoryEnvelope(body.replace('[]', guide), 'regular', settings());
    expect(parsed.story.variableGuideRaw).toBe(guide);
    expect(parsed.story.variableGuide).toEqual([]);
    expect(JSON.stringify(parsed.notes)).not.toMatch(/secret-|私密正文/);
  });
  it.each([
    ['unclosed thinking', body.replace('</thinking>', '')],
    ['unclosed narrative', body.replace('</正文>', '')],
    ['unclosed summary', body.replace('</短期记忆>', '')],
    ['unclosed guide (actions follow)', body.replace('</变量规划>', '')],
    ['two unclosed in a row', body.replace('</正文>', '').replace('</短期记忆>', '')],
  ])('repairs a missing closing tag when the next opening tag already appears: %s', (_name, text) => {
    expect(parseStoryEnvelope(text, 'regular', settings()).story.narrative).toBe('一二三四五六七八九十');
  });
  it('without action options the guide is the final tag: unclosed means possible truncation and stays rejected', () => {
    const noOptions = settings(); noOptions.prompts.actionOptions = false;
    const text = body.split('<行动选项>')[0].replace('</变量规划>', '');
    try { parseStoryEnvelope(text, 'regular', noOptions); throw Error('预期拒绝'); }
    catch (error) { expect((error as AiError).details).toMatchObject({ storyRule: 'tag_unclosed', storyTag: '变量规划' }); }
  });
  it('valid Story still returns the same fields and options; optional options unchanged', () => {
    expect(parseStoryEnvelope(body, 'regular', settings())).toEqual({ planning: '规划', notes: ['变量规划：按原有 JSON 数组协议解析。'], story: {
      turnKind: 'regular', narrative: '一二三四五六七八九十', summary: '已到站。', variableGuideRaw: '[]', variableGuide: [], actionOptions: ['等候', '离开', '询问'],
    } });
    const noOptions = settings(); noOptions.prompts.actionOptions = false;
    expect(parseStoryEnvelope(body.split('<行动选项>')[0], 'regular', noOptions).story.actionOptions).toBeUndefined();
    expect(() => parseStoryEnvelope(body, 'regular', noOptions)).toThrow();
  });
});

describe('Story diagnostic privacy and compatibility', () => {
  it('unknown Schema keys and supplied values never enter diagnostics', () => {
    const source = '[{"group":"npc","observedFact":"private-game-detail","private-secret-key":42}]';
    const parsed = parseStoryEnvelope(body.replace('[]', source), 'regular', settings());
    expect(parsed.story.variableGuideRaw).toBe(source);
    expect(JSON.stringify(parsed.notes)).not.toContain('private-');
  });
  it('forged diagnostic metadata cannot export arbitrary text, tags or nonfinite counts', () => {
    const details = { storyRule: 'narrative_short', storyTag: 'private-secret-tag', fieldPath: 'private-secret-path', actualCount: NaN, minimumCount: Infinity, guideIndex: -1, storyIssue: 'private-secret-rule' } as unknown as StoryDiagnostic;
    const error = new AiError('invalid_output', undefined, details), serialized = JSON.stringify(runtimeLogEvent(1, 'story', 'failed', error));
    expect(serialized).not.toContain('private-'); expect(serialized).not.toContain('undefined'); expect(serialized).not.toContain('NaN');
    expect(error.details).toEqual({ storyRule: 'narrative_short' });
  });
  it('unclassified invalid_output explicitly says unrecognized structure and points to temporary raw response', () => {
    const value = safeAiError(storyFailure(new AiError('invalid_output'), true));
    expect(value).toMatchObject({ code: 'invalid_output', details: { storyRule: 'structure_unrecognized' } });
    expect(value.message).toContain('正文输出结构无法识别'); expect(value.message).toContain('临时模型原文');
  });
  it('accepts malformed notes and keeps the existing 3/5 option boundaries', () => {
    expect(parseStoryEnvelope(body.replace('[]', '{'), 'regular', settings()).story.variableGuideRaw).toBe('{');
    for (const count of [3, 5]) {
      const raw = body.replace('等候\n离开\n询问', Array.from({ length: count }, () => '等候').join('\n'));
      expect(parseStoryEnvelope(raw, 'regular', settings()).story.actionOptions).toHaveLength(count);
    }
  });
});

describe('shared error presentation keeps other stages intact', () => {
  it('World invalid_output must never be relabelled as unrecognized Story structure', async () => {
    const { storyError } = await import('../workflows/storyStage');
    for (const error of [new AiError('invalid_output'), new AiError('invalid_output', undefined, { worldRule: 'actor_permission' })]) {
      expect(storyError(error)).toBe(safeAiError(error).message);
      expect(runtimeLogEvent(1, 'world', 'failed', error)).not.toHaveProperty('storyRule');
    }
  });
});
