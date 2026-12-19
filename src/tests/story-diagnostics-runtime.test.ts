import { afterEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { createTurnDraft } from '../domain/drafts';
import { GameStateSchema } from '../domain/state';
import type { GameState } from '../domain/state';
import { DataError } from '../domain/common';
import { storyRuleNames } from '../domain/storyDiagnostics';
import { pendingOpeningClock } from '../domain/openingTime';
import { StoryStage, storyError } from '../workflows/storyStage';
import { SaveRepository } from '../services/storage/saveRepository';
import { AiClient } from '../services/ai/client';
import { readFailureDiagnostic, type FailureDiagnostic } from '../services/ai/failureDiagnostic';
import { deepSeekUntagged, missingNarrativeOpenOutput, recoveryActions, recoveryNarrative, recoveryTail } from './fixtures/storyRecovery';
import { playerUnclosedReply } from './fixtures/storyUnclosedPlayerReply';
import { runStageRequest, storyFailureText } from '../services/ai/runtime';
import * as runtime from '../services/ai/runtime';
import { stageResponses } from '../services/ai/stageResponses';
import { defaultAiConfig, newChannel } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';
import { defaultSettings } from '../ui/settings/model';
import { runtimeLogEvent } from '../ui/game/runtimeLog';
import { event, game } from './fixtures/game';

const secret = 'mock-secret/story-key';
function envelope(guide: unknown = [], narrative = '【旁白】主角在街边等候。') {
  return `<thinking>保持场景。</thinking><正文>${narrative}</正文><短期记忆>在街边等候。</短期记忆><变量规划>${JSON.stringify(guide)}</变量规划>`;
}
function route(text: string) {
  const config = defaultAiConfig(), channel = newChannel(); channel.defaultModel = 'story-diagnostics';
  config.channels = [channel]; config.routes.story = { channelId: channel.id, modelId: '' };
  const data = new Map<string, string>(), storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); } };
  const vault = new CredentialVault(storage, storage); vault.set(channel.id, secret);
  const settings = defaultSettings(); settings.prompts.minNarrativeChars = 1; settings.prompts.actionOptions = false;
  const fetcher = vi.fn<typeof fetch>(async () => new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } }));
  return { config, vault, settings, fetcher, client: new AiClient(fetcher) };
}
function pending() { const state = game(); state.openingTimePending = true; state.worldClock = pendingOpeningClock; return GameStateSchema.parse(state); }
const startAt = '2015-07-08T09:00:00+08:00', endAt = '2015-07-08T09:01:00+08:00';
const opening = (value: unknown) => ({ group: 'time', subjectHint: 'time:opening', observedFact: typeof value === 'string' ? value : JSON.stringify(value) });
async function acceptedNotes(state: GameState, guide: unknown, mode: 'opening' | 'regular' = 'opening', useVariableStage = true) {
  const text = envelope(guide), r = route(text), before = structuredClone(state);
  r.settings.runtime.useVariableStage = useVariableStage;
  const draft = createTurnDraft(state.saveId, state.revision, 'test-story', mode, '', useVariableStage);
  const response = await runStageRequest({ stage: 'story', mode, state, draft, userInput: '', settings: r.settings }, r.config, r.vault, {}, r.client);
  expect(response.result).toMatchObject({ narrative: '【旁白】主角在街边等候。', variableGuideRaw: JSON.stringify(guide) });
  expect(stageResponses.getSnapshot()[0]).toMatchObject({ status: 'validated', text });
  expect(r.fetcher).toHaveBeenCalledTimes(1);
  expect(state).toEqual(before);
  return response.result;
}
afterEach(() => { stageResponses.clear(); vi.restoreAllMocks(); });

describe('Story diagnostics through real Composer / client / validation', () => {
  it.each([
    ['opening_missing', []],
    ['opening_duplicate', [opening({ startAt, endAt }), opening({ startAt, endAt })]],
    ['opening_json', [opening('{隐私材料')]],
    ['opening_format', [opening({ endAt })]],
    ['opening_format', [opening({ startAt: '2015-02-30T09:00:00+08:00', endAt })]],
    ['opening_format', [opening({ startAt: 42, endAt })]],
    ['opening_timezone', [opening({ startAt: '2015-07-08T01:00:00Z', endAt: '2015-07-08T01:01:00Z' })]],
    ['opening_reversed', [opening({ startAt: endAt, endAt: startAt })]],
    ['opening_protocol', [opening({ startAt, endAt }), { group: 'time', subjectHint: 'time:end', observedFact: endAt }]],
  ] as const)('opening %s', async (storyRule, guide) => {
    const state = pending();
    await acceptedNotes(state, guide, 'opening', false);
    expect(stageResponses.getSnapshot()[0].notes).toContain(
      `保留正文候选，结算前需确立开局时间（${storyRuleNames[storyRule]}，${storyRule}）。`,
    );
    await acceptedNotes(state, guide);
    expect(stageResponses.getSnapshot()[0].notes).toContain(
      `正文未提供合法开局时间，交由变量阶段确立（${storyRuleNames[storyRule]}）。`,
    );
  });

  it.each([
    ['time_duplicate', [{ group: 'time', subjectHint: 'time:end', observedFact: '2026-10-18T08:01:00+08:00' }, { group: 'time', subjectHint: 'time:pause', observedFact: '2026-10-18T08:02:00+08:00' }]],
    ['time_invalid_or_reversed', [{ group: 'time', subjectHint: 'time:end', observedFact: '2026-10-18T07:00:00+08:00' }]],
    ['time_kind', [{ group: 'time', subjectHint: 'time:private-invalid-type', observedFact: '2026-10-18T08:01:00+08:00' }]],
    ['time_interrupt', [{ group: 'time', subjectHint: 'time:interrupt:private-id', observedFact: '2026-10-18T08:01:00+08:00' }]],
    ['retrospective_duplicate', [{ group: 'time', subjectHint: 'time:retrospective', observedFact: '{}' }, { group: 'time', subjectHint: 'time:retrospective', observedFact: '{}' }]],
    ['retrospective_json', [{ group: 'time', subjectHint: 'time:retrospective', observedFact: '{private-json' }]],
    ['retrospective_schema', [{ group: 'time', subjectHint: 'time:retrospective', observedFact: '{}' }]],
    ['retrospective_source', [{ group: 'time', subjectHint: 'time:retrospective', observedFact: JSON.stringify({ npcId: 'absent-npc', perspectiveRequest: '切换同事视角', pastRequest: '昨日', temporalScope: 'past_only', currentPlotAdvances: false }) }]],
  ] as const)('regular reference: %s', async (_rule, guide) => {
    await acceptedNotes(game(), guide, 'regular');
  });

  function withEntry(status: 'pending' | 'presented' | 'declined' = 'pending') {
    const state = game(); state.events['event-a'] = { ...event(), status: 'active',
      protagonistEntry: { id: 'entry-a', sourceTurnId: 'turn-a', queuedAt: state.worldClock, channel: '来访', cue: '隐私材料', status,
        ...(status === 'pending' ? {} : { handledTurnId: 'turn-a', textEvidence: '曾收到来访。' }) } };
    return GameStateSchema.parse(state);
  }
  const receipt = { group: 'event', observedFact: '收到来访', textEvidence: '收到来访', eventInteraction: { eventId: 'event-a', entryId: 'entry-a', action: 'presented' } };
  it.each([
    ['duplicate', [receipt, receipt]],
    ['group', [{ ...receipt, group: 'npc' }]],
    ['reference', [{ ...receipt, eventInteraction: { ...receipt.eventInteraction, entryId: 'private-invalid-id' } }]],
    ['evidence_empty', [{ ...receipt, textEvidence: ' \n ' }]],
    ['status', [{ ...receipt, eventInteraction: { ...receipt.eventInteraction, action: 'private-invalid-action' } }]],
  ] as const)('event receipt %s', async (_name, guide) => {
    expect(await acceptedNotes(withEntry(), guide)).toMatchObject({ variableGuide: [] });
  });
  it.each(['presented', 'declined'] as const)('existing %s entry', async status => {
    expect(await acceptedNotes(withEntry(status), [receipt])).toMatchObject({ variableGuide: [] });
  });
  it('a legal opening time and a legal receipt still succeed, with one request', async () => {
    for (const [state, guide] of [[pending(), [opening({ startAt, endAt })]], [withEntry(), [receipt]]] as const) {
      const r = route(envelope(guide)), before = structuredClone(state);
      const result = await runStageRequest({ stage: 'story', mode: 'opening', state, draft: createTurnDraft(state.saveId, 0, 'legal', 'opening', ''), userInput: '', settings: r.settings }, r.config, r.vault, {}, r.client);
      expect(result.result).toMatchObject({ variableGuide: guide }); expect(r.fetcher).toHaveBeenCalledTimes(1);
      expect(stageResponses.getSnapshot()[0].status).toBe('validated'); expect(state).toEqual(before);
    }
  });
});

describe('late Story failure remains safe and synchronizes temporary response diagnostics', () => {
  async function run(text: string, configure?: (repo: SaveRepository, draft: ReturnType<typeof createTurnDraft>) => Promise<void> | void) {
    const repo = await SaveRepository.open('story-diagnostics', new IDBFactory());
    await repo.create(game()); const draft = createTurnDraft('save-a', 0, 'turn-story', 'opening', ''); await repo.saveDraft(draft, null);
    const before = await repo.loadGame('save-a'), r = route(text), stage = new StoryStage(repo, r.client);
    try {
      await configure?.(repo, draft);
      let caught: unknown; try { await stage.generate({ ...r, draft }); } catch (error) { caught = error; }
      expect(caught).toBeDefined(); expect(await repo.loadGame('save-a')).toEqual(before);
      return { caught, record: stageResponses.getSnapshot()[0], calls: r.fetcher.mock.calls.length };
    } finally { stage.dispose(); repo.close(); }
  }
  it.each([secret, encodeURIComponent(secret)])('credential echo is blocked and safely diagnosed: %s', async value => {
    const { caught, record, calls } = await run(envelope([], '【旁白】' + value));
    expect(caught).toMatchObject({ code: 'invalid_output', details: { storyRule: 'credential_output' } });
    expect(calls).toBe(1); expect(record).toMatchObject({ status: 'failed', error: { details: { storyRule: 'credential_output' } } });
    expect(record.normalized).toBeUndefined(); expect(JSON.stringify(record)).not.toContain(secret); expect(JSON.stringify(record)).not.toContain(encodeURIComponent(secret));
    expect(storyError(caught)).toContain('凭证'); expect(JSON.stringify(runtimeLogEvent(1, 'story', 'failed', caught))).not.toContain(value);
  });
  it('response basis mismatch retains invalid_output and does not save', async () => {
    const original = runtime.runStageRequest;
    const { caught, record, calls } = await run(envelope(), () => {
      vi.spyOn(runtime, 'runStageRequest').mockImplementation(async (...args) => { const response = await original(...args); return { ...response, requestBasis: { ...response.requestBasis, storyRevision: 999 } }; });
    });
    expect(caught).toMatchObject({ code: 'invalid_output', details: { storyRule: 'request_basis' } });
    expect(calls).toBe(1); expect(record).toMatchObject({ status: 'failed', error: { details: { storyRule: 'request_basis' } } });
  });
  it('CAS conflict keeps the original DataError and marks the corresponding response failed', async () => {
    const { caught, record, calls } = await run(envelope(), repo => {
      vi.spyOn(repo, 'saveDraft').mockRejectedValue(new DataError('DRAFT_CONFLICT', 'secret-internal-detail'));
    });
    expect(caught).toMatchObject({ code: 'DRAFT_CONFLICT' }); expect(caught).toBeInstanceOf(DataError);
    expect(calls).toBe(1); expect(record).toMatchObject({ status: 'failed', error: { code: 'candidate_conflict', details: { storyRule: 'draft_conflict' } } });
    expect(storyError(caught)).toContain('版本'); expect(JSON.stringify(runtimeLogEvent(1, 'story', 'failed', caught))).not.toContain('secret-internal-detail');
  });
  it('pre-request mismatch makes no API request and does not relabel old responses', async () => {
    const { caught, calls, record } = await run(envelope(), (repo, draft) => {
      vi.spyOn(repo, 'loadDraft').mockResolvedValue({ ...draft, draftRevision: 1 });
      // loadGame reads the stored transaction directly, so the preserved-draft assertion remains real.
    });
    expect(caught).toMatchObject({ code: 'DRAFT_CONFLICT' }); expect(calls).toBe(0); expect(record).toBeUndefined();
    expect(runtimeLogEvent(1, 'story', 'failed', caught)).toMatchObject({ code: 'DRAFT_CONFLICT', storyRule: 'draft_conflict' });
  });
});

describe('DeepSeek 正文封套使用实际传输证据', () => {
  const actions = ['继续等车', '询问路线', '查看告示', '离开站台', '打开手机'];
  const text = envelope([], '【旁白】主角在街边等候。') + '<行动选项>每行一条短行动：\n' + actions.join('\n') + '\n</行动选';

  function request(finishReason: 'stop' | 'length' | 'content_filter' | null, end: string, reply = text) {
    const r = route(reply), state = game();
    r.config.channels[0].protocol = 'deepseek';
    r.settings.prompts.actionOptions = true;
    const payload = 'data: ' + JSON.stringify({ choices: [{ delta: { content: reply }, finish_reason: finishReason }] }) + '\n\n';
    r.fetcher.mockResolvedValueOnce(new Response(payload + end, { headers: { 'content-type': 'text/event-stream' } }));
    const draft = createTurnDraft(state.saveId, state.revision, 'transport-recovery-story', 'opening', '');
    return { r, run: () => runStageRequest({ stage: 'story', mode: 'opening', state, draft, userInput: '', settings: r.settings }, r.config, r.vault, {}, r.client) };
  }

  it.each(['', '</行动选'])('stop + DONE 补全缺失或半截尾标签 %j 并保留原文和诊断', async ending => {
    const reply = text.replace('</行动选', ending);
    const { r, run } = request('stop', 'data: [DONE]\n\n', reply);
    const output = await run();
    expect(output.result).toMatchObject({ actionOptions: actions, narrative: '【旁白】主角在街边等候。' });
    expect(stageResponses.getSnapshot().find(record => record.id === output.responseInspectionId)).toMatchObject({
      status: 'validated', text: reply,
      diagnostics: { storyFormatting: { removedActionLines: 1, recovery: { rule: 'unclosed_tags', succeeded: true } } },
    });
    expect(r.fetcher).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['stop 缺 DONE', 'stop', '', 'invalid_output'],
    ['DONE 但无 stop', null, 'data: [DONE]\n\n', 'invalid_output'],
    ['读至 EOF 才交付缺空行的 DONE', 'stop', 'data: [DONE]', 'invalid_output'],
    ['length 加 DONE', 'length', 'data: [DONE]\n\n', 'output_limit'],
    ['content_filter 加 DONE', 'content_filter', 'data: [DONE]\n\n', 'content_filter'],
  ] as const)('%s 不补尾标签', async (_name, finish, end, code) => {
    const { r, run } = request(finish, end);
    const caught = await run().catch(error => error);
    expect(caught).toMatchObject({ code });
    if (code === 'invalid_output') expect(caught.details).toMatchObject({ storyRule: 'tag_unclosed', storyTag: '行动选项' });
    expect(runtimeLogEvent(1, 'story', 'failed', caught).diagnostic?.recovery?.succeeded).not.toBe(true);
    expect(stageResponses.getSnapshot()[0]?.status).toBe('failed');
    expect(r.fetcher).toHaveBeenCalledTimes(1);
  });
  it('读取上游异常保留传输失败，未完成的末段不交给恢复', async () => {
    const { r, run } = request('stop', '');
    let delivered = false;
    const chunk = new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: 'stop' }] })}\n\n`);
    r.fetcher.mockReset().mockResolvedValueOnce(new Response(new ReadableStream<Uint8Array>({
      pull(controller) {
        if (delivered) controller.error(new TypeError('fixture read error'));
        else { delivered = true; controller.enqueue(chunk); }
      },
    }), { headers: { 'content-type': 'text/event-stream' } }));
    const failure = await run().catch(error => error);
    expect(failure).toMatchObject({ code: 'stream_interrupted' });
    expect(runtimeLogEvent(1, 'story', 'failed', failure).diagnostic).toMatchObject({ readError: true });
    expect(stageResponses.getSnapshot()[0]?.diagnostics?.storyFormatting?.recovery).toBeUndefined();
  });

  it('去掉占位后取前五条，临时原文仍保留第六条与说明', async () => {
    const reply = text.replace('</行动选', '留下便条\n</行动选项>');
    const { r, run } = request('stop', 'data: [DONE]\n\n', reply);
    const output = await run();
    expect(output.result).toMatchObject({ actionOptions: actions });
    expect(stageResponses.getSnapshot()[0]).toMatchObject({
      status: 'validated', text: reply,
      diagnostics: { storyFormatting: { removedActionLines: 1 } },
    });
    expect(r.fetcher).toHaveBeenCalledTimes(1);
  });

});

describe('正文封套按原始渠道的结束方式恢复', () => {
  const middle = `<正文>${recoveryNarrative}${recoveryTail}`;
  const missingTail = `<正文>${recoveryNarrative}</正文>${recoveryTail.replace('</行动选项>', '')}`;
  const frame = (value: unknown) => 'data: ' + JSON.stringify(value) + '\n\n';
  const sse = (payload: string) => new Response(payload, { headers: { 'content-type': 'text/event-stream' } });
  const gemini = (text: string, finishReason?: string) => sse(frame({ candidates: [{ content: { parts: [{ text }] }, finishReason }] }));
  const openai = (text: string, finish_reason: string) => frame({ choices: [{ delta: { content: text }, finish_reason }] });

  async function request(protocol: 'gemini' | 'anthropic' | 'openai', response: Response, evidence: Partial<FailureDiagnostic>, stream = true) {
    const r = route(''), state = game();
    r.settings.prompts.actionOptions = true;
    r.config.channels[0].protocol = protocol;
    r.fetcher.mockResolvedValueOnce(response);
    const observed = vi.spyOn(r.client, 'generate');
    const draft = createTurnDraft(state.saveId, state.revision, 'transport', 'regular', '');
    const run = runStageRequest({ stage: 'story', mode: 'regular', state, draft, userInput: '', settings: r.settings },
      r.config, r.vault, { stream }, r.client);
    try {
      return await run;
    } finally {
      expect(r.fetcher).toHaveBeenCalledTimes(1);
      const call = observed.mock.settledResults[0];
      expect(readFailureDiagnostic(call.value)).toMatchObject({ protocol, ...evidence });
    }
  }

  const channels = [
    {
      label: 'Gemini STOP 后 EOF', protocol: 'gemini', stream: true,
      response: (text: string) => gemini(text, 'STOP'),
      evidence: { finishReason: 'stop', terminalEvidence: 'eof', readerEof: true },
    },
    {
      label: 'OpenAI 中转 stop 后 EOF', protocol: 'openai', stream: true,
      response: (text: string) => sse(openai(text, 'stop')),
      evidence: { finishReason: 'stop', terminalEvidence: 'eof', readerEof: true },
    },
    {
      label: 'OpenAI stop 后等待尾帧期满', protocol: 'openai', stream: true,
      response: (text: string) => {
        const chunk = new TextEncoder().encode(openai(text, 'stop'));
        return new Response(new ReadableStream({ start(controller) { controller.enqueue(chunk); } }), {
          headers: { 'content-type': 'text/event-stream' },
        });
      },
      evidence: { finishReason: 'stop', terminalEvidence: 'finish_reason', readerEof: false },
    },
    {
      label: 'Anthropic message_stop', protocol: 'anthropic', stream: true,
      response: (text: string) => sse(frame({ type: 'content_block_delta', delta: { type: 'text_delta', text } })
        + frame({ type: 'message_delta', delta: { stop_reason: 'end_turn' } }) + frame({ type: 'message_stop' })),
      evidence: { finishReason: 'end_turn', terminalEvidence: 'message_stop' },
    },
    {
      label: '非流式 JSON', protocol: 'openai', stream: false,
      response: (text: string) => Response.json({ choices: [{ message: { content: text }, finish_reason: 'stop' }] }),
      evidence: { finishReason: 'stop', stream: false },
    },
  ] as const;
  it.each(channels)('$label 段间缺闭合时恢复', async ({ protocol, response, evidence, stream }) => {
    const output = await request(protocol, response(middle), evidence, stream);
    expect(output.result).toMatchObject({ narrative: recoveryNarrative });
    expect(stageResponses.getSnapshot()[0]).toMatchObject({
      text: middle, diagnostics: { storyFormatting: { recovery: { rule: 'unclosed_tags', succeeded: true } } },
    });
  });
  it.each(channels)('$label 明确正常结束时可补末段闭合', async ({ protocol, response, evidence, stream }) => {
    const output = await request(protocol, response(missingTail), evidence, stream);
    expect(output.result).toMatchObject({ narrative: recoveryNarrative, actionOptions: recoveryActions });
    expect(stageResponses.getSnapshot()[0]).toMatchObject({
      text: missingTail, diagnostics: { storyFormatting: { recovery: { rule: 'unclosed_blocks', succeeded: true } } },
    });
  });
  it('Gemini STOP 后 EOF 恢复 #149 双正文标签缺失', async () => {
    const output = await request('gemini', gemini(deepSeekUntagged, 'STOP'), { terminalEvidence: 'eof', finishReason: 'stop' });
    expect(deepSeekUntagged).not.toContain('<正文>');
    expect(output.result).toMatchObject({ narrative: recoveryNarrative });
    expect(stageResponses.getSnapshot()[0]).toMatchObject({ status: 'validated', text: deepSeekUntagged });
  });
  it.each([channels[4], channels[0]])('$label 正文仅有结尾标签时恢复，并保留原始回复', async ({ protocol, response, evidence, stream }) => {
    const output = await request(protocol, response(missingNarrativeOpenOutput), evidence, stream);
    expect(output.result).toMatchObject({ narrative: recoveryNarrative, actionOptions: recoveryActions });
    expect(stageResponses.getSnapshot()[0]).toMatchObject({
      status: 'validated', text: missingNarrativeOpenOutput,
      diagnostics: { envelope: ['missing_open_tag'], storyFormatting: { storyEnvelope: ['missing_open_tag'], recovery: { succeeded: true } } },
    });
  });
  it.each([['段间缺闭合', middle], ['玩家四块未闭合', playerUnclosedReply],
    ['正文仅有结尾标签', missingNarrativeOpenOutput]])('length 时%s仍走截断路径', async (_shape, raw) => {
    await expect(request('openai', sse(openai(raw, 'length') + 'data: [DONE]\n\n'), { finishReason: 'length' })).rejects.toMatchObject({ code: 'output_limit' });
    expect(stageResponses.getSnapshot()[0].diagnostics?.storyFormatting?.recovery?.succeeded).not.toBe(true);
  });
  it('无结束原因就 EOF，客户端报告中断，正文不执行恢复', async () => {
    const error = await request('gemini', gemini(middle), { readerEof: true }).catch(failure => failure);
    expect(error).toMatchObject({ code: 'stream_interrupted' });
    expect(readFailureDiagnostic(error)).toMatchObject({ readerEof: true });
    expect(readFailureDiagnostic(error)?.finishReason).toBeUndefined();
    expect(stageResponses.getSnapshot()[0].diagnostics?.storyFormatting?.recovery).toBeUndefined();
  });
});

describe('OpenAI 原生正文断流后使用本请求的完整区块', () => {
  const options = ['回到站台', '去看路标'];
  const narrative = '电车进站，雨点连成一线。\n\n站台对面的窗亮了。';
  const summary = '电车已进站。';
  const complete = envelope([], narrative).replace('在街边等候。', summary)
    + `<行动选项>${options.join('\n')}</行动选项>`;
  const chunk = (content: string) => new TextEncoder().encode('data: ' + JSON.stringify({
    choices: [{ delta: { content, reasoning_content: '独立推理，不得并入正文' } }],
  }) + '\n\n');
  function interrupted(text: string, end: 'error' | 'eof') {
    let delivered = false;
    return new Response(new ReadableStream<Uint8Array>({
      pull(controller) {
        if (!delivered) { delivered = true; controller.enqueue(chunk(text)); }
        else if (end === 'error') controller.error(new TypeError('fixture disconnected'));
        else controller.close();
      },
    }), { headers: { 'content-type': 'text/event-stream' } });
  }
  function run(response: Response, options: runtime.StageRequestOptions = {}) {
    const r = route(''), state = game();
    r.settings.prompts.actionOptions = true;
    r.fetcher.mockResolvedValueOnce(response);
    const draft = createTurnDraft(state.saveId, state.revision, 'interrupted', 'regular', '');
    const result = runStageRequest({ stage: 'story', mode: 'regular', state, draft, userInput: '', settings: r.settings },
      r.config, r.vault, { presetSelection: null, ...options }, r.client);
    return { result, fetcher: r.fetcher };
  }
  it.each([
    ['完整后断开', complete, 'error'],
    ['完整后 EOF 无结束信号', complete, 'eof'],
    ['缺正文开始标签后断开', complete.replace('<正文>', ''), 'error'],
    ['连续缺多个开始标签后断开', complete.replace(/<(?:正文|短期记忆|变量规划|行动选项)>/gu, ''), 'error'],
  ] as const)('%s', async (_case, text, end) => {
    const raw = '<think>兼容推理</think>' + text;
    const { result, fetcher } = run(interrupted(raw, end));
    expect(await result).toMatchObject({
      result: { narrative, summary, variableGuide: [], actionOptions: options },
      storyInspection: { planning: '保持场景。' },
    });
    expect(stageResponses.getSnapshot()[0]).toMatchObject({
      text: raw, status: 'validated', diagnostics: { storyStreamRecovery: {
        succeeded: true, code: 'stream_interrupted', phase: 'upstream_read', httpStatus: 200,
        readError: end === 'error', readerEof: end === 'eof', complete: false,
      } },
    });
    expect(stageResponses.getSnapshot()[0].diagnostics?.storyStreamRecovery?.finishReason).toBeUndefined();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('正文截断仍上交原始断流错误和已收正文供原有续写', async () => {
    const partial = '<thinking>场景</thinking><正文>电车正缓缓';
    const { result, fetcher } = run(interrupted(partial, 'error'));
    const failure = await result.catch(error => error);
    expect(failure).toMatchObject({ code: 'stream_interrupted' });
    expect(storyFailureText.get(failure)).toMatchObject({ text: partial, produced: true });
    expect(stageResponses.getSnapshot()[0].diagnostics?.storyStreamRecovery).toBeUndefined();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('收到完整区块后用户主动取消依然拒绝候选', async () => {
    const abort = new AbortController();
    const { result, fetcher } = run(interrupted(complete, 'error'), { signal: abort.signal, onDelta: () => abort.abort() });
    await expect(result).rejects.toMatchObject({ code: 'cancelled' });
    expect(stageResponses.getSnapshot()[0].diagnostics?.storyStreamRecovery).toBeUndefined();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
