import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { changeManualPartner } from '../domain/pureLove/apply';
import { emptyPureLove } from '../domain/pureLove/schema';
import { defaultAiConfig, newChannel, saveAiConfig } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';
import { AiError } from '../services/ai/errors';
import { candidateResponseLimits, stageResponses } from '../services/ai/stageResponses';
import { SaveRepository } from '../services/storage/saveRepository';
import { cancelDiary, canCancelDiary, observeDiaryWriter, resumeDiaries, runDiary } from '../workflows/partnerDiary';
import { game, npc } from './fixtures/game';
import { completeDraft, elapsedVariables, submission } from './fixtures/turn';
import { worldResult } from './fixtures/world';

const saveId = 'save-a';
const key = 'synthetic/private+credential';
const text = '  我的工作终于告一段落了。\r\n\r\n　　今天想早点睡。\n';
const reply = (content: string) => Response.json({ choices: [{ message: { content }, finish_reason: 'stop' }] });
let repo: SaveRepository;
const jobs = () => repo.diaries.list(saveId, null);
const resume = (world = true, timeout = 10) => resumeDiaries(repo.diaries, saveId, null, world, timeout);

beforeEach(async () => { repo = await SaveRepository.open('diary-workflow', new IDBFactory()); });
afterEach(() => {
  vi.unstubAllGlobals();
  repo.close();
});

async function setup(narrative?: string) {
  const state = game();
  state.relationshipMode = 'pureLove';
  state.pureLove = emptyPureLove();
  state.haremGenderPreference = 'any';
  state.npc.a = { ...npc('a'), name: '方宁', age: 30, gender: 'female', appearedInStory: true };
  state.contactNpcIds = ['a'];
  const target = { npcId: 'a', identityKey: state.npc.a.identityKey };
  changeManualPartner(state, target);
  await repo.create(state);
  const diaryRequest = { ...target, segmentId: state.pureLove.activeSegmentId!, reason: '结束了一份工作。' };
  const draft = await completeDraft(repo, { narrative, variables: await elapsedVariables(repo, '一分钟', 60),
    world: { ...worldResult(), diaryRequest } });
  await repo.commitTurn(submission(draft, ''));
  const [queued] = await jobs();
  expect(queued).toMatchObject({ status: 'queued', turnId: draft.turnId });

  const values = new Map<string, string>();
  const storage = {
    getItem: (name: string) => values.get(name) ?? null,
    setItem: (name: string, value: string) => values.set(name, value),
    removeItem: (name: string) => values.delete(name),
  };
  const config = defaultAiConfig(), channel = newChannel();
  config.channels = [channel];
  config.routes.story = { channelId: channel.id, modelId: 'test-model' };
  saveAiConfig(storage, config);
  new CredentialVault(storage, storage).set(channel.id, key);
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('sessionStorage', storage);
  const send = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', send);
  const held = new Set<string>();
  const request = vi.fn(async (name: string, options: LockOptions, run: (lock: { name: string } | null) => Promise<void>) => {
    expect(options.ifAvailable).toBe(true);
    if (held.has(name)) return run(null);
    held.add(name);
    try { return await run({ name }); }
    finally { held.delete(name); }
  });
  vi.stubGlobal('navigator', { locks: { request } });
  const notify = vi.fn();
  vi.stubGlobal('BroadcastChannel', class {
    postMessage = notify;
    close() {}
  });
  return { send, queued, held, request, notify };
}

it('另一页持有任务锁时不认领，释放后才能发送，刷新不重放已归档任务', async () => {
  const { send, queued, held, request, notify } = await setup();
  const lock = 'heijin.diary:' + queued.id;
  held.add(lock);
  await resume();
  expect(request.mock.calls[0][0]).toBe(lock);
  expect(await jobs()).toEqual([queued]);
  expect(send).not.toHaveBeenCalled();
  held.clear();
  send.mockResolvedValueOnce(reply(text));
  await resume();
  await resume();
  expect(send).toHaveBeenCalledTimes(1);
  expect(held.size).toBe(0);
  expect(await jobs()).toEqual([]);
  expect((await repo.load(saveId)).pureLove!.diaries).toMatchObject([{ id: queued.id, body: text }]);
  expect(notify.mock.calls).toEqual([[null], [null]]);
  expect(stageResponses.getSnapshot()).toEqual([]);
});

it('刷新后无人持锁的进行中任务只标为中断，恢复与重入均不发请求，显式重试复用原任务', async () => {
  const { send, queued } = await setup();
  const running = (await repo.diaries.claim(queued))!;
  await resume(false);
  const [failed] = await jobs();
  expect(failed).toMatchObject({ ...running, status: 'failed', error: expect.stringContaining('未自动重发') });
  await resume();
  await runDiary(repo.diaries, failed, 10);
  await runDiary(repo.diaries, queued, 10);
  expect(send).not.toHaveBeenCalled();
  send.mockResolvedValueOnce(reply(text));
  await Promise.all([runDiary(repo.diaries, failed, 10, true), runDiary(repo.diaries, failed, 10, true)]);
  expect(send).toHaveBeenCalledTimes(1);
  expect(JSON.parse(String(send.mock.calls[0][1]?.body)).messages.at(-1)).toEqual({ role: 'user', content: queued.context });
  expect((await repo.load(saveId)).pureLove!.diaries).toMatchObject([{ id: queued.id, turnId: queued.turnId, body: text }]);
});

it('阅读页关闭后停止等待，只有写作锁释放且仍为原尝试时才能标为中断', async () => {
  const { send, queued, request } = await setup();
  const original = (await repo.diaries.claim(queued))!;
  const reader = new AbortController();
  request.mockImplementationOnce(async (name, options, run) => {
    expect(name).toBe('heijin.diary:' + original.id);
    expect(options.signal).toBe(reader.signal);
    reader.abort();
    await run({ name });
  });
  await observeDiaryWriter(repo.diaries, saveId, null, original, reader.signal);
  expect(await jobs()).toEqual([original]);
  await repo.diaries.fail(original, '中断');
  const retry = (await repo.diaries.claim((await jobs())[0]))!;
  request.mockImplementation(async (name, _options, run) => run({ name }));
  await observeDiaryWriter(repo.diaries, saveId, null, original, new AbortController().signal);
  expect(await jobs()).toEqual([retry]);
  await observeDiaryWriter(repo.diaries, saveId, null, retry, new AbortController().signal);
  expect(await jobs()).toMatchObject([{ ...retry, status: 'failed', error: expect.stringContaining('未自动重发') }]);
  expect(send).not.toHaveBeenCalled();
});

it('World 关闭不启动自动队列，自动写作关闭后旧调度失效，手动任务仍可恢复', async () => {
  const { send, queued } = await setup();
  await resume(false);
  expect(await jobs()).toEqual([queued]);
  await repo.diaries.setAutomatic(saveId, null, false);
  await runDiary(repo.diaries, queued, 10);
  expect(send).not.toHaveBeenCalled();
  const manual = (await repo.diaries.manual(saveId, null))!;
  send.mockResolvedValueOnce(reply(text));
  await resume(false);
  expect(send).toHaveBeenCalledTimes(1);
  expect((await repo.load(saveId)).pureLove!.diaries).toMatchObject([{ id: manual.id, body: text }]);
});

it('一篇日记在途时可关闭自动写作并继续结算三回合，旧日记只追加到原来源', async () => {
  const { send, queued, held } = await setup('方宁收拾好行李。');
  let release!: (response: Response) => void, started!: () => void;
  const sent = new Promise<void>(resolve => { started = resolve; });
  send.mockImplementationOnce(() => new Promise<Response>(resolve => { release = resolve; started(); }));
  const pending = resume();
  await Promise.race([sent, pending]);
  expect(send).toHaveBeenCalledTimes(1);
  try {
    await repo.diaries.setAutomatic(saveId, null, false);
    for (let i = 0; i < 3; i++) {
      await repo.bindTurnAction((await repo.loadDraft(saveId))!, '继续前行', true, true);
      const draft = await completeDraft(repo, { variables: await elapsedVariables(repo, '前行一分钟', 60) });
      const saved = await repo.commitTurn(submission(draft, ''));
      expect(saved.state.turnNumber).toBe(i + 2);
      expect(saved.state.pureLove!.diaries).toEqual([]);
      await resume();
      expect(held).toEqual(new Set(['heijin.diary:' + queued.id]));
      expect(send).toHaveBeenCalledTimes(1);
    }
  } finally {
    release(reply(text));
    await pending;
  }
  expect(held.size).toBe(0);
  expect(await jobs()).toEqual([]);
  expect((await repo.load(saveId)).pureLove).toMatchObject({
    autoDiary: false, diaries: [{ id: queued.id, turnId: queued.turnId, at: queued.at, body: text }],
  });
});

it('上游上下文超限时保留完整正文并提示玩家，只有手动重试才再次发送原快照', async () => {
  const narrative = '方宁把交接材料整理好了。' + '一页又一页。'.repeat(300) + '最后关上灯。';
  const { send, queued } = await setup(narrative);
  send.mockResolvedValueOnce(new Response(JSON.stringify({ error: {
    code: 'context_length_exceeded', type: 'invalid_request_error', message: text + key,
  } }), { status: 400 }));
  const before = await repo.load(saveId);
  await resume();
  await resume();
  expect(send).toHaveBeenCalledTimes(1);
  const [failed] = await jobs();
  expect(failed).toMatchObject({ ...queued, status: 'failed', error: expect.stringContaining('上下文') });
  expect(failed.error).toContain('日记正文参考回合数');
  expect(failed.error).not.toContain(text);
  expect(failed.error).not.toContain(key);
  expect(await repo.load(saveId)).toEqual(before);
  const body = JSON.parse(String(send.mock.calls[0][1]?.body));
  expect(JSON.parse(body.messages.at(-1).content).narrativeTurns).toEqual([
    expect.objectContaining({ turnId: queued.turnId, narrative }),
  ]);
  send.mockResolvedValueOnce(reply(text));
  await runDiary(repo.diaries, failed, 10, true);
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[1][1]?.body).toEqual(send.mock.calls[0][1]?.body);
  expect((await repo.load(saveId)).pureLove!.diaries).toMatchObject([{ id: queued.id, body: text }]);
});

it('HTTP 413 提示请求体过大，保留原任务且不自动重发', async () => {
  const { send, queued } = await setup();
  send.mockResolvedValueOnce(new Response(text + key, { status: 413 }));
  await resume();
  await resume();
  expect(send).toHaveBeenCalledTimes(1);
  const [failed] = await jobs();
  expect(failed).toMatchObject({ ...queued, status: 'failed', error: expect.stringContaining('请求过大') });
  expect(failed.error).not.toContain(key);
  expect(failed.error).not.toContain(text);
});

it.each(['network', 'rate_limit'] as const)('%s 不重发、不改游戏变量，放弃后可按新设置手动生成', async code => {
  const { send, queued, held } = await setup('方宁回家了。');
  const before = await repo.load(saveId);
  if (code === 'network') send.mockRejectedValueOnce(new TypeError('连接中断'));
  else send.mockResolvedValueOnce(Response.json({ error: { message: text + key } }, { status: 429 }));
  await resume();
  await resume();
  expect(send).toHaveBeenCalledTimes(1);
  expect(held.size).toBe(0);
  const [failed] = await jobs();
  expect(failed).toMatchObject({ ...queued, status: 'failed', error: new AiError(code).message });
  expect(await repo.load(saveId)).toEqual(before);
  expect(await repo.diaries.discardFailed(saveId, null, failed)).toBe(true);
  expect(await repo.diaries.manual(saveId, null, queued, 0)).toBeDefined();
  send.mockResolvedValueOnce(reply(text));
  await resume();
  expect(send).toHaveBeenCalledTimes(2);
  const body = JSON.parse(String(send.mock.calls[1][1]?.body));
  expect(JSON.parse(body.messages.at(-1).content)).toMatchObject({ diaryReferenceTurns: 0, narrativeTurns: [] });
  expect(await jobs()).toEqual([]);
  expect((await repo.load(saveId)).pureLove!.diaries).toMatchObject([{ body: text }]);
});

it('普通参数错误不被误报为上下文超限，不展示上游错误原文', async () => {
  const { send } = await setup();
  send.mockResolvedValueOnce(Response.json({ error: {
    code: 'invalid_parameter', message: 'temperature ' + text + key,
  } }, { status: 400 }));
  await resume();
  expect(send).toHaveBeenCalledTimes(1);
  expect(await jobs()).toMatchObject([{ status: 'failed', error: new AiError('rejected').message }]);
});

it.each(['timeout', 'cancelled'] as const)('%s 中止传输并释放锁，迟到结果不归档，自动恢复不重发', async code => {
  const { send, queued, held } = await setup();
  let finish!: (response: Response) => void, started!: () => void;
  const sent = new Promise<void>(resolve => { started = resolve; });
  send.mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve; started(); }));
  const pending = resume(true, code === 'timeout' ? 0.01 : 10);
  if (code === 'cancelled') {
    await Promise.race([sent, pending]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(canCancelDiary(queued.id)).toBe(true);
    await resume();
    expect((await jobs())[0].status).toBe('running');
    cancelDiary(queued.id);
  }
  await pending;
  expect(send.mock.calls[0][1]?.signal?.aborted).toBe(true);
  expect(held.size).toBe(0);
  expect(canCancelDiary(queued.id)).toBe(false);
  finish(reply(text));
  await resume();
  expect(send).toHaveBeenCalledTimes(1);
  expect(await jobs()).toMatchObject([{ id: queued.id, status: 'failed', error: new AiError(code).message }]);
  expect((await repo.load(saveId)).pureLove!.diaries).toEqual([]);
});

it.each([
  ['超出通用响应上限', () => '字'.repeat(candidateResponseLimits.text + 1), 'output_limit'],
  ['回显凭据', () => text + key, 'invalid_output'],
  ['回显编码凭据', () => text + encodeURIComponent(key), 'invalid_output'],
] as const)('%s 不归档且不保留失败内容', async (_, output, code) => {
  const { send, queued } = await setup();
  send.mockResolvedValueOnce(reply(output()));
  await resume();
  await resume();
  expect(send).toHaveBeenCalledTimes(1);
  const [failed] = await jobs();
  expect(failed).toEqual({ ...queued, attempt: expect.any(String), status: 'failed', error: new AiError(code).message });
  expect((await repo.load(saveId)).pureLove!.diaries).toEqual([]);
  expect(stageResponses.getSnapshot()).toEqual([]);
});

it('修正时钟后失败任务的来源已在未来，重试不发请求并通知目录重读可用操作', async () => {
  const { send, queued, notify } = await setup();
  const running = (await repo.diaries.claim(queued))!;
  await repo.diaries.fail(running, '已中断');
  const [failed] = await jobs();
  const base = await repo.loadVariableSnapshot(saveId);
  await repo.savePlayerVariables(base, { ...base.state, worldClock: game().worldClock });
  await runDiary(repo.diaries, failed, 10, true);
  await resume();
  expect(send).not.toHaveBeenCalled();
  expect(await jobs()).toEqual([]);
  expect(await repo.diaries.status(await repo.load(saveId), null, {})).toMatchObject({
    target: { turnId: queued.turnId, segmentId: queued.segmentId },
  });
  expect(notify.mock.calls).toEqual([[null]]);
});
