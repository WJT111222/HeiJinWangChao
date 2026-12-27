import { expect, it } from 'vitest';
import { contextStatistics } from '../prompts/statistics';
import { buildStagePreviews } from '../prompts/preview';
import { defaultAiConfig } from '../services/ai/configuration';
import type { RequestInspection } from '../services/ai/inspection';
import { inspectorRequests, redactStagePreviews } from '../services/prompt/promptInspectorState';
import { defaultSettings } from '../ui/settings/model';
import { assemblyText } from '../ui/settings/promptInspectorOutput';
import { game } from './fixtures/game';

it('从正式组装派生显示副本，保留原始计量、角色、顺序与未就绪阶段', async () => {
  const original = await buildStagePreviews({
    state: game(), mode: 'opening', settings: defaultSettings(), userInput: '观察街道',
  }, defaultAiConfig());
  if (!original.story.ok) throw Error(original.story.reason);
  expect(redactStagePreviews(original).story).toEqual({ ...original.story, contentRedacted: false });
  const messages = original.story.prompt.messages;
  messages[0].content = '合成标记 Bearer placeholder';
  original.story.statistics = contextStatistics(messages);
  const safe = redactStagePreviews(original);
  if (!safe.story.ok) throw Error(safe.story.reason);
  expect(safe.story.contentRedacted).toBe(true);
  expect(safe.story.statistics).toStrictEqual(original.story.statistics);
  expect(messages[0].content).toBe('合成标记 Bearer placeholder');
  expect(safe.story.prompt.messages).toStrictEqual([
    { ...messages[0], content: '合成标记 [凭证已隐藏]' }, ...messages.slice(1),
  ]);
  expect(safe.variables).toStrictEqual(original.variables);
  expect(safe.variables.ok).toBe(false);
});

it('复制格式保留空消息、角色、首尾空格和原始换行', () => {
  expect(assemblyText([])).toBe('');
  expect(assemblyText([
    { role: 'system', content: ' 首行\r\n' },
    { role: 'assistant', content: '' },
    { role: 'user', content: '尾行 ' },
  ])).toBe('[1 · system]\n 首行\r\n\n\n[2 · assistant]\n\n\n[3 · user]\n尾行 ');
});

function request(id: string, scope?: RequestInspection['scope']): RequestInspection {
  return {
    id, scope, createdAt: '2026-01-01T00:00:00Z', status: 'received',
    stage: scope?.kind === 'memory' ? 'memory' : 'story',
    route: { channelId: 'fixture', channelName: '合成渠道', protocol: 'openai', model: 'mock' },
    body: {}, messages: [], statistics: contextStatistics([]), contentRedacted: false,
  };
}

it('请求按作用域分组，组内保持顺序，记忆与商城使用各自选档', () => {
  const stage: NonNullable<RequestInspection['scope']> = { kind: 'stage', saveId: 'current', revision: 1, modules: [], mode: 'opening' };
  const filter = { selectedSave: 'current', saveId: 'manual', stage: 'story', mode: 'opening', requestId: '' } as const;
  const records = [
    request('connection'),
    request('creation', { kind: 'creation', responseId: 'response', creationKind: 'city', mode: 'opening', modules: [] }),
    request('memory', { ...stage, kind: 'memory', saveId: 'manual' }),
    request('other-memory', { ...stage, kind: 'memory' }),
    request('shop', { ...stage, kind: 'system-shop' }),
    request('other-shop', { ...stage, kind: 'system-shop', saveId: 'manual' }),
    request('new', stage), request('other-mode', { ...stage, mode: 'regular' }),
    request('other-save', { ...stage, saveId: 'manual' }), request('old', stage),
  ];
  const { availableRecords, actual } = inspectorRequests(records, filter);
  expect(availableRecords.map(record => record.id)).toEqual(['new', 'old', 'shop', 'memory', 'creation', 'connection']);
  expect(actual.id).toBe('new');
  expect(inspectorRequests(records, { ...filter, requestId: 'old' }).actual.id).toBe('old');
  expect(inspectorRequests(records, { ...filter, stage: 'world', requestId: 'new' }).actual.id).toBe('creation');
  expect(inspectorRequests([request('connection')], filter).actual).toBeUndefined();
});
