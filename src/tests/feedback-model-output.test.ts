import { afterEach, expect, it } from 'vitest';
import { AiError, safeAiError } from '../services/ai/errors';
import { stageResponses } from '../services/ai/stageResponses';
import { feedbackAttachmentLimit, feedbackAttachmentTotal, feedbackBytes, feedbackSchema } from '../services/feedback/contract';
import { incidentFromError, incidentFromLog, previewIncidents } from '../services/feedback/incidents';
import { FeedbackCorrelation, linkModelFeedback } from '../services/feedback/report';
import { runtimeLogEvent } from '../ui/game/runtimeLog';

const scope = { saveRef: 'test-save-ref', turnRef: 'test-turn-ref' };
afterEach(() => stageResponses.clear());

function failed(text: string, stage: 'story' | 'entities' | 'variables' | 'world', saveId = 'save', turnId = 'turn') {
  const error = new AiError('invalid_output');
  const id = stageResponses.begin({ saveId, turnId, stage, protocol: 'gemini' });
  stageResponses.update(id, { text, error: safeAiError(error), status: 'failed', nativeReasoning: 'separate',
    normalized: 'processed', wireBody: 'wire body' }, [], error);
  return error;
}

it('links each failure to its own request even out of order and never substitutes a later response', () => {
  const correlation = new FeedbackCorrelation();
  const attach = (stage: 'story' | 'entities' | 'variables' | 'world', error: Error) => {
    const entry = runtimeLogEvent(2, stage, 'failed', error, scope);
    correlation.record(entry, 'save', 'turn', error);
    return incidentFromLog(entry)!;
  };
  const earlier = failed('old', 'world');
  for (const stage of ['story', 'entities', 'variables', 'world'] as const)
    correlation.record(runtimeLogEvent(1, stage, 'started', undefined, scope), 'save', 'turn');
  const invalid = failed('set npc[x].value = ??', 'variables');
  const retry = failed('第二次失败', 'variables');
  const world = failed('world text', 'world');
  const items = [attach('variables', invalid), attach('world', world), attach('variables', retry),
    attach('story', invalid), attach('world', earlier), attach('world', new AiError('invalid_output')),
    attach('story', failed('other save', 'story', 'different')), attach('entities', failed('other turn', 'entities', 'save', 'old'))];
  items.push(attach('entities', failed('实体解析失败', 'entities')), attach('story', failed('<正文>失败', 'story')));
  stageResponses.clear();
  expect(JSON.stringify(items)).not.toMatch(/失败|world text|npc/);
  const report = previewIncidents(items);
  expect(report.attachments).toEqual([
    { errorRef: 1, content: 'set npc[x].value = ??' }, { errorRef: 2, content: 'world text' },
    { errorRef: 3, content: '第二次失败' }, { errorRef: 9, content: '实体解析失败' }, { errorRef: 10, content: '<正文>失败' },
  ]);
  expect(report.errors.slice(3, 8).every(r => r.attachmentStatus === 'unavailable')).toBe(true);
  expect(previewIncidents(items, false)).not.toHaveProperty('attachments');
  expect(previewIncidents(items)).toEqual(report);
});

it('does not label complete output as truncated just because the separate thinking preview was limited', () => {
  const correlation = new FeedbackCorrelation();
  correlation.record(runtimeLogEvent(1, 'entities', 'started', undefined, scope), 'save', 'turn');
  const failure = failed('完整的模型原文', 'entities');
  const record = stageResponses.getSnapshot()[0];
  stageResponses.update(record.id, { nativeReasoning: '想'.repeat(64_001) }, []);
  expect(stageResponses.getSnapshot()[0].truncated).toBe(true);
  const row = runtimeLogEvent(2, 'entities', 'failed', failure, scope);
  correlation.record(row, 'save', 'turn', failure);
  const report = previewIncidents([incidentFromLog(row)!]);
  expect(report.errors[0].attachmentStatus).toBe('attached');
  expect(report.attachments).toEqual([{ errorRef: 1, content: '完整的模型原文' }]);
});

function incident(text: string, input = '仅供助手阅读的模型请求提示词') {
  const error = new AiError('invalid_json');
  linkModelFeedback(error, { text }, { messages: [{ content: input }], secrets: ['provided-secret'] });
  return incidentFromError('assistant', error)!;
}

it('filters thoughts, known credentials, response links, OAuth and cookies before constructing a report', () => {
  const raw = ['<think>不要上传</think><thinking>不要上传</thinking>异常 DSML <invoke>',
    'https://example.test/v1?key=private', 'authorization: Bearer private',
    'Cookie: a=private; b=private', '{"token":"private","api_key":"private","x":"provided-secret"}',
    'API Key：private', 'Cookie：session=private', '{"oauthToken":"private","clientSecret":"private","idToken":"private"}',
    'ya29.private1234567', '尾部'].join('\n');
  const report = previewIncidents([incident(raw)]);
  expect(report.attachments?.[0]?.content).toMatch(/^异常 DSML <invoke>[\s\S]*尾部$/);
  expect(JSON.stringify(report)).not.toMatch(/example|private|provided|不要上传|think|ya29/);
});

it.each(['<think>没有闭合', '一般内容</analysis>', '{"messages":[{"role":"user","content":"整段聊天"}]}',
  '<GAME_CONTEXT>角色隐私</GAME_CONTEXT>', '{"saveId":"S","protagonist":"P"}',
  String.raw`{\"messages\":[\"secret\"]}`, '{"systemPrompt":"hidden"}', '{"reasoning_content":"chain"}',
  '{"parts":[{"thought":true,"text":"hidden"}]}', '{"system_prompt":"private"}', '<think>嵌套<think>内容</think>',
  '仅供助手阅读的模型请求提示词', 'data: {"choices":[]}', '{"worldbookEntries":["私有设定"]}'])(
  'sends only technical fields when the response cannot be safely separated (%#)', raw => {
    const report = previewIncidents([incident(raw)]);
    expect(report.errors[0]).toMatchObject({ attachmentStatus: 'unavailable', code: 'invalid_json' });
    expect(report).not.toHaveProperty('attachments');
  });

it('keeps the failing command and both boundaries within the per-response and aggregate limits', () => {
  const row = runtimeLogEvent(1, 'variables', 'failed', new AiError('invalid_output'), scope);
  row.commandIndex = 2;
  linkModelFeedback(row, { text: 'set start = 1\n' + '前'.repeat(54_000) + '\nadd broken = ??\n' + '后'.repeat(14_000) + 'end' });
  const item = incidentFromLog(row)!;
  const long = previewIncidents([item]).attachments![0];
  expect(long).toMatchObject({ errorRef: 1, truncated: true });
  expect(long.content).toMatch(/^set start[\s\S]*add broken = \?\?[\s\S]*end$/);
  expect(long.content!.length).toBeLessThanOrEqual(feedbackAttachmentLimit);
  const report = previewIncidents([item, incident('短'), ...Array.from({ length: 48 }, () => incident('🧪'.repeat(1000)))]);
  expect(report.attachments).toHaveLength(50);
  expect(report.attachments![0].content).toContain('add broken');
  expect(report.attachments![1]).toEqual({ errorRef: 2, content: '短' });
  expect(report.attachments!.reduce((sum, a) => sum + a.content!.length, 0)).toBeLessThanOrEqual(feedbackAttachmentTotal);
  expect(JSON.stringify(report)).not.toMatch(/\\ud[89a-f]/i);
  expect(new TextEncoder().encode(JSON.stringify(report)).length).toBeLessThan(feedbackBytes);
});

it('worker contract rejects forged references, inconsistent states, reasoning and private content', () => {
  const report = previewIncidents([incident('不完整 JSON {')]);
  const row = report.errors[0], item = report.attachments![0];
  expect(feedbackSchema.safeParse({ ...report, source: 'automatic' }).success).toBe(true);
  for (const patch of [{ errorRef: 2 }, { reasoning: 'private' }, { truncated: true }, { url: 'other' },
    { content: 'Cookie: a=private' }, { content: '<think>private</think>' }, { content: '{"authorization":"private"}' },
    { content: 'https://local.test/?token=credential' }, { content: 'x'.repeat(feedbackAttachmentLimit + 1) }])
    expect(feedbackSchema.safeParse({ ...report, attachments: [{ ...item, ...patch }] }).success).toBe(false);
  for (const patch of [{ stage: 'storage' }, { attachmentTime: undefined }, { model: 'private' }, { attachmentStatus: 'omitted' }])
    expect(feedbackSchema.safeParse({ ...report, errors: [{ ...row, ...patch }] }).success).toBe(false);
});
