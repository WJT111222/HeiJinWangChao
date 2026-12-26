import { incidentFromLog, previewIncidents } from '../services/feedback/incidents';
import { FeedbackCorrelation } from '../services/feedback/report';
import { runtimeLogEvent } from '../ui/game/runtimeLog';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { npc } from './fixtures/game';
import { worldState, worldResult } from './fixtures/world';
import { completeDraft, elapsedVariables, submission } from './fixtures/turn';
import { SaveRepository } from '../services/storage/saveRepository';
import { parseBackup, serializeBackup } from '../services/storage/backup';
import { AiClient } from '../services/ai/client';
import { newChannel, defaultAiConfig } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';
import { defaultSettings } from '../ui/settings/model';
import { StageGuard } from '../workflows/stageGuard';
import { sendGroupChat } from '../workflows/groupChat';
import { expandBook, refreshBook } from '../workflows/blackbook';
import { bookSources } from '../domain/blackbook';
import { composePrompt } from '../prompts/composer';
import { sentContext } from './fixtures/contextAssertions';
import { type GroupAction } from '../domain/phoneGroup';
import { chatBase } from '../domain/phone';
import { frozenChatContext } from '../prompts/phoneContext';
import { groupTranscript } from '../prompts/phoneKnowledge';
import { parseWorld } from '../services/validation/aiOutputs';
import { commandsForPhase } from '../domain/stageCommands';
import type { DomainCommand } from '../domain/commands';

let repo: SaveRepository;
const channel = { ...newChannel(), defaultModel: 'fixture' };
const config = defaultAiConfig();
config.channels.push(channel);
config.routes.story = { channelId: channel.id, modelId: 'fixture' };
const vault = new CredentialVault(
  { getItem: () => 'synthetic-key-only', setItem() {}, removeItem() {} },
  { getItem: () => null, setItem() {}, removeItem() {} },
);
const settings = defaultSettings();
const groupId = crypto.randomUUID(),
  members = ['npc-a', 'scene'];
const create: GroupAction = { type: 'create', invitees: members, name: '渡口', category: '工作' };
const responses = (value: unknown) => ({
  protocol: 'openai' as const,
  model: 'fixture',
  text: JSON.stringify(value),
  diagnostics: [],
});
const seed = (n: number): Extract<DomainCommand, { type: 'SeedTopic' }> => ({
  type: 'SeedTopic',
  commandId: 'seed-' + n,
  evidence: '城市街景',
  related: n === 1,
  title: '渡口市集' + n,
  summary: '有人在堤边摆摊。',
  expiresAt: '2099-01-01T00:00:00Z',
});
async function input() {
  const { state, draft, instance } = await repo.loadGame('save-a');
  return { state, draft, instance: instance ?? null, settings, config, vault };
}
beforeEach(async () => {
  repo = await SaveRepository.open('step-five', new IDBFactory());
  const state = worldState();
  state.npc.extra = { ...npc('extra'), phoneContact: {status:'known'} };
  for (const id of members) {
    state.npc[id].phoneContact = { status: 'known' };
    state.npc[id].background = 'PRIVATE_' + id;
  }
  await repo.create(state);
  await repo.commitTurn(submission(await completeDraft(repo), ''));
});
afterEach(() => {
  repo.close();
  vi.restoreAllMocks();
});

function model() {
  const client = new AiClient();
  const calls = vi.spyOn(client, 'generate').mockImplementation(async (_route, messages) => {
    const data = JSON.parse(messages.at(-1)!.content);
    if (!data.npc) return responses([...members].reverse().map((npcId) => ({ npcId, status: 'reply' })));
    const npcId = data.npc.id;
    return responses(
      data.group.action.type === 'message'
        ? { npcId, status: 'replied', text: '  原文 ' + npcId + '\n' }
        : { npcId, status: 'joined' },
    );
  });
  return { client, calls };
}
it('建群、独立回复、冻结、v7 恢复、三段结算和撤回保留顺序、原文与角色边界', async () => {
  const { client, calls } = model(),
    start = await input();
  await sendGroupChat(repo, new StageGuard(), { ...start, groupId, action: create }, client);
  const waiting = await sendGroupChat(
    repo,
    new StageGuard(),
    { ...(await input()), groupId, action: { type: 'message', text: '  同步安排。\n' } },
    client,
  );
  expect((await repo.load('save-a')).phone).toEqual(start.state.phone);
  expect(calls).toHaveBeenCalledTimes(5);
  const wires = calls.mock.calls.map(([, m]) => m.at(-1)!.content);
  expect(wires[2]).not.toMatch(/PRIVATE_|knownInformation|memories/);
  for (const i of [0, 1, 3, 4]) {
    const id = JSON.parse(wires[i]).npc.id;
    expect(wires[i]).toContain('PRIVATE_' + id);
    expect(wires[i]).not.toContain('PRIVATE_' + members.find((n) => n !== id));
  }
  expect(JSON.parse(wires[4]).preceding[0].text).toBe('  原文 scene\n');
  const bound = await repo.bindTurnAction(waiting, '在窗边等候', true, true, true);
  expect(bound.phoneFreeze!.ids).toHaveLength(6);
  for (const stage of ['story', 'entities'] as const)
    expect(frozenChatContext(start.state, bound, stage).PHONE_CHAT?.groupOperations).toEqual(
      bound.phonePending,
    );
  const backup = await serializeBackup(await repo.exportBackup(['save-a']), 'group-test');
  expect(JSON.parse(backup).version).toBe(7);
  const [entry] = (await parseBackup(backup)).entries;
  if (!entry.ok) throw Error(entry.error);
  const copy = await SaveRepository.open('copy', new IDBFactory());
  try {
    await copy.importBackup(entry, (await copy.compareBackup(entry)).confirmation);
    expect((await copy.loadDraft('save-a'))?.phoneFreeze).toEqual(bound.phoneFreeze);
    expect((await copy.loadDraft('save-a'))?.phonePending).toEqual(bound.phonePending);
  } finally {
    copy.close();
  }
  await expect(
    sendGroupChat(
      repo,
      new StageGuard(),
      { ...(await input()), groupId, action: { type: 'leave' } },
      client,
    ),
  ).rejects.toMatchObject({ code: 'PHONE_TARGET' });
  const ready = await completeDraft(repo, {
    variables: await elapsedVariables(repo, '在窗边等候', 60),
    world: worldResult([seed(1)]),
  });
  const commit = submission(ready, ''),
    done = await repo.commitTurn(commit);
  const group = done.state.phone.groups![groupId];
  expect(group.members).toEqual(members);
  expect(group.history[1].outcomes.map((o) => o.npcId)).toEqual([...members].reverse());
  expect(done.state.phone.topics).toHaveLength(1);
  expect((await repo.commitTurn(commit)).replayed).toBe(true);
  const undone = await repo.undoTurn({
    saveId: 'save-a',
    expectedRevision: done.state.revision,
    expectedDraft: done.draft,
    operationId: 'back',
  });
  expect(undone.state.phone).toEqual(start.state.phone);
  expect(undone.draft.phonePending).toEqual(waiting.phonePending);
});
it.each([undefined, 2] as const)('群聊上限 %s 保留调度顺序，多出的成员未读且不请求', async limit => {
  const order = ['extra','scene','npc-a'];
  const client = new AiClient();
  const calls = vi.spyOn(client,'generate').mockImplementation(async (snapshot,messages) => {
    expect(snapshot).toMatchObject({stage:'phone',model:'group-model'});
    const data = JSON.parse(messages.at(-1)!.content);
    return responses(!data.npc ? order.map(npcId=>({npcId,status:'reply'}))
      : data.group.action.type === 'create' ? {npcId:data.npc.id,status:'joined'}
      : {npcId:data.npc.id,status:'replied',text:'已收到'});
  });
  const groupConfig = {...config,routes:{...config.routes,phoneGroup:{mode:'independent' as const,channelId:channel.id,modelId:'group-model'}}};
  const options = {groupId,config:groupConfig,settings:{...settings,phone:{loanReminderDays:3,groupReplyLimit:limit}}};
  await sendGroupChat(repo,new StageGuard(),{...(await input()),...options,action:{...create,invitees:order}},client);
  calls.mockClear();
  const waiting = await sendGroupChat(repo,new StageGuard(),{...(await input()),...options,action:{type:'message',text:'集合'}},client);
  expect(calls).toHaveBeenCalledTimes(1+(limit ?? 3));
  const group = chatBase((await input()).state,waiting.phonePending!,'preview').phone.groups![groupId];
  expect(group.history.at(-1)!.outcomes.map(({npcId,status})=>[npcId,status])).toEqual(order.map((id,index)=>[id,index < (limit ?? 3) ? 'replied' : 'unread']));
});
it('失败、取消和过期请求均不留下半组回执；拒绝及退出保存在草稿内', async () => {
  const { client, calls } = model(),
    start = await input();
  calls
    .mockResolvedValueOnce(responses({ npcId: 'npc-a', status: 'joined' }))
    .mockRejectedValueOnce(Error('offline'));
  await expect(
    sendGroupChat(repo, new StageGuard(), { ...start, groupId, action: create }, client),
  ).rejects.toThrow();
  expect((await input()).draft).toEqual(start.draft);
  let resume!: () => void, entered!: () => void;
  const arrived = new Promise<void>((r) => {
    entered = r;
  });
  calls.mockImplementationOnce(async () => {
    entered();
    await new Promise<void>((r) => {
      resume = r;
    });
    return responses({ npcId: 'npc-a', status: 'joined' });
  });
  const guard = new StageGuard();
  const work = sendGroupChat(repo, guard, { ...start, groupId, action: create }, client);
  await arrived;
  guard.cancel();
  resume();
  await expect(work).rejects.toThrow();
  expect((await input()).draft).toEqual(start.draft);
  calls
    .mockResolvedValueOnce(responses({ npcId: 'npc-a', status: 'joined' }))
    .mockResolvedValueOnce(responses({ npcId: 'scene', status: 'refused' }));
  const waiting = await sendGroupChat(
    repo,
    new StageGuard(),
    { ...(await input()), groupId, action: create },
    client,
  );
  expect(chatBase(start.state, waiting.phonePending!, 'preview').phone.groups![groupId].members).toEqual(
    ['npc-a'],
  );
  await expect(
    sendGroupChat(repo, new StageGuard(), { ...start, groupId, action: create }, client),
  ).rejects.toMatchObject({ code: 'DRAFT_CONFLICT' });
  await sendGroupChat(
    repo,
    new StageGuard(),
    { ...(await input()), groupId, action: { type: 'invite', invitees: ['scene'] } },
    client,
  );
  calls
    .mockResolvedValueOnce(
      responses([
        { npcId: 'scene', status: 'reply' },
        { npcId: 'npc-a', status: 'later' },
      ]),
    )
    .mockResolvedValueOnce(responses({ npcId: 'scene', status: 'left' }));
  const last = await sendGroupChat(
    repo,
    new StageGuard(),
    { ...(await input()), groupId, action: { type: 'message', text: '星期五见。' } },
    client,
  );
  expect(chatBase(start.state, last.phonePending!, 'preview').phone.groups![groupId].members).toEqual([
    'npc-a',
  ]);
});
it('阶段三每回合零到五条，整批展开与点赞只写本机，时间线回退过滤已撤销种子', async () => {
  expect(commandsForPhase('entities', 'regular')).not.toContain('SeedTopic');
  expect(commandsForPhase('scene', 'regular')).not.toContain('SeedTopic');
  expect(commandsForPhase('offscreen', 'opening')).not.toContain('SeedTopic');
  const { state, draft } = await input();
  await repo.bindTurnAction(draft!, '在窗边等候', true, true, true);
  const five = Array.from({ length: 5 }, (_, i) => seed(i));
  const ready = await completeDraft(repo, {
    variables: await elapsedVariables(repo, '在窗边等候', 60),
    world: worldResult(five),
  });
  expect(() => parseWorld(JSON.stringify(worldResult([...five, seed(6)])), state, ready)).toThrow();
  const done = await repo.commitTurn(submission(ready, ''));
  const live = await input();
  const sources = bookSources(live.state, live.instance).topics;
  expect(sources).toHaveLength(5);
  const client = new AiClient();
  const post = {
    author: '沿江人',
    title: '市集',
    subtitle: '江岸',
    body: '只是城市氛围。',
    tags: ['集市'],
    at: live.state.worldClock,
    location: '江边',
    likes: 1,
    saves: 2,
    comments: [],
  };
  const calls = vi
    .spyOn(client, 'generate')
    .mockResolvedValue(responses(sources.map((_, index) => ({ index, post }))));
  const routed = {...live, config: {...config,routes:{...config.routes,blackbook:{mode:'independent' as const,channelId:channel.id,modelId:'book-model'}}}};
  const first = await expandBook(repo, new StageGuard(), routed, sources, client);
  expect(calls.mock.calls[0][0]).toMatchObject({stage:'phone',model:'book-model'});
  expect(Object.keys(first)).toHaveLength(5);
  await repo.books.like(sources[0].key, 'post');
  expect(
    (await expandBook(repo, new StageGuard(), live, sources, client))[sources[0].key].liked,
  ).toEqual(['post']);
  expect(calls).toHaveBeenCalledTimes(1);
  const file = await serializeBackup(await repo.exportBackup(['save-a']), 'book');
  expect(file).not.toContain(post.body);
  expect((await input()).state).toEqual(live.state);
  const undone = await repo.undoTurn({
    saveId: 'save-a',
    expectedRevision: done.state.revision,
    expectedDraft: done.draft,
    operationId: 'book-back',
  });
  expect(bookSources(undone.state, live.instance).topics).toEqual([]);
  await expect(expandBook(repo, new StageGuard(), live, sources, client)).rejects.toMatchObject({
    code: 'DRAFT_CONFLICT',
  });
  expect(calls).toHaveBeenCalledTimes(1);
});

it.each([60, 86400])('场外出站话题规则按经过的游戏时间选数量 · %s 秒', async seconds => {
  const { state, draft } = await input();
  const action = '在窗边等候';
  await repo.bindTurnAction(draft!, action, true, true, true);
  const ready = await completeDraft(repo, { variables: await elapsedVariables(repo, action, seconds) });
  const { messages } = await composePrompt({ stage: 'world', mode: 'regular', state, draft: ready, userInput: action, settings });
  const { TIME_WINDOW, COMMAND_CATALOG } = sentContext(messages);
  const { from, to } = TIME_WINDOW as { from: string; to: string };
  expect(Date.parse(to) - Date.parse(from)).toBe(seconds * 1000);
  expect(JSON.stringify(COMMAND_CATALOG)).toContain('按 TIME_WINDOW 的游戏时间跨度定数量，短则少写或不写，长可多写');
});

it('手动刷新先核对正式时间线，取消和无效输出均保留本机帖子与点赞', async () => {
  const live = await input();
  const { saveId } = live.state;
  const post = {
    author: '沿江人', title: '夜市', subtitle: '江岸', body: '新一批城市见闻。', tags: [],
    at: live.state.worldClock, location: '江边', likes: 0, saves: 0, comments: [],
  };
  const posts = [post, { ...post, title: '渡口' }, { ...post, title: '园林' }];
  const client = new AiClient();
  const calls = vi.spyOn(client, 'generate').mockResolvedValueOnce(responses(posts));
  const batch = await refreshBook(repo, new StageGuard(), live, client);
  expect(calls).toHaveBeenCalledTimes(1);
  expect(JSON.parse(calls.mock.calls[0][1].at(-1)!.content)).toEqual({
    worldClock: live.state.worldClock, city: '重庆', topics: [],
  });
  expect(batch.map(row => row.post)).toEqual(posts);
  const liked = await repo.books.likeRefreshed(saveId, batch[0].batchId, batch[0].index, 'post');
  const expected = [liked, ...batch.slice(1)];
  expect(liked.liked).toEqual(['post']);
  expect(await repo.books.refreshed(saveId)).toEqual(expected);

  calls.mockResolvedValueOnce(responses([{ title: '字段缺失' }]));
  const rejected = refreshBook(repo, new StageGuard(), live, client);
  await expect(rejected).rejects.toMatchObject({
    code: 'invalid_output', details: { fieldPath: 'blackbook.refresh.posts' },
  });
  const error = await rejected.catch((e: unknown) => e);
  const row = runtimeLogEvent(1, 'blackbook-refresh', 'failed', error);
  new FeedbackCorrelation().record(row, saveId, live.draft?.turnId, error);
  expect(previewIncidents([incidentFromLog(row)!]).attachments)
    .toEqual([{ errorRef: 1, content: responses([{ title: '字段缺失' }]).text }]);
  let markStarted!: () => void;
  const started = new Promise<void>(resolve => { markStarted = resolve; });
  let finish!: (response: ReturnType<typeof responses>) => void;
  const fetched = new Promise<ReturnType<typeof responses>>(resolve => { finish = resolve; });
  calls.mockImplementationOnce(() => {
    markStarted();
    return fetched;
  });
  const guard = new StageGuard();
  const cancelled = refreshBook(repo, guard, live, client);
  await started;
  guard.cancel();
  finish(responses([{ ...post, title: '取消的数据' }, ...posts.slice(1)]));
  await expect(cancelled).rejects.toMatchObject({ code: 'cancelled' });
  expect(await repo.books.refreshed(saveId)).toEqual(expected);

  const stale = { ...live, state: { ...live.state, revision: live.state.revision + 1 } };
  await expect(refreshBook(repo, new StageGuard(), stale, client)).rejects.toMatchObject({ code: 'DRAFT_CONFLICT' });
  expect(await repo.books.refreshed(saveId)).toEqual(expected);
  expect(calls).toHaveBeenCalledTimes(3);
  expect((await input()).state).toEqual(live.state);
});

it.each([
  { wrapped: true, count: 2, expected: ['夜市 1'] },
  { wrapped: false, count: 2, expected: ['夜市 0', '夜市 1'] },
  { wrapped: false, count: 4, expected: ['夜市 0', '夜市 1', '夜市 2'] },
])('刷新从说明或代码块提取并保留前三条有效帖子 · $count 条', async ({ wrapped, count, expected }) => {
  const live = await input();
  const client = new AiClient();
  const post = {
    author: '沿江人', subtitle: '江岸', body: '原文包含 ]、{ 和引号 "，还有\n代码符号 `。',
    tags: [], at: live.state.worldClock, location: '江边', likes: 0, saves: 0, comments: [],
  };
  const valid = Array.from({ length: count }, (_, index) => ({ ...post, title: '夜市 ' + index }));
  const rows = wrapped ? [{ title: '字段缺失' }, ...valid.slice(1)] : valid;
  const reply = JSON.stringify(rows);
  const text = wrapped
    ? '按你的要求 [手机动态]：\n```JSON\n' + reply + '\n```\n（以上为故事氛围。）'
    : '以下是今天的见闻 [1]。\n' + reply + '\n整理完毕。';
  const calls = vi.spyOn(client, 'generate').mockResolvedValue({ ...responses(null), text });
  const batch = await refreshBook(repo, new StageGuard(), live, client);
  expect(batch.map(row => row.post.title)).toEqual(expected);
  expect(batch.every(row => row.post.body === post.body)).toBe(true);
  expect(await repo.books.refreshed(live.state.saveId)).toEqual(batch);
  expect(calls).toHaveBeenCalledTimes(1);
});

it('刷新支持单篇对象，坏 JSON 和无有效帖使用不同诊断并保留缓存', async () => {
  const live = await input(), client = new AiClient();
  const post = { author:'沿江人',title:'夜市',subtitle:'江岸',body:'夜市见闻',tags:[],at:live.state.worldClock,
    location:'江边',likes:0,saves:0,comments:[] };
  const calls = vi.spyOn(client, 'generate').mockResolvedValueOnce(responses(post))
    .mockResolvedValueOnce({ ...responses(null), text: '以下是未完成 JSON\n[{"title":"半截"}' })
    .mockResolvedValueOnce(responses([]));
  const original = await refreshBook(repo, new StageGuard(), live, client);
  expect(original.map(item => item.post)).toEqual([post]);
  await expect(refreshBook(repo, new StageGuard(), live, client)).rejects.toMatchObject({
    code:'invalid_output', details:{ fieldPath:'blackbook.refresh.json' },
  });
  await expect(refreshBook(repo, new StageGuard(), live, client)).rejects.toMatchObject({
    code:'invalid_output', details:{ fieldPath:'blackbook.refresh.posts' },
  });
  expect(await repo.books.refreshed(live.state.saveId)).toEqual(original);
  expect(calls).toHaveBeenCalledTimes(3);
});

it('刷新保留省略回复、标签或评论的帖子，跳过列表类型错误的帖子', async () => {
  const live = await input(), client = new AiClient();
  const post = { author: '沿江人', title: '市集', subtitle: '江岸', body: '沿江动态',
    at: live.state.worldClock, location: '江边', likes: 0, saves: 0 };
  const comment = { author: '路人', text: '周末也开吗？', at: post.at, region: '重庆', likes: 0, byAuthor: false };
  const calls = vi.spyOn(client, 'generate').mockResolvedValueOnce(responses([
    { ...post, title: '回复类型错误', tags: [], comments: [{ ...comment, replies: '不是数组' }] },
    { ...post, tags: ['市集'], comments: [comment] },
    { ...post, title: '渡口' },
  ]));
  const batch = await refreshBook(repo, new StageGuard(), live, client);
  expect(batch.map(row => row.post)).toEqual([
    { ...post, tags: ['市集'], comments: [{ ...comment, replies: [] }] },
    { ...post, title: '渡口', tags: [], comments: [] },
  ]);
  expect(await repo.books.refreshed(live.state.saveId)).toEqual(batch);
  expect(calls).toHaveBeenCalledTimes(1);
});

it('展开逐条按索引写入，保留已有点赞和未返回话题，失败诊断不触发重发', async () => {
  const start = await input();
  await repo.bindTurnAction(start.draft!, '在窗边等候', true, true, true);
  await repo.commitTurn(submission(await completeDraft(repo, { world: worldResult([seed(0), seed(1), seed(2), seed(3)]) }), ''));
  const live = await input();
  const sources = bookSources(live.state, live.instance).topics;
  expect(sources).toHaveLength(4);
  const post = { author:'沿江人',title:'市集',subtitle:'江岸',body:'沿江动态',tags:[],at:live.state.worldClock,
    location:'江边',likes:0,saves:0,comments:[] };
  const client = new AiClient(), calls = vi.spyOn(client, 'generate').mockResolvedValueOnce(responses({ index:0, post }));
  await expandBook(repo, new StageGuard(), live, [sources[0]], client);
  const liked = await repo.books.like(sources[0].key, 'post');
  const comment = { author: '路人', text: '周末也开吗？', at: post.at, region: '重庆', likes: 0, byAuthor: false };
  const rows = [
    { index: 0, post: { ...post, title: '回复类型错误', comments: [{ ...comment, replies: '不是数组' }] } },
    { index: 1, post: { ...post, title: '保留这个', comments: [comment] } },
    { index: 1, post: { ...post, title: '重复索引' } },
    { index: 30, post },
  ];
  calls.mockResolvedValueOnce({ ...responses(null), text: '列出正文\n```json\n' + JSON.stringify({ posts: rows }) + '\n```\n结束。' });
  const partial = await expandBook(repo, new StageGuard(), live, sources, client);
  expect(partial).toEqual({
    [sources[0].key]: liked,
    [sources[2].key]: { post: { ...post, title: '保留这个', comments: [{ ...comment, replies: [] }] }, liked: [] },
  });
  expect(JSON.parse(calls.mock.calls[1][1].at(-1)!.content).topics.map((topic: { title:string }) => topic.title))
    .toEqual(sources.slice(1).map(source => source.title));
  expect(calls).toHaveBeenCalledTimes(2);
  calls.mockResolvedValueOnce(responses([{ index: 0, post: {} }]));
  await expect(expandBook(repo, new StageGuard(), live, sources, client)).rejects.toMatchObject({
    code:'invalid_output', details:{ fieldPath:'blackbook.expand.posts' },
  });
  calls.mockResolvedValueOnce({ ...responses(null), text: '无法生成完整的 JSON。' });
  await expect(expandBook(repo, new StageGuard(), live, sources, client)).rejects.toMatchObject({
    code:'invalid_output', details:{ fieldPath:'blackbook.expand.json' },
  });
  expect(await repo.books.read(sources.map(source => source.key))).toEqual(partial);
  expect(calls).toHaveBeenCalledTimes(4);
  expect((await input()).state).toEqual(live.state);
});

it('恢复群聊所在历史节点只消费完全匹配的操作，恢复较早分支时按玩家选择处理', async () => {
  const { client } = model();
  const pending = await sendGroupChat(
    repo,
    new StageGuard(),
    { ...(await input()), groupId, action: create },
    client,
  );
  const before = await repo.history.create('save-a', '群聊前');
  await repo.bindTurnAction(pending, '等一分钟', true, true, true);
  const ready = await completeDraft(repo, { variables: await elapsedVariables(repo, '等一分钟', 60) });
  const done = await repo.commitTurn(submission(ready, ''));
  const after = await repo.history.create('save-a', '群聊后');
  await repo.undoTurn({
    saveId: 'save-a',
    expectedRevision: done.state.revision,
    expectedDraft: done.draft,
    operationId: 'restore-chat',
  });
  const target = await repo.history.preview('save-a', { kind: 'manual', id: after.id });
  const restored = await repo.history.restore(
    target.confirmation,
    '在窗边稍候',
    true,
    true,
    true,
    'keep',
  );
  expect(restored.state.phone.groups![groupId].history).toHaveLength(1);
  expect(restored.draft.phonePending ?? []).toEqual([]);
  await repo.deleteDraft('save-a', restored.draft.draftRevision, restored.draft, restored.instance);
  await sendGroupChat(
    repo,
    new StageGuard(),
    { ...(await input()), groupId, action: { type: 'leave' } },
    client,
  );
  const older = () => repo.history.preview('save-a', { kind: 'manual', id: before.id });
  const selection = await older();
  await expect(
    repo.history.restore(selection.confirmation, '在窗边稍候', true, true, true, 'keep'),
  ).rejects.toMatchObject({ code: 'PHONE_CONFLICT' });
  expect((await input()).draft?.phonePending).toHaveLength(1);
  const returned = await repo.history.restore(
    (await older()).confirmation,
    '在窗边稍候',
    true,
    true,
    true,
    'discard',
  );
  expect(returned.state.phone.groups).toBeUndefined();
  expect(returned.draft.phonePending ?? []).toEqual([]);
});

it('自定义城市、主势力、后宫成员与群聊共存时，四段请求各自只装配所需上下文和命令', async () => {
  const { phoneGame } = await import('./fixtures/phone');
  const { talentPromptInput } = await import('./fixtures/talentPrompt');
  const { composePrompt } = await import('../prompts/composer');
  const { freezeChat } = await import('../domain/phoneChat');
  const { GameStateSchema } = await import('../domain/state');
  const state = phoneGame();
  state.openingCityId = 'cn-320500';
  state.openingCityProfile = { name: '苏州', region: '江苏', intro: '古城水巷' };
  state.locations['cn-320500'] = { id: 'cn-320500', name: '苏州' };
  for (const person of Object.values(state.npc)) if (person.onScene) person.locationId = 'cn-320500';
  state.protagonist.locationId = 'cn-320500';
  const audience = ['partner', 'colleague'];
  const row = {
    kind: 'group' as const,
    id: groupId,
    groupId,
    at: state.worldClock,
    baseTurnId: 'evening',
    action: { type: 'create' as const, name: '临江群', category: '自定义' as const, invitees: audience },
    audience,
    outcomes: audience.map((npcId) => ({ npcId, status: 'joined' as const })),
  };
  for (const stage of ['story', 'entities', 'variables', 'world'] as const) {
    const input = talentPromptInput(stage, 'regular');
    input.state = GameStateSchema.parse(state);
    const template = talentPromptInput('world', 'regular').draft!;
    input.draft = {
      ...template,
      saveId: state.saveId,
      baseSaveRevision: state.revision,
      phonePending: [row],
      phoneFreeze: freezeChat([row]),
    };
    // Reuse the ordinary context fixture, with no unrelated commands referencing its own save.
    if (input.draft.entities) input.draft.entities.result.commands = [];
    if (input.draft.variables) input.draft.variables.result.commands = [];
    const { context } = await composePrompt(input);
    expect(JSON.stringify(context.OPENING_CITY)).toContain('苏州');
    expect(context.PROTAGONIST_FACTION).toBeDefined();
    if (stage === 'story' || stage === 'entities')
      expect(context.PHONE_CHAT).toMatchObject({ groupOperations: [row] });
    else expect(context.PHONE_CHAT).toBeUndefined();
    if (stage === 'variables') expect(context.PHONE_CHAT_TIME).toMatchObject({ participants: audience });
    if (stage === 'world') {
      expect(context.HAREM_WORLD_POLICY).toBeDefined();
      expect(context.COMMAND_CATALOG).toMatchObject({
        commandTypes: expect.arrayContaining(['SeedTopic', 'SchedulePhoneMessage']),
      });
    } else expect(JSON.stringify(context.COMMAND_CATALOG ?? {})).not.toContain('SeedTopic');
  }
});

it('同回合创建主事件并公开种子，话题列表、展开请求和缓存都只使用公开原文', async () => {
  const { event } = await import('./fixtures/game');
  const { state, draft } = await input();
  const bound = await repo.bindTurnAction(draft!, '在窗边等候', true, true, true);
  const main = {
    ...event('market'),
    eventKind: 'main' as const,
    title: '内部议程',
    backgroundText: '闭门会议资料',
    goalText: '尚未披露的目的',
    estimatedEndAt: '2099-01-01T00:00:00Z',
    sourceTurnIds: [bound.turnId],
  };
  const publicSeed = { ...seed(1), eventId: main.id };
  const result = worldResult([publicSeed]);
  result.eventCommands.push({
    type: 'SaveEvent',
    commandId: 'create-market',
    evidence: '场外规划',
    event: main,
  });
  const ready = await completeDraft(repo, {
    variables: await elapsedVariables(repo, '在窗边等候', 60),
    world: result,
  });
  expect(parseWorld(JSON.stringify(result), state, ready).worldCommands).toContainEqual(publicSeed);
  const done = await repo.commitTurn(submission(ready, ''));
  const live = await input();
  const { topics } = bookSources(live.state, live.instance);
  const [seeded] = live.state.phone.topics;
  expect(topics).toHaveLength(1);
  expect(topics[0]).toMatchObject({
    id: seeded.id,
    title: publicSeed.title,
    summary: publicSeed.summary,
  });
  expect(topics[0].key).toBe(JSON.stringify([
    live.state.saveId, live.state.createdAt, live.instance, 'topic', seeded.id,
    [seeded.expiresAt, main.id, seeded.eventVersion], seeded.title, seeded.summary, seeded.at, seeded.related,
  ]));
  expect(JSON.stringify(topics)).not.toMatch(/内部议程|闭门会议资料|尚未披露的目的/);
  const post = {
    author: '本地人',
    title: '新摊位',
    subtitle: '沿江见闻',
    body: '集市开放',
    tags: [],
    at: live.state.worldClock,
    location: '江边',
    likes: 0,
    saves: 0,
    comments: [],
  };
  const client = new AiClient();
  const calls = vi.spyOn(client, 'generate').mockResolvedValue(responses([{ index: 0, post }]));
  await expandBook(repo, new StageGuard(), live, [{ ...topics[0], summary: main.backgroundText }], client);
  const payload = JSON.parse(calls.mock.calls[0][1].at(-1)!.content);
  expect(payload.topics).toEqual([
    { index: 0, title: publicSeed.title, summary: publicSeed.summary, at: live.state.worldClock },
  ]);
  await expandBook(repo, new StageGuard(), live, topics, client);
  expect(calls).toHaveBeenCalledTimes(1);
  await repo.undoTurn({
    saveId: 'save-a',
    expectedRevision: done.state.revision,
    expectedDraft: done.draft,
    operationId: 'undo-market',
  });
  expect(bookSources((await input()).state, live.instance).topics).toEqual([]);
  await expect(expandBook(repo, new StageGuard(), live, topics, client)).rejects.toMatchObject({
    code: 'DRAFT_CONFLICT',
  });
  expect(calls).toHaveBeenCalledTimes(1);
});

it('主角知情不等于公开；所有未到期的公开种子按原顺序显示', async () => {
  const { mainStage, subStage } = await import('./fixtures/eventStages');
  const { seedTopic } = await import('../domain/phoneTopic');
  const { state, instance } = await input();
  const main = mainStage();
  state.events[main.id] = main;
  state.events['known-only'] = {
    ...main,
    id: 'known-only',
    visibility: 'known',
    protagonistKnowledge: { worldUpdateTurnId: 'prior', title: '只对主角私下披露' },
  };
  state.events['sub-only'] = subStage('sub-only');
  expect(bookSources(state, instance).topics).toEqual([]);
  const turn = state.journal.at(-1)!.turnId;
  for (const [i, eventId] of [main.id, undefined, 'sub-only', main.id].entries())
    seedTopic(state, { ...seed(i), eventId }, turn);
  const latest = state.phone.topics.at(-1)!;
  const published = bookSources(state, instance).topics;
  expect(published.map((t) => t.title)).toEqual([3, 2, 1, 0].map(i => seed(i).title));
  main.sourceTurnIds.push('next-event-version');
  expect(bookSources(state, instance).topics).toEqual(published);
  latest.expiresAt = state.worldClock;
  expect(bookSources(state, instance).topics).toEqual(published.slice(1));
  delete state.events[main.id];
  expect(bookSources(state, instance).topics).toEqual(published.slice(1));
});

it('交错私聊和群聊按发生顺序进入本人请求，未读及他人私聊不进入，调度只见本群公开记录', async () => {
  const { sendPrivateChat } = await import('../workflows/phoneChat');
  const { client, calls } = model();
  async function direct(npcId: string, text: string, status: 'replied' | 'unread') {
    calls.mockResolvedValueOnce(
      responses({ npcId, status, ...(status === 'replied' ? { text: '收到' + text } : {}) }),
    );
    return sendPrivateChat(repo, new StageGuard(), { ...(await input()), npcId, text }, client);
  }
  async function group(action: GroupAction) {
    return sendGroupChat(repo, new StageGuard(), { ...(await input()), groupId, action }, client);
  }
  await direct('scene', '仅乙见的原文', 'replied');
  await direct('npc-a', '  甲的私下约定\n', 'replied');
  await direct('npc-a', '不可见的未读私信', 'unread');
  await group(create);
  const publicIndex = calls.mock.calls.length;
  await group({ type: 'message', text: '甲乙共同收到的集合通知' });
  const scheduleIndex = calls.mock.calls.length;
  calls.mockResolvedValueOnce(
    responses([
      { npcId: 'npc-a', status: 'reply' },
      { npcId: 'scene', status: 'unread' },
    ]),
  );
  await group({ type: 'message', text: '  群内安排\n' });
  const wire = (i: number) => JSON.parse(calls.mock.calls.at(i)![1].at(-1)!.content);
  expect(wire(publicIndex + 1).npc.id).toBe('scene');
  expect(JSON.stringify(wire(publicIndex + 1))).not.toMatch(/私下约定|未读私信/);
  expect(JSON.stringify(wire(publicIndex + 2))).toContain('甲的私下约定');
  expect(JSON.stringify(wire(scheduleIndex))).not.toMatch(/仅乙见|私下约定|未读私信/);
  expect(wire(scheduleIndex + 1).thisTurn).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        text: '  甲的私下约定\n',
        status: 'replied',
        participants: ['protagonist', 'npc-a'],
        conversation: { kind: 'private', id: 'npc-a' },
      }),
    ]),
  );
  expect(JSON.stringify(wire(scheduleIndex + 1))).not.toMatch(/仅乙见|未读私信/);
  await direct('npc-a', '本轮再问', 'replied');
  expect(JSON.stringify(wire(-1))).toContain('甲乙共同收到的集合通知');
  const transcript = wire(-1).thisTurn as { sender: string; text?: string }[];
  expect(
    transcript
      .filter(
        (m) =>
          m.text?.includes('甲的私下约定') ||
          m.text?.includes('群内安排') ||
          m.text?.includes('原文 npc-a'),
      )
      .map((m) => m.text),
  ).toEqual([
    '  甲的私下约定\n',
    '收到  甲的私下约定\n',
    '  原文 npc-a\n',
    '  群内安排\n',
    '  原文 npc-a\n',
  ]);
  expect(transcript).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        text: '  群内安排\n',
        conversation: { kind: 'group', id: groupId },
        participants: ['protagonist', ...members],
        status: 'replied',
      }),
    ]),
  );
  expect(JSON.stringify(wire(-1))).not.toMatch(/仅乙见|未读私信/);
  await direct('scene', '问乙', 'replied');
  expect(JSON.stringify(wire(-1))).toContain('仅乙见');
  expect(JSON.stringify(wire(-1))).toContain('甲乙共同收到的集合通知');
  expect(JSON.stringify(wire(-1))).not.toMatch(/群内安排|私下约定|未读私信/);
  expect(wire(-1).thisTurn.filter((m: { text: string }) => m.text === '  原文 npc-a\n')).toHaveLength(1);
  expect(calls).toHaveBeenCalledTimes(12);
});

it('逐条回执划定退群边界，再邀请和重新入群都保留退出前的原文并排除缺席发言', async () => {
  const { client, calls } = model();
  async function group(action: GroupAction) {
    return sendGroupChat(repo, new StageGuard(), { ...(await input()), groupId, action }, client);
  }
  await group(create);
  await group({ type: 'message', text: '离开前全员知道' });
  calls
    .mockResolvedValueOnce(responses(members.map((npcId) => ({ npcId, status: 'reply' }))))
    .mockResolvedValueOnce(responses({ npcId: 'npc-a', status: 'left' }))
    .mockResolvedValueOnce(responses({ npcId: 'scene', status: 'replied', text: '同批退群后的发言' }));
  await group({ type: 'message', text: '离开前的最后一句' });
  expect(JSON.parse(calls.mock.calls.at(-1)![1].at(-1)!.content).preceding).toContainEqual({
    npcId: 'npc-a',
    status: 'left',
  });
  calls
    .mockResolvedValueOnce(responses([{ npcId: 'scene', status: 'reply' }]))
    .mockResolvedValueOnce(responses({ npcId: 'scene', status: 'replied', text: '完全缺席时的答复' }));
  await group({ type: 'message', text: '完全缺席时的提问' });
  await group({ type: 'invite', invitees: ['npc-a'] });
  const reinvite = calls.mock.calls.at(-1)![1].at(-1)!.content;
  expect(reinvite).toContain('离开前的最后一句');
  expect(reinvite).not.toMatch(/同批退群后的发言|完全缺席/);
  await group({ type: 'message', text: '重新入群后的提问' });
  const individual = calls.mock.calls.at(-1)![1].at(-1)!.content;
  expect(JSON.parse(individual).npc.id).toBe('npc-a');
  expect(individual).toContain('离开前全员知道');
  expect(individual).not.toMatch(/同批退群后的发言|完全缺席/);

  const { draft } = await input();
  await repo.bindTurnAction(draft!, '等一分钟', true, true, true);
  const ready = await completeDraft(repo, { variables: await elapsedVariables(repo, '等一分钟', 60) });
  await repo.commitTurn(submission(ready, ''));
  await group({ type: 'message', text: '结算后再问' });
  const history = JSON.stringify(JSON.parse(calls.mock.calls.at(-1)![1].at(-1)!.content).history);
  expect(history).toContain('离开前的最后一句');
  expect(history).not.toMatch(/同批退群后的发言|完全缺席/);
});

it('事件更新后原话题保留缓存和点赞，新公开话题独立展开，旧热榜缓存不再读取', async () => {
  const { event } = await import('./fixtures/game');
  const { eventCacheVersion } = await import('../domain/phoneTopic');
  const { draft } = await input();
  const first = await repo.bindTurnAction(draft!, '等一分钟', true, true, true);
  const main = {
    ...event('market'),
    eventKind: 'main' as const,
    visibility: 'hidden' as const,
    estimatedEndAt: '2099-03-01T00:00:00Z',
    sourceTurnIds: [first.turnId],
  };
  const initial = worldResult([{ ...seed(1), eventId: main.id }]);
  initial.eventCommands.push({ type: 'SaveEvent', commandId: 'market', event: main, evidence: '新增' });
  await repo.commitTurn(
    submission(
      await completeDraft(repo, {
        variables: await elapsedVariables(repo, '等一分钟', 60),
        world: initial,
      }),
      '',
    ),
  );
  const current = await input();
  const original = bookSources(current.state, current.instance).topics[0];
  const client = new AiClient();
  const post = {
    author: '市民',
    title: '市集',
    subtitle: '开市',
    body: '公开讨论',
    at: current.state.worldClock,
    location: '码头',
    likes: 0,
    saves: 0,
    comments: [],
    tags: [],
  };
  const calls = vi.spyOn(client, 'generate').mockResolvedValue(responses([{ index: 0, post }]));
  await expandBook(repo, new StageGuard(), current, [original], client);
  await repo.books.like(original.key, 'post');
  const next = await repo.bindTurnAction(current.draft!, '再等一分钟', true, true, true);
  const update = worldResult([{ ...seed(2), eventId: main.id }]);
  update.eventCommands.push({
    type: 'SaveEvent',
    commandId: 'update',
    evidence: '场外推进',
    event: {
      ...current.state.events.market,
      backgroundText: '内部变化',
      sourceTurnIds: [next.turnId, first.turnId],
    },
  });
  const ready = await completeDraft(repo, {
    variables: await elapsedVariables(repo, '再等一分钟', 60),
    world: update,
  });
  expect(parseWorld(JSON.stringify(update), current.state, ready).eventCommands).toHaveLength(1);
  await repo.commitTurn(submission(ready, ''));
  const after = await input();
  expect(after.state.events.market.sourceTurnIds).toEqual([next.turnId, first.turnId]);
  const updatedTopics = bookSources(after.state, after.instance).topics;
  const [published, retained] = updatedTopics;
  expect(published.title).toBe(seed(2).title);
  expect(published.key).not.toBe(original.key);
  expect(retained).toEqual(original);
  const oldHotKey = JSON.stringify([
    after.state.saveId, after.state.createdAt, after.instance, 'event', main.id,
    [original.id, eventCacheVersion(after.state.events.market)],
    original.title, original.summary, original.at, original.related,
  ]);
  const oldPost = { ...post, title: '旧热榜缓存' };
  await repo.books.fill([{ key: oldHotKey, post: oldPost }], new AbortController().signal);
  const reads = vi.spyOn(repo.books, 'read');
  const fresh = await expandBook(repo, new StageGuard(), after, updatedTopics, client);
  expect(fresh[original.key].liked).toEqual(['post']);
  expect(fresh[published.key].liked).toEqual([]);
  expect(Object.keys(fresh)).toEqual([published.key, original.key]);
  expect(reads.mock.calls.flatMap(([keys]) => keys)).not.toContain(oldHotKey);
  reads.mockRestore();
  expect((await repo.books.read([oldHotKey]))[oldHotKey].post).toEqual(oldPost);
  expect(calls).toHaveBeenCalledTimes(2);
  after.state.events.market.sourceTurnIds.reverse();
  expect(bookSources(after.state, after.instance).topics).toEqual(updatedTopics);

  const legacy = structuredClone(current.state);
  legacy.phone.topics[0].eventVersion = first.turnId;
  const old = bookSources(legacy, current.instance);
  expect(JSON.parse(old.topics[0].key)[5]).toEqual([legacy.phone.topics[0].expiresAt, main.id, first.turnId]);
  legacy.events.market.backgroundText = '同来源的变量管理更新';
  legacy.npcManagementRevision = (legacy.npcManagementRevision ?? 0) + 1;
  const edited = bookSources(legacy, current.instance);
  expect(edited.topics[0].key).toBe(old.topics[0].key);
});

it.each(['说明', '围栏'])('群聊从%s中逐条接收合法回执，保留请求与发言顺序', async format => {
  const { client, calls } = model();
  await sendGroupChat(repo, new StageGuard(), { ...(await input()), groupId, action: create }, client);
  calls.mockClear();
  const wrap = (data: unknown) => {
    const response = responses(data);
    return { ...response, text: format === '说明' ? '本轮结果：\n' + response.text + '\n完毕。'
      : ['```json', response.text, '```'].join('\n') };
  };
  calls.mockResolvedValueOnce(wrap([{npcId:'extra',status:'reply'}, {npcId:'scene',status:'invalid'},
    {npcId:'npc-a',status:'reply'}, {npcId:'npc-a',status:'unread'}]))
    .mockResolvedValueOnce(wrap({npcId:'npc-a',status:'replied',text:'  回音。\n'}));
  const waiting = await sendGroupChat(repo, new StageGuard(), {
    ...(await input()), groupId, action:{type:'message',text:'集合'},
  }, client);
  const row = chatBase((await input()).state,waiting.phonePending!,'preview').phone.groups![groupId].history.at(-1)!;
  expect(row.outcomes).toEqual([{npcId:'npc-a',status:'replied',text:'  回音。\n'}]);
  expect(groupTranscript(row)[0].readers).toEqual(['npc-a']);
  expect(calls).toHaveBeenCalledTimes(2);
});

it('成员回复始终不合格时保留独立回执，全无有效回执则不写入', async () => {
  const {client, calls} = model();
  await sendGroupChat(repo,new StageGuard(),{...(await input()),groupId,action:create},client);
  const malformed = responses({npcId:'outsider',status:'replied',text:'不能冒名'});
  const send = async () => sendGroupChat(repo,new StageGuard(),{
    ...(await input()), settings:{...settings,runtime:{...settings.runtime,failureAutoRetry:false}},
    groupId,action:{type:'message',text:'集合'},
  },client);
  calls.mockClear().mockResolvedValue(malformed).mockResolvedValueOnce(responses([
    {npcId:'npc-a',status:'reply'}, {npcId:'scene',status:'later'},
  ]));
  const saved = await send();
  expect(saved.phonePending?.at(-1)).toMatchObject({outcomes:[{npcId:'scene',status:'later'}]});
  expect(calls).toHaveBeenCalledTimes(3); // 调度一次，沿用原有的两次成员尝试。
  calls.mockClear().mockResolvedValue(responses([{npcId:'outsider',status:'reply'}]));
  await expect(send()).rejects.toMatchObject({code:'invalid_output'});
  expect(calls).toHaveBeenCalledTimes(2);
  calls.mockResolvedValue({ ...responses([]), text: 'synthetic-key-only\n' + JSON.stringify([{npcId:'scene',status:'later'}]) });
  await expect(send()).rejects.toMatchObject({code:'invalid_output'});
  expect((await input()).draft?.phonePending).toEqual(saved.phonePending);
});
