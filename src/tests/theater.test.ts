import { createServer } from 'node:http';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { theaterLengths } from '../domain/theater/record';
import { partialTheaterProse } from '../presets/theater';
import { newTrace, normalizeUpstream } from '../presets/tavern/upstream';
import { builtInPresets } from '../presets/library';
import { presetSettingsKey } from '../presets/settings';
import { contextStatistics } from '../prompts/statistics';
import { AiClient } from '../services/ai/client';
import { defaultAiConfig, newChannel } from '../services/ai/configuration';
import type { Protocol } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';
import { targetFor } from '../services/images/model';
import { backupSummary, parseBackup, serializeBackup } from '../services/storage/backup';
import { SaveRepository } from '../services/storage/saveRepository';
import { createTheaterStores } from '../services/storage/theaters';
import type { OpenTheater } from '../services/storage/theaters';
import { defaultSettings, SettingsSchema } from '../ui/settings/model';
import { appendTheaterText, captureTheaterPreset, prepareTheater, runTheater, theaterMessages } from '../workflows/theater';
import type { TheaterAction } from '../workflows/theater';
import { event, game, gameTime, npc } from './fixtures/game';
import { completeDraft, elapsedVariables, submission } from './fixtures/turn';

const content = '晨雾散开。博物馆门口，灯亮了起来。';
const secret = 'sk-theater-fixture-not-real';
const openAi = (text: string, finish: string | null = 'stop') =>
  ({ choices: [{ message: { content: text, reasoning_content: '测试公开思考' }, finish_reason: finish }] });
const delta = (text: string) => ({ choices: [{ delta: { content: text } }] });
const sse = (...events: unknown[]) => new Response(events.map(value => value === '[DONE]'
  ? 'data: [DONE]\n\n' : 'data: ' + JSON.stringify(value) + '\n\n').join(''), { headers: { 'content-type': 'text/event-stream' } });
const respond = (response: Response) => vi.fn<typeof fetch>().mockResolvedValue(response);
const allow = async <T,>(_key: string, run: () => Promise<T>) => run();

function channelSetup(protocol: Protocol = 'openai') {
  const kv = new Map<string, string>();
  const store = { getItem: (key: string) => kv.get(key) ?? null,
    setItem: (key: string, value: string) => { kv.set(key, value); }, removeItem: (key: string) => { kv.delete(key); } };
  const unused = { ...store, removeItem: () => undefined };
  const vault = new CredentialVault(store, unused);
  const channel = { ...newChannel(protocol), defaultModel: 'story-mock',
    parameters: { temperature: 0.35, maxOutputTokens: 32100 } };
  const config = defaultAiConfig();
  config.channels = [channel];
  config.routes.story = { channelId: channel.id, modelId: '' };
  vault.set(channel.id, secret);
  return { config, vault, channel };
}

let repo: SaveRepository;
let factory: IDBFactory;
beforeEach(async () => {
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  factory = new IDBFactory();
  vi.stubGlobal('indexedDB', factory);
  repo = await SaveRepository.open('theater-test', factory);
  await repo.create(game());
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); repo.close(); });

async function open(options: { protocol?: Protocol; target?: number; stream?: boolean; timeout?: number; independent?: boolean } = {}) {
  const credentials = channelSetup(options.protocol);
  const settings = defaultSettings();
  if (options.timeout !== undefined) settings.runtime.timeoutSeconds = options.timeout;
  const input = { title: '', theme: '博物馆的凌晨', target: options.target ?? 1500, perspective: 'third' as const,
    stream: options.stream ?? false, ...(options.independent ? { choice: { channelId: credentials.channel.id, model: 'independent-mock' } } : {}) };
  const project = await prepareTheater(input, settings, credentials.config, credentials.vault);
  return { ...credentials, opened: await repo.theaters.create('save-a', project, await repo.theaters.getOwner('save-a')) };
}

const run = (opened: OpenTheater, action: TheaterAction, creds: ReturnType<typeof channelSetup>, transport: typeof fetch,
  options: Partial<Parameters<typeof runTheater>[3]> = {}) => runTheater(repo.theaters, opened, action,
  { ...creds, signal: new AbortController().signal, lifetime: new AbortController().signal, ...options }, new AiClient(transport), allow);

async function saveBody(opened: OpenTheater, body = content) { return repo.theaters.saveText(opened, body, 'complete'); }

function pendingStream() {
  let output!: ReadableStreamDefaultController<Uint8Array>;
  const cancel = vi.fn();
  const body = new ReadableStream<Uint8Array>({ start: value => { output = value; }, cancel });
  return {
    response: new Response(body, { headers: { 'content-type': 'text/event-stream' } }), cancel,
    push(value: unknown) { output.enqueue(new TextEncoder().encode('data: ' + JSON.stringify(value) + '\n\n')); },
    break() { output.error(new Error('mock disconnected')); },
  };
}

describe('小剧场文学预设中断', () => {
  it('部分正文剥离含属性的思考、残缺标签和游戏交付，不把工具或命令 JSON 当小说', () => {
    expect(partialTheaterProse('<think source="draft">私有构思')).toBe('');
    expect(partialTheaterProse('<think source="draft">构思</think><正文>' + content + '</正')).toBe(content);
    expect(partialTheaterProse('<wave_plan>草案</wave_plan><content>' + content + '<变量规划>只供游戏')).toBe(content);
    expect(partialTheaterProse(content + '＜命令＞set x = 1')).toBe(content);
    expect(partialTheaterProse('{"name":"actual_content","arguments":{"content":"未确认')).toBe('');
    expect(partialTheaterProse('{"worldCommands":[{"type":"SaveEvent"}]}')).toBe('');
  });

  it('普通文字的部分保留只适用于未完流，不能绕开完整交付校验或借用工具旁白', async () => {
    for (const finish of ['stop', 'length', 'unexpected']) {
      const trace = newTrace();
      let partial: (() => string) | undefined;
      trace.onTheaterPlain = read => { partial = read; };
      const tool = { index: 0, id: 'tool1', function: { name: 'actual_content', arguments: '{"content":"截断' } };
      const response = await normalizeUpstream(sse(delta(content), { choices: [{
        delta: finish === 'length' ? { tool_calls: [tool] } : {}, finish_reason: finish,
      }] }, '[DONE]'), 'openai', true, new AbortController().signal, trace, 'actual_content', ['content']);
      await response.text();
      expect(trace.bufferedPlainText).toBe(content);
      if (finish === 'stop') {
        expect(trace.complete).toBe(true);
        expect(trace.matchesDelivery?.('被包装器改写的正文')).toBe(false);
      } else expect(trace.error?.code).toBe(finish === 'length' ? 'output_limit' : 'stream_interrupted');
      expect(partial?.()).toBe('');
    }
  });
});

describe('小剧场生成', () => {
  it.each([...theaterLengths.map(tier => tier.target), 15001, 100000])('目标 %i 不覆盖模型输出预算，也不改变主线', async target => {
    const fixture = await open({ target, independent: true });
    const before = await repo.loadGame('save-a');
    const transport = respond(Response.json(openAi(content)));
    const result = await run(fixture.opened, 'initial', fixture, transport);
    expect(result).toMatchObject({ kind: 'saved', value: { record: { status: 'complete', body: content } } });
    expect(transport).toHaveBeenCalledTimes(1);
    const wire = JSON.parse(transport.mock.calls[0][1]!.body as string);
    expect(wire.messages.map((m: { role: string }) => m.role)).toEqual(['system', 'user', 'user']);
    expect(wire.messages[1].content).toContain('<MAIN_WORLDBOOK>');
    expect(wire.messages[2].content).toContain('"targetCharacters":' + target);
    expect(wire).toMatchObject({ model: 'independent-mock', max_completion_tokens: 32100, temperature: 0.35, stream: false });
    expect(wire).not.toHaveProperty('tools');
    expect(await repo.loadGame('save-a')).toEqual(before);
  });

  it.each(['openai', 'deepseek', 'gemini', 'anthropic'] as const)('%s JSON 和 SSE 使用正式协议，公开思考不保存', async protocol => {
    for (const stream of [false, true]) {
      const fixture = await open({ protocol, stream });
      const thoughts = vi.fn();
      const response = protocol === 'gemini' ? (stream
        ? sse({ candidates: [{ content: { parts: [{ text: '测试公开思考', thought: true }, { text: content }] }, finishReason: 'STOP' }] })
        : Response.json({ candidates: [{ content: { parts: [{ text: '测试公开思考', thought: true }, { text: content }] }, finishReason: 'STOP' }] }))
        : protocol === 'anthropic' ? (stream
          ? sse({ type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: '测试公开思考' } },
            { type: 'content_block_delta', delta: { type: 'text_delta', text: content } },
            { type: 'message_delta', delta: { stop_reason: 'end_turn' } }, { type: 'message_stop' })
          : Response.json({ content: [{ type: 'thinking', thinking: '测试公开思考' }, { type: 'text', text: content }], stop_reason: 'end_turn' }))
          : stream ? sse({ choices: [{ delta: { reasoning_content: '测试公开思考' } }] }, delta(content), '[DONE]')
            : Response.json(openAi(content));
      const transport = respond(response);
      const result = await run(fixture.opened, 'initial', fixture, transport, { onReasoning: thoughts });
      expect(result).toMatchObject({ kind: 'saved', value: { record: { body: content } } });
      expect(thoughts).toHaveBeenCalledWith('测试公开思考');
      expect(JSON.stringify(result)).not.toContain('测试公开思考');
      expect(transport).toHaveBeenCalledTimes(1);
      expect(String(transport.mock.calls[0][0])).toContain(protocol === 'gemini' ? (stream ? 'streamGenerateContent' : 'generateContent')
        : protocol === 'anthropic' ? '/messages' : '/chat/completions');
    }
  });

  it('Anthropic 的真实 message_stop 完成读取，连接无需先关闭', async () => {
    const fixture = await open({ protocol: 'anthropic', stream: true });
    const stream = pendingStream();
    stream.push({ type: 'content_block_delta', delta: { type: 'text_delta', text: content } });
    stream.push({ type: 'message_delta', delta: { stop_reason: 'end_turn' } });
    stream.push({ type: 'message_stop' });
    const transport = respond(stream.response);
    expect(await run(fixture.opened, 'initial', fixture, transport)).toMatchObject({
      kind: 'saved', value: { record: { body: content, status: 'complete' } },
    });
    expect(stream.cancel).toHaveBeenCalledTimes(1);
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('已完成正文可原子替换，原文在失败、缺结束、输出上限和写入失败时保留', async () => {
    const fixture = await open();
    const saved = await saveBody(fixture.opened);
    for (const [response, status] of [
      [Response.json(openAi('新版本尚未结束', 'length')), 'incomplete'],
      [Response.json(openAi('新版本没有结束原因', null)), 'incomplete'],
      [Response.json({ error: { message: '不要保存供应商错误' }, ...openAi('伪正文') }), 'failed'],
      [Response.json(openAi('')), 'failed'],
    ] as const) {
      const transport = respond(response);
      expect((await run(saved, 'reroll', fixture, transport)).kind).toBe(status);
      expect(transport).toHaveBeenCalledTimes(1);
      expect(await repo.theaters.open('save-a', saved.record.id)).toEqual(saved);
    }
    const write = vi.spyOn(repo.theaters, 'saveText').mockRejectedValueOnce(new DOMException('mock', 'QuotaExceededError'));
    await expect(run(saved, 'reroll', fixture, respond(Response.json(openAi('新版本。'))))).rejects.toHaveProperty('name', 'QuotaExceededError');
    expect(await repo.theaters.open('save-a', saved.record.id)).toEqual(saved);
    write.mockRestore();
    const result = await run(saved, 'reroll', fixture, respond(Response.json(openAi('已完整写出新的版本。'))));
    expect(result).toMatchObject({ kind: 'saved', value: { record: { body: '已完整写出新的版本。', revision: 2 } } });
  });

  it.each(['stop', 'disconnect', 'leave', 'error', 'tool'] as const)('流式异常 %s 只处理已有效接收的正文', async kind => {
    const fixture = await open({ stream: true });
    const signal = new AbortController(), lifetime = new AbortController();
    const stream = pendingStream();
    const transport = respond(stream.response);
    const live = vi.fn<(text: string) => void>();
    const running = run(fixture.opened, 'initial', fixture, transport, { signal: signal.signal, lifetime: lifetime.signal, onText: live });
    await vi.waitFor(() => expect(transport).toHaveBeenCalledTimes(1));
    stream.push(delta(content));
    await vi.waitFor(() => expect(live).toHaveBeenCalledWith(content));
    if (kind === 'stop') signal.abort();
    if (kind === 'leave') lifetime.abort();
    if (kind === 'disconnect') stream.break();
    if (kind === 'error') stream.push({ error: { code: 'rejected' } });
    if (kind === 'tool') stream.push({ choices: [{ delta: { tool_calls: [{ index: 0 }] } }] });
    const result = await running;
    if (kind === 'stop' || kind === 'disconnect') {
      expect(result).toMatchObject({ kind: 'incomplete', status: kind === 'stop' ? 'stopped' : 'partial', body: content });
    } else expect(result.kind).toBe('failed');
    expect((await repo.theaters.open('save-a', fixture.opened.record.id)).record.body).toBe('');
    if (kind === 'stop' || kind === 'leave') expect(stream.cancel).toHaveBeenCalledTimes(1);
  });

  it('真实请求超时产生可选择保留的增量，无自动续发', async () => {
    const fixture = await open({ stream: true, timeout: 1 });
    const stream = pendingStream(), transport = respond(stream.response);
    const live = vi.fn();
    const running = run(fixture.opened, 'initial', fixture, transport, { onText: live });
    await vi.waitFor(() => expect(transport).toHaveBeenCalledTimes(1));
    stream.push(delta(content));
    await vi.waitFor(() => expect(live).toHaveBeenCalledWith(content));
    expect(await running).toMatchObject({ kind: 'incomplete', status: 'partial', body: content });
    expect(stream.cancel).toHaveBeenCalledTimes(1);
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('续写发送完整前文，仅在落盘时去除可确定的边界重叠', async () => {
    const fixture = await open();
    const boundary = '当时廊下只有被雨水打湿的脚步和展览厅外的旧铜灯。';
    const body = '最早的人物设定。' + '中间段。'.repeat(9_000) + boundary;
    const saved = await saveBody(fixture.opened, body);
    const messages = theaterMessages(saved.record, 'continue');
    expect(messages[1].content).toContain('最早的人物设定');
    expect(messages[1].content).toContain(boundary);
    expect(messages[1].content).toContain(body);
    expect(contextStatistics(messages).estimatedTokens).toBeGreaterThan(16_000);
    expect(appendTheaterText(body, boundary + '他推门进去。')).toBe(body + '\n\n他推门进去。');
    const result = await run(saved, 'continue', fixture, respond(Response.json(openAi(boundary + '他推门进去。'))));
    expect(result).toMatchObject({ kind: 'saved', value: { record: { body: body + '\n\n他推门进去。' } } });
  });

  it('渠道失效不会改投模型，凭证不能写入小说或备份', async () => {
    const fixture = await open();
    const transport = respond(Response.json(openAi(secret)));
    const changed = { ...fixture, config: { ...fixture.config, channels: [{ ...fixture.channel, baseUrl: 'https://changed.invalid/v1' }] } };
    await expect(run(fixture.opened, 'initial', changed, transport)).rejects.toMatchObject({ code: 'THEATER_ROUTE' });
    expect(transport).not.toHaveBeenCalled();
    await expect(run(fixture.opened, 'initial', fixture, transport)).rejects.toMatchObject({ code: 'THEATER_PRIVATE' });
    expect(transport).toHaveBeenCalledTimes(1);
    const backup = await serializeBackup(await repo.exportBackup(['save-a']), 'test');
    expect(backup).not.toContain(secret);
    expect(backup).not.toContain(fixture.channel.baseUrl);
  });

  it('拒绝在已保存正文和续写接缝中拼出的完整凭证', async () => {
    const fixture = await open();
    const split = 'sk-theater-'.length;
    const saved = await saveBody(fixture.opened, content + '\n' + secret.slice(0, split));
    const transport = respond(Response.json(openAi(secret.slice(split) + '照常结束。')));
    await expect(run(saved, 'continue', fixture, transport)).rejects.toMatchObject({ code: 'THEATER_PRIVATE' });
    expect(transport).toHaveBeenCalledTimes(1);
    expect(await repo.theaters.open('save-a', saved.record.id)).toEqual(saved);
    expect(await serializeBackup(await repo.exportBackup(['save-a']), 'test')).not.toContain(secret);
  });

  it.each(['length', 'disconnect', 'stop'] as const)('截断 %s 产生的凭证前缀不会进入可另存的预览', async reason => {
    const fixture = await open({ stream: reason !== 'length' });
    const saved = await saveBody(fixture.opened);
    const fragment = secret.slice(0, -5);
    const partial = '另一版本的正文。' + fragment;
    const stream = reason === 'length' ? undefined : pendingStream();
    const transport = respond(stream?.response ?? Response.json(openAi(partial, 'length')));
    const signal = new AbortController(), live = vi.fn();
    const result = run(saved, 'reroll', fixture, transport, { signal: signal.signal, onText: live });
    if (stream) {
      await vi.waitFor(() => expect(transport).toHaveBeenCalledTimes(1));
      stream.push(delta(partial));
      await vi.waitFor(() => expect(live).toHaveBeenCalledWith('另一版本的正文。[凭证片段已隐藏]'));
      if (reason === 'stop') signal.abort();
      else stream.break();
    }
    expect(await result).toEqual({ kind: 'failed', message: expect.stringContaining('凭证') });
    expect(transport).toHaveBeenCalledTimes(1);
    expect(await repo.theaters.open('save-a', saved.record.id)).toEqual(saved);
    expect(await serializeBackup(await repo.exportBackup(['save-a']), 'test')).not.toContain(fragment);
  });
});

describe('小剧场存储和主线结算', () => {
  it('创建、续写、Roll、改名和删除都推进独立集合版本，保留旧备份的实际版本', async () => {
    const main = await repo.load('save-a');
    const other = await repo.create(game('save-b'));
    const version = async () => {
      const [exported] = await repo.exportBackup(['save-a']);
      const summary = (await repo.list()).find(item => item.status === 'readable' && item.saveId === 'save-a');
      if (summary?.status !== 'readable') throw new Error('缺少存档摘要');
      expect(summary.theaterVersion).toBe(exported.theaterVersion);
      return exported.theaterVersion;
    };
    const versions = [await version()];
    const fixture = await open();
    versions.push(await version());
    const saved = await saveBody(fixture.opened);
    versions.push(await version());
    const continuation = await run(saved, 'continue', fixture, respond(Response.json(openAi('管理员推开门。'))));
    if (continuation.kind !== 'saved') throw new Error('续写未保存');
    versions.push(await version());
    const rerolled = await run(continuation.value, 'reroll', fixture, respond(Response.json(openAi('新故事正式开始。'))));
    if (rerolled.kind !== 'saved') throw new Error('重新生成未保存');
    versions.push(await version());
    const [exported] = await repo.exportBackup(['save-a']);
    const renamed = await repo.theaters.rename(rerolled.value, '换过的标题');
    versions.push(await version());
    await repo.theaters.delete(renamed);
    versions.push(await version());
    expect(new Set(versions).size).toBe(versions.length);
    expect(versions[0]).toBeUndefined();
    expect(await repo.load('save-a')).toEqual(main);
    expect((await repo.list()).find(item => item.saveId === other.saveId)).not.toHaveProperty('theaterVersion');
    expect(exported.theaterVersion).toBe(versions[4]);
    const portable = await serializeBackup([exported], 'test');
    expect(portable).not.toContain('theaterVersion');
    const recovered = (await parseBackup(portable)).entries[0];
    if (!recovered.ok) throw new Error('备份无法读取');
    const imported = await repo.importBackupWithVersion(recovered, (await repo.compareBackup(recovered)).confirmation, { overwrite: true });
    expect(imported.theaterVersion).toBe(await version());
    expect(versions).not.toContain(imported.theaterVersion);
    const legacy = { state: main };
    const legacyImport = await repo.importBackupWithVersion(legacy, (await repo.compareBackup(legacy)).confirmation, { overwrite: true });
    expect(legacyImport.theaterVersion).toBeUndefined();
    expect(await version()).toBe(imported.theaterVersion);
    expect((await repo.theaters.open('save-a', renamed.record.id)).record).toEqual(rerolled.value.record);
  });

  it('V6 已有小剧场在升级时获得集合版本，正文和旧时间线保留原样', async () => {
    const fixture = await open();
    const saved = await saveBody(fixture.opened);
    const main = await repo.load('save-a');
    const legacy = await new Promise<IDBDatabase>((resolve, reject) => {
      const operation = factory.open('legacy-theaters', 6);
      operation.onupgradeneeded = () => {
        const db = operation.result;
        createTheaterStores(db);
        db.createObjectStore('saves', { keyPath: 'saveId' }).put(main);
        operation.transaction!.objectStore('theaterIndex').put({ saveId: main.saveId, id: saved.record.id, updatedAt: saved.record.updatedAt });
        operation.transaction!.objectStore('theaterBodies').put(saved.record);
      };
      operation.onsuccess = () => resolve(operation.result);
      operation.onerror = () => reject(operation.error);
    });
    legacy.close();
    const upgraded = await SaveRepository.open('legacy-theaters', factory);
    try {
      expect((await upgraded.list())[0]).toMatchObject({ theaterVersion: expect.any(String), revision: main.revision });
      expect((await upgraded.theaters.open(main.saveId, saved.record.id)).record).toEqual(saved.record);
      expect(await upgraded.load(main.saveId)).toEqual(main);
    } finally { upgraded.close(); }
  });
  it('已选人物的私有经历供作者参考，正式结算与撤回不改变已有快照', async () => {
    const imported = game('save-other');
    imported.npc['npc-a'] = { ...npc(), name: '博物馆同事', knownInformation: [{ text: '未公开的私密认知', source: '来信', learnedAt: gameTime }] };
    imported.events['event-a'] = { ...event(), title: '未公开的秘密事件' };
    const credentials = channelSetup();
    await repo.importBackup({ state: imported }, (await repo.compareBackup({ state: imported })).confirmation);
    const project = await prepareTheater({ title: '测试', theme: '博物馆同事', stream: false, target: 1500, perspective: 'follow' },
      defaultSettings(), credentials.config, credentials.vault);
    const projected = project(imported);
    expect(projected.background.context).toContain('博物馆同事');
    expect(projected.background.context).toContain('未公开的私密认知');
    expect(projected.background.context).not.toMatch(/未公开的秘密事件|identity-npc/);
    const fixture = await open();
    const draft = await completeDraft(repo, { variables: await elapsedVariables(repo, '主角走进博物馆。', 60) });
    const result = await repo.commitTurn(submission(draft));
    const later = project(result.state);
    expect(later.background.turn).toBe(1);
    expect(later.background.time).toBe(result.state.worldClock);
    const history = await repo.history.create('save-a', '剧场与主线独立的恢复点');
    const secondDraft = await completeDraft(repo, { variables: await elapsedVariables(repo, '博物馆闭馆。', 60) });
    await repo.commitTurn(submission(secondDraft));
    const status = await repo.undoStatus('save-a');
    expect(status.available).toBe(1);
    const committed = await repo.loadGame('save-a');
    const undone = await repo.undoTurn({ saveId: 'save-a', expectedRevision: committed.state.revision, expectedDraft: committed.draft,
      operationId: 'theater-test-undo' });
    expect(undone.state.turnNumber).toBe(1);
    const selector = { kind: 'manual' as const, id: history.id };
    const preview = await repo.history.preview('save-a', selector);
    const restored = await repo.history.restore(preview.confirmation, '从收藏继续', true, true);
    expect(restored.state.turnNumber).toBe(1);
    const exported = await repo.history.exportNode('save-a', selector, 'test');
    expect(JSON.parse(exported.text).version).toBe(1);
    const backup = await parseBackup(exported.text);
    expect(backup.entries[0]).not.toHaveProperty('theaters');
    const episode = await repo.theaters.open('save-a', fixture.opened.record.id);
    expect(episode.record).toEqual(fixture.opened.record);
    expect(episode.owner.instance).not.toBe(fixture.opened.owner.instance);
  });

  it('批量列表按页读取，v2 往返，旧版恢复和相同标题不同 ID 不互相覆盖', async () => {
    const fixture = await open();
    const saved = await saveBody(fixture.opened, '长正文。'.repeat(8000));
    for (let i = 0; i < 23; i++) await repo.theaters.fork(saved, 'fork-' + i, '另存片段。', 'stopped');
    const first = await repo.theaters.list('save-a');
    const second = await repo.theaters.list('save-a', first.next);
    expect(first.items).toHaveLength(20); expect(first.next).toBeDefined();
    expect(second.items).toHaveLength(4); expect(second.next).toBeUndefined();
    expect(new Set([...first.items, ...second.items].map(item => item.id)).size).toBe(24);
    expect(first.items.every(item => !('body' in item))).toBe(true);
    const other = await repo.create(game('save-b'));
    expect((await repo.theaters.list(other.saveId)).items).toEqual([]);
    const [entry] = await repo.exportBackup(['save-a']);
    const backup = await parseBackup(await serializeBackup([entry], 'test'));
    expect(backup.checksum).toBe('valid');
    expect(backup.entries[0]).toMatchObject({ ok: true, theaters: entry.theaters });
    const legacy = await parseBackup(JSON.stringify({ format: 'heijin-backup', version: 1,
      saves: [{ summary: backupSummary(entry.state), state: entry.state }] }));
    const old = legacy.entries[0];
    if (!old.ok) throw new Error('旧版备份无法解析');
    expect(old.theaters).toBeUndefined();
    await repo.importBackup(old, (await repo.compareBackup(old)).confirmation, { overwrite: true });
    expect((await repo.theaters.list('save-a')).items).toHaveLength(20);
    await expect(repo.theaters.saveText(saved, content, 'complete')).rejects.toMatchObject({ code: 'THEATER_OWNER' });
    const current = await repo.loadGame('save-a');
    await repo.delete('save-a', current.state.revision, current.instance ?? null);
    await expect(repo.theaters.open('save-a', saved.record.id)).rejects.toMatchObject({ code: 'THEATER_OWNER' });
    await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation);
    repo.close();
    repo = await SaveRepository.open('theater-test', factory);
    expect((await repo.theaters.open('save-a', saved.record.id)).record).toEqual(saved.record);
    expect((await repo.theaters.list(other.saveId)).items).toEqual([]);
  });

  it('导入比较保留六类差异及顺序，不改写输入，缺省附属数据与显式清空分开处理', async () => {
    await open();
    await open();
    await completeDraft(repo, {
      variables: await elapsedVariables(repo, '馆内停留一分钟', 60),
      entitiesSettlement: { accepted: 0, skipped: [{ commandIndex: 0, groupIndex: 0, group: 'entities',
        reason: 'reference', category: 'person', detail: { action: 'edit', command: 'UpdateNpc', rule: 'actor_permission' } }] },
    });
    const [entry] = await repo.exportBackup(['save-a']);
    expect(entry.inspection?.draft).toBeDefined();
    expect(entry.theaters).toHaveLength(2);
    const reversed = { ...entry, theaters: [...entry.theaters!].reverse() };
    const original = structuredClone(reversed);
    expect((await repo.compareBackup(reversed)).kind).toBe('same');
    expect(reversed).toStrictEqual(original);
    expect((await repo.compareBackup({ state: entry.state, draft: entry.draft })).kind).toBe('same');

    const { saveId, createdAt } = entry.state;
    const changed = { state: { ...entry.state, title: '另一标题' }, officialEdition: 'v3' as const,
      inspection: { turns: [] }, theaters: [], images: { saveId, createdAt, pictures: [], anchors: [], files: [] } };
    const before = structuredClone(changed);
    const result = await repo.compareBackup(changed);
    if (result.kind !== 'overwrite') throw Error(result.kind);
    const differences = { officialEdition: true, inspection: true, images: true, theaters: true, state: true, draft: true };
    expect(result).toStrictEqual({ kind: 'overwrite', local: entry.summary, differences, confirmation: result.confirmation });
    expect(Object.keys(result.differences)).toEqual(Object.keys(differences));
    expect(changed).toStrictEqual(before);
    expect(await repo.exportBackup([saveId])).toStrictEqual([entry]);
  });

  it('同一份三段草稿、图片和小剧场通过 v3 恢复；同身份 v2 覆盖保留图片；跨库恢复的草稿须按当前世界观重新生成正文才能结算', async () => {
    const { opened } = await open();
    const episode = await saveBody(opened);
    const draft = await completeDraft(repo, { variables: await elapsedVariables(repo, '馆内停留一分钟', 60) });
    const state = await repo.load(draft.saveId);
    const target = targetFor(state, 'player', state.protagonist.id)!;
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAJUlEQVR4nGMwd/GHo40TwuAIlzjDINRAjCJk8cGoYRAG60iMBwCD3jCQMEj40QAAAABJRU5ErkJggg==', 'base64');
    await repo.images.save({ saveId: state.saveId, createdAt: state.createdAt }, target, 'avatar', png);
    const copy = await SaveRepository.open('restored-theater-and-images', factory);
    try {
      for (const withImages of [true, false]) {
        const files = await repo.exportBackup([state.saveId], withImages);
        const text = await serializeBackup(files, 'test');
        const envelope = JSON.parse(text);
        expect(envelope.version).toBe(6);
        const parsed = await parseBackup(JSON.stringify({ ...envelope, version: withImages ? 3 : 2 }));
        expect(parsed.checksum).toBe('valid');
        const [entry] = parsed.entries;
        if (!entry.ok) throw new Error(entry.error);
        const comparison = await copy.compareBackup(entry);
        await copy.importBackup(entry, comparison.confirmation, { overwrite: !withImages });
        const [exported] = await copy.exportBackup([state.saveId]);
        expect(exported.state).toEqual(state);
        expect(exported.draft).toMatchObject({ entities: draft.entities, variables: draft.variables, world: draft.world });
        expect(exported.images?.files.map(file => file.data)).toEqual([png.toString('base64')]);
        expect((await copy.theaters.open(state.saveId, episode.record.id)).record).toEqual(episode.record);
      }
      // 回合世界观快照只属于原设备的书库（#249）；导入的草稿没有来源记录，不能直接结算，正式存档保持原样。
      const restored = await copy.loadDraft(state.saveId);
      await expect(copy.commitTurn(submission(restored!))).rejects.toMatchObject({ details: { fieldPath: 'worldbook.unbound' } });
      expect(await copy.load(state.saveId)).toEqual(state);
    } finally { copy.close(); }
  });

  it('删除、写入和导入确认互不覆盖，过期请求不能重建已删除的作品', async () => {
    const fixture = await open();
    const saved = await saveBody(fixture.opened);
    const [backup] = await repo.exportBackup(['save-a']);
    const overwrite = { ...backup, theaters: [] };
    const { confirmation } = await repo.compareBackup(overwrite);
    const renamed = await repo.theaters.rename(saved, '换过的标题');
    await expect(repo.importBackup(overwrite, confirmation, { overwrite: true })).rejects.toMatchObject({ code: 'IMPORT_CONFLICT' });
    expect(await repo.theaters.open('save-a', renamed.record.id)).toEqual(renamed);
    let finishMock!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { finishMock = resolve; });
    const transport = vi.fn<typeof fetch>().mockReturnValue(pending);
    const late = run(renamed, 'reroll', fixture, transport);
    const discarded = expect(late).rejects.toMatchObject({ code: 'THEATER_MISSING' });
    await vi.waitFor(() => expect(transport).toHaveBeenCalledTimes(1));
    await repo.theaters.delete(renamed);
    finishMock(Response.json(openAi('迟到的响应')));
    await discarded;
    expect((await repo.theaters.list('save-a')).items).toEqual([]);
  });
});

describe('小剧场 V2 · 作品迁移与实际请求', () => {
  it('新建默认八千字，旧设置的明确目标作为自定义数值保留', () => {
    expect(theaterLengths.map(item => item.target)).toEqual([6000, 8000, 10000]);
    const read = (length?: string, customChars?: number) =>
      SettingsSchema.parse({ ...defaultSettings(), theater: { length, customChars } }).theater;
    expect(read()?.length).toBe('eight');
    for (const [length, customChars] of [['short', 1500], ['medium', 3000], ['long', 5000]] as const)
      expect(read(length)).toEqual({ length: 'custom', customChars, perspective: 'follow' });
    expect(read('extra')?.length).toBe('extra');
    expect(read('custom', 7289)?.customChars).toBe(7289);
  });

  it('跟随仅在创建时解析，独立写作设置随备份恢复，切回原生不改正文或主线预设', async () => {
    const { id, version } = builtInPresets[0];
    const overrides = { version, entries: {}, scripts: {}, sampling: { temperature: 0.83 } };
    let settings = JSON.stringify({ enabled: true, selected: id, packages: { [id]: overrides } });
    vi.stubGlobal('localStorage', { getItem: (key: string) => key === presetSettingsKey ? settings : null });
    const { config, vault } = channelSetup();
    const project = await prepareTheater({ title: '', theme: '旧友', stream: true, target: 8000, perspective: 'follow',
      preset: 'follow' }, defaultSettings(), config, vault);
    settings = JSON.stringify({ enabled: false, selected: null, packages: {} });
    const original = await saveBody(await repo.theaters.create('save-a', project, await repo.theaters.getOwner('save-a')));
    expect(original.record.config.preset).toEqual({ id, version, overrides });
    expect(captureTheaterPreset('follow')).toBeUndefined();
    const bytes = await serializeBackup(await repo.exportBackup(['save-a']), 'test');
    expect(bytes).not.toContain(secret);
    const [backup] = (await parseBackup(bytes)).entries;
    if (!backup.ok) throw new Error(backup.error);
    await repo.importBackup(backup, (await repo.compareBackup(backup)).confirmation, { overwrite: true });
    const restored = await repo.theaters.open('save-a', original.record.id);
    expect(restored.record).toEqual(original.record);
    const changed = await repo.theaters.changePreset(restored, captureTheaterPreset('native'));
    expect(changed.record.config).not.toHaveProperty('preset');
    expect(changed.record.body).toBe(content);
    expect(changed.record.background).toEqual(original.record.background);
    expect(captureTheaterPreset('follow')).toBeUndefined();
    await expect(repo.theaters.changePreset(restored, original.record.config.preset)).rejects.toMatchObject({ code: 'THEATER_CONFLICT' });
  });

  it('不向旧作品补写今日主书或背景；备份导入、续写沿用原快照和篇幅', async () => {
    const fixture = await open();
    const saved = await saveBody(fixture.opened);
    const [entry] = await repo.exportBackup(['save-a']);
    const old = structuredClone(saved.record);
    delete old.config.preset;
    delete old.background.worldbook;
    old.background.context = '{"original":"只保留旧档实际截取的部分…"}';
    old.config.prompt = '旧版小说提示词';
    old.config.target = 1500;
    const portable = await serializeBackup([{ ...entry, theaters: [old] }], 'test');
    const [imported] = (await parseBackup(portable)).entries;
    if (!imported.ok) throw new Error(imported.error);
    await repo.importBackup(imported, (await repo.compareBackup(imported)).confirmation, { overwrite: true });
    const opened = await repo.theaters.open('save-a', old.id);
    expect(opened.record).toEqual(old);
    const transport = respond(Response.json(openAi('隔日。')));
    expect(await run(opened, 'continue', fixture, transport)).toMatchObject({ kind: 'saved' });
    expect(transport).toHaveBeenCalledOnce();
    const { messages } = JSON.parse(String(transport.mock.calls[0][1]?.body));
    expect(messages).toHaveLength(2);
    expect(messages[0].content).toBe(old.config.prompt);
    expect(messages[1].content).toContain(old.background.context);
    expect(messages[1].content).toContain('"targetCharacters":1500');
    const after = (await repo.theaters.open('save-a', old.id)).record;
    expect(after.background).toEqual(old.background);
    expect(after.body).toBe(content + '\n\n隔日。');
  });

  it.each(['现代都市', '修仙', '古代王朝', '科幻', '平行世界'])('原生 · %s 的创作单优先于世界书，不夹带结算协议', async genre => {
    const credentials = channelSetup();
    const theme = genre + '，两位旧友互换身份';
    const project = await prepareTheater({ title: '', theme, stream: false, target: 8000, perspective: 'follow' },
      defaultSettings(), credentials.config, credentials.vault);
    const opened = await repo.theaters.create('save-a', project, await repo.theaters.getOwner('save-a'));
    const post = respond(Response.json(openAi('暮色降临。')));
    const result = await run(opened, 'initial', credentials, post);
    expect(result).toMatchObject({ kind: 'saved', value: { record: { body: '暮色降临。' } } });
    expect(post).toHaveBeenCalledOnce();
    const { messages } = JSON.parse(String(post.mock.calls[0][1]?.body));
    expect(messages[0].content).toContain('以玩家的主题和本次创作要求为准');
    expect(messages[0].content).toContain('私有经历供作者参考');
    expect(messages.at(-1).content).toContain(theme);
    expect(JSON.stringify(messages)).not.toMatch(/<GAME_CONTEXT>|affinityChange|SaveEvent|SaveTask|<变量规划>/);
  });

  it('本地 HTTP · 大背景、长篇全文与一次性续写要求只发送一次；上游拒绝不删减、不补发，整篇重写不带前文', async () => {
    const wires: { model: string; messages: { role: string; content: string }[]; max_tokens: number }[] = [];
    let reject = false;
    const server = createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      wires.push(JSON.parse(Buffer.concat(chunks).toString()));
      res.writeHead(reject ? 400 : 200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(reject ? { error: { code: 'context_length_exceeded', message: 'maximum context length exceeded' } }
        : openAi('新的篇章。')));
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('本地模拟服务未启动');
      const credentials = channelSetup();
      credentials.channel.baseUrl = 'http://127.0.0.1:' + address.port + '/v1';
      const state = game('long-save');
      for (let i = 0; i < 16; i++) {
        const id = 'visitor-' + i;
        const person = { ...npc(id), name: '旅客' + i, background: '旧日的经历。'.repeat(600) + '末尾标识' + i };
        state.npc[id] = i < 12 ? { ...person, kind: 'special', detailedBackground: '档案' + i,
          activeGoals: [], habits: [], longTermMemories: [], offscreenTaskIds: [] } : person;
      }
      const entry = { state };
      await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation);
      const before = await repo.loadGame(state.saveId);
      const theme = '从重庆到星际港口';
      const project = await prepareTheater({ title: '', theme, target: 8000, perspective: 'first', stream: false },
        defaultSettings(), credentials.config, credentials.vault);
      const opened = await repo.theaters.create(state.saveId, project, await repo.theaters.getOwner(state.saveId));
      const background = opened.record.background.context;
      expect(background.length).toBeGreaterThan(36_000);
      expect(contextStatistics(theaterMessages(opened.record, 'initial')).estimatedTokens).toBeGreaterThan(16_000);
      const body = '首部标识。' + '茶'.repeat(500_000) + '中段🌏<灯>。' + '海'.repeat(500_000) + '尾部标识。';
      const saved = await saveBody(opened, body);
      const continuation = '换到朋友的视角';
      const result = await run(saved, 'continue', credentials, fetch, { continuation });
      if (result.kind !== 'saved') throw new Error('续写未保存 ' + result.message);
      expect(wires).toHaveLength(1);
      const prompt = wires[0].messages.at(-1)!.content;
      expect(prompt.startsWith(background)).toBe(true);
      expect(wires[0]).toMatchObject({ model: 'story-mock', max_tokens: 32100 });
      for (const person of Object.values(state.npc)) expect(prompt.includes(person.background!)).toBe(true);
      const task = JSON.parse(prompt.split('<THEATER_TASK>\n')[1].split('\n</THEATER_TASK>')[0]);
      expect(task.theme).toBe(theme);
      expect(task.continuation.instruction).toBe(continuation);
      expect(task.continuation.full === body).toBe(true);
      expect(result.value.record.body === body + '\n\n新的篇章。').toBe(true);
      const backup = await serializeBackup(await repo.exportBackup([state.saveId]), 'test');
      const [restored] = (await parseBackup(backup)).entries;
      if (!restored.ok) throw new Error(restored.error);
      expect(restored.theaters).toEqual([result.value.record]);
      reject = true;
      const rejected = await run(result.value, 'continue', credentials, fetch);
      expect(rejected).toMatchObject({ kind: 'failed', message: expect.stringMatching(/400|拒绝/) });
      expect(wires).toHaveLength(2);
      expect(wires[1].messages.at(-1)!.content).not.toContain(continuation);
      expect((await repo.theaters.open(state.saveId, saved.record.id)).record).toEqual(result.value.record);
      reject = false;
      const rewrite = await run(result.value, 'reroll', credentials, fetch);
      expect(rewrite).toMatchObject({ kind: 'saved', value: { record: { body: '新的篇章。', theme } } });
      expect(wires).toHaveLength(3);
      expect(wires[2].messages.at(-1)!.content).toContain(background);
      expect(wires[2].messages.at(-1)!.content).not.toMatch(/首部标识|中段🌏|尾部标识|换到朋友的视角/);
      expect(await repo.loadGame(state.saveId)).toEqual(before);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
});
