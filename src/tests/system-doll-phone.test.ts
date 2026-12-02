import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { bookSources } from '../domain/blackbook';
import { applyMomentCommand } from '../domain/phoneMoments';
import { recordPhone, schedulePhone } from '../domain/phone';
import { seedTopic } from '../domain/phoneTopic';
import { validateVariableEdit } from '../domain/playerVariables';
import { initializeSystemDoll } from '../domain/systemFlow/doll';
import { createSystemConfig, initializeSystem } from '../domain/systemFlow/templates';
import { editablePrompt, promptManifest } from '../prompts/manifest';
import { promptOverridesKey } from '../prompts/overrides';
import { phoneContext } from '../prompts/phoneContext';
import { AiClient } from '../services/ai/client';
import { defaultAiConfig, newChannel } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';
import { decode } from '../services/images/raster';
import { targetFor, validTarget } from '../services/images/model';
import { parseBackup, serializeBackup } from '../services/storage/backup';
import { SaveRepository } from '../services/storage/saveRepository';
import { playerView } from '../ui/panels/playerView';
import { contactGroups } from '../ui/phone/phoneView';
import { defaultSettings } from '../ui/settings/model';
import { expandBook, refreshBook } from '../workflows/blackbook';
import { sendGroupChat } from '../workflows/groupChat';
import { privateChatMessages, sendPrivateChat } from '../workflows/phoneChat';
import { StageGuard } from '../workflows/stageGuard';
import { event } from './fixtures/game';
import { completeDraft, elapsedVariables, submission } from './fixtures/turn';
import { worldResult, worldState } from './fixtures/world';

const dollId = 'system-doll';
const dollName = '长安';
const settings = defaultSettings();
const channel = { ...newChannel(), defaultModel: 'mock' };
const config = defaultAiConfig();
config.channels.push(channel);
config.routes.story = { channelId: channel.id, modelId: 'mock' };
const vault = new CredentialVault(
  { getItem: () => 'synthetic-key', setItem() {}, removeItem() {} },
  { getItem: () => null, setItem() {}, removeItem() {} },
);
let repo: SaveRepository;

function withDoll() {
  const state = worldState();
  state.system = initializeSystem(createSystemConfig('doll'));
  state.system.specialFeatures.doll!.name = dollName;
  initializeSystemDoll(state);
  state.npc[dollId].appearedInStory = true;
  state.npc['npc-a'].phoneContact = { status: 'known' };
  state.npc.scene.phoneContact = { status: 'known' };
  return state;
}

beforeEach(async () => {
  repo = await SaveRepository.open('doll-phone', new IDBFactory());
  await repo.create(withDoll());
  await repo.commitTurn(submission(await completeDraft(repo), ''));
});
afterEach(() => { repo.close(); vi.unstubAllGlobals(); });

function useSocialOverrides() {
  const overrides = { 'phone.doll_chat': '自定义手机知情规则', 'phone.doll_blackbook': '自定义公开帖子规则' };
  vi.stubGlobal('localStorage', { getItem: (key: string) => key === promptOverridesKey ? JSON.stringify({ overrides }) : null });
  return overrides;
}

async function input() {
  const live = await repo.loadGame('save-a');
  return { ...live, instance: live.instance ?? null, settings, config, vault };
}

it('keeps a program NPC in the dossier and excludes her from the address book, phone context and chat dispatch', async () => {
  const live = await input();
  const view = playerView(live.state);
  expect(view.npc.find(person => person.id === dollId)).toMatchObject({ name: dollName, protagonistOnly: true });
  expect(Object.values(contactGroups(view)).flat().some(person => person.id === dollId)).toBe(false);
  const edit = structuredClone(live.state);
  edit.contactNpcIds.push(dollId);
  expect(() => validateVariableEdit(live.state, edit)).toThrow('仅主角可见');
  edit.npc[dollId] = { ...edit.npc[dollId], onScene: false, phoneContact: { status: 'known' } };
  expect(phoneContext(edit, 'world', dollName).PHONE_INBOX?.appearedNpcIds).not.toContain(dollId);
  expect(Object.values(contactGroups(playerView(edit))).flat().some(person => person.id === dollId)).toBe(false);

  const client = new AiClient();
  const send = vi.spyOn(client, 'generate');
  await expect(sendPrivateChat(repo, new StageGuard(), { ...live, npcId: dollId, text: '收到吗？' }, client))
    .rejects.toMatchObject({ code: 'PHONE_TARGET' });
  await expect(sendGroupChat(repo, new StageGuard(), {
    ...live, groupId: crypto.randomUUID(),
    action: { type: 'create', category: '工作', name: '值班', invitees: ['npc-a', dollId] },
  }, client)).rejects.toMatchObject({ code: 'PHONE_TARGET' });
  expect(send).not.toHaveBeenCalled();

  const peer = edit.npc['npc-a'];
  peer.memories.push({ id: 'public-road', text: '在长安街等车', visibility: 'npc_private', knowledgeSource: '亲历',
    sourceTurnIds: [], affectedEntityRefs: [{ kind: 'npc', id: peer.id }], createdAtGameTime: edit.worldClock },
    { id: 'structured-doll', text: '一条不能分享的记忆', visibility: 'npc_private', knowledgeSource: '亲历',
      sourceTurnIds: [], affectedEntityRefs: [{ kind: 'npc', id: dollId }], createdAtGameTime: edit.worldClock });
  peer.knownInformation.push({ text: '长安区有车展', source: '长安汽车海报', learnedAt: edit.worldClock },
    { text: '渡口重新开放', source: '城市公示', learnedAt: edit.worldClock });
  const messages = await privateChatMessages(edit, live.draft, 'npc-a', '渡口如何？', settings);
  const data = JSON.parse(messages.at(-1)!.content).npc;
  expect(data.knowledge).toContainEqual({ text: '长安区有车展', source: '长安汽车海报', learnedAt: edit.worldClock });
  expect(data.memories.map((m: { id: string }) => m.id)).toContain('public-road');
  expect(data.memories.map((m: { id: string }) => m.id)).not.toContain('structured-doll');
  expect(messages.at(-1)?.content).toContain('渡口重新开放');
});

it('V2 手机模块仅随绑定模板装配，私聊、群聊调度与各回复共用玩家保存的原文', async () => {
  const overrides = useSocialOverrides();
  for (const id of Object.keys(overrides)) {
    const module = promptManifest.modules.find(m => m.id === id)!;
    expect(module).toMatchObject({ activation: 'phone-action', templateId: 'doll', applicableStages: [] });
    expect(editablePrompt(module)).toBe(true);
  }
  const live = await input(), rule = overrides['phone.doll_chat'];
  const privateMessages = await privateChatMessages(live.state, live.draft, 'npc-a', '渡口如何？', settings);
  expect(privateMessages[0].content).toContain(rule);
  expect((await privateChatMessages(worldState(), undefined, 'npc-a', '渡口如何？', settings))[0].content).not.toContain(rule);

  const groupId = crypto.randomUUID(), members = ['npc-a','scene'];
  const client = new AiClient();
  const calls = vi.spyOn(client, 'generate').mockImplementation(async (_route, messages) => {
    const data = JSON.parse(messages.at(-1)!.content);
    const reply = !data.npc ? members.map(npcId => ({ npcId, status: 'reply' }))
      : data.group.action.type === 'message' ? { npcId: data.npc.id, status: 'replied', text: '已收到' }
        : { npcId: data.npc.id, status: 'joined' };
    return { text: JSON.stringify(reply), protocol: 'openai', model: 'mock', diagnostics: [] };
  });
  await sendGroupChat(repo, new StageGuard(), { ...live, groupId,
    action: { type: 'create', invitees: members, name: '渡口', category: '工作' } }, client);
  await sendGroupChat(repo, new StageGuard(), { ...await input(), groupId,
    action: { type: 'message', text: '渡口如何？' } }, client);
  expect(calls).toHaveBeenCalledTimes(5);
  for (const [, messages] of calls.mock.calls) expect(messages[0].content).toContain(rule);
});

it('按账号 ID 限制短信与朋友圈，地名、品牌和没有人物引用的种子原文均保留', async () => {
  const state = (await input()).state;
  const at = state.worldClock;
  state.npc[dollId].onScene = false;
  expect(() => recordPhone(state, dollId, { messageId: 'direct', text: '在吗', sender: 'npc', medium: 'text' }, 'turn', false)).toThrow();
  expect(() => schedulePhone(state, { npcId: dollId, messageId: 'later', text: '在吗', dueAt: at }, 'turn')).toThrow();
  const post = { momentId: 'square', at, text: '长安汽车在长安区开门', npcId: 'npc-a' };
  applyMomentCommand(state, { type: 'PublishMoment', ...post }, at);
  expect(() => applyMomentCommand(state, { type: 'LikeMoment', momentId: post.momentId, npcId: dollId, at }, at)).toThrow();
  expect(() => applyMomentCommand(state, { type: 'PublishMoment', ...post, npcId: dollId, momentId: 'ghost' }, at)).toThrow();
  expect(() => applyMomentCommand(state, { type: 'CommentMoment', momentId: post.momentId, npcId: dollId, at, text: '到了' }, at)).toThrow();
  applyMomentCommand(state, { type: 'CommentMoment', momentId: post.momentId, npcId: 'npc-a', at, text: '长安街还有一家。' }, at);
  expect(state.phone.moments![0].npcComments[0].text).toBe('长安街还有一家。');
  expect(state.phone.moments?.map(row => row.text)).toEqual([post.text]);
  const topic = { commandId: 'market', title: '广场市集', summary: '雨已经停了。', related: false, expiresAt: '2099-06-01T10:00:00Z' };
  state.events.hidden = { ...event('hidden'), actorRefs: [{ kind: 'npc', id: dollId }] };
  seedTopic(state, { ...topic, commandId: 'district', title: '长安区的长安汽车展' }, 'turn');
  seedTopic(state, { ...topic, eventId: 'hidden' }, 'turn');
  expect(bookSources(state, null).topics.map(row => row.title)).toEqual([topic.title, '长安区的长安汽车展']);
  expect(state.phone.threads).toEqual({});
  expect(state.phone.scheduled).toEqual([]);
});

it('小黑书刷新、展开与楼中楼原样保留同名作者和含有地名、品牌的文字', async () => {
  const overrides = useSocialOverrides();
  const live = await input();
  const seed = { commandId: 'market', title: '广场市集', summary: '已经开门。', related: false, expiresAt: '2099-06-01T10:00:00Z' };
  await repo.bindTurnAction(live.draft!, '在窗边等候', true, true, true);
  const draft = await completeDraft(repo, { variables: await elapsedVariables(repo, '在窗边等候', 60),
    world: worldResult([{ type: 'SeedTopic', ...seed, evidence: '公开市集' }]) });
  await repo.commitTurn(submission(draft, ''));
  const ready = await input();
  expect(ready.state.phone.topics).toHaveLength(1);
  const at = ready.state.worldClock;
  const client = new AiClient();
  const row = { author: '长安汽车', text: '明天长安街继续', at, region: '长安区', likes: 0, byAuthor: false };
  const post = { author: '园区来客', title: '广场市集', subtitle: '市区', body: '早已开门。', tags: [], at,
    location: '广场', likes: 0, saves: 0, comments: [{ ...row, replies: [{ ...row, author: dollName }, row] }] };
  const send = vi.spyOn(client, 'generate')
    .mockResolvedValueOnce({ text: JSON.stringify([{ ...post, author: dollName }, post]), protocol: 'openai', model: 'mock', diagnostics: [] })
    .mockResolvedValueOnce({ text: JSON.stringify([{ index: 0, post }]), protocol: 'openai', model: 'mock', diagnostics: [] });
  const batch = await refreshBook(repo, new StageGuard(), ready, client);
  expect(batch.posts.map(row => row.post)).toEqual([{ ...post, author: dollName }, post]);
  const sources = bookSources(ready.state, ready.instance).topics;
  const expanded = await expandBook(repo, new StageGuard(), ready, sources, client);
  expect(expanded[sources[0].key].post).toEqual(post);
  expect(send).toHaveBeenCalledTimes(2);
  for (const [, messages] of send.mock.calls) {
    expect(JSON.stringify(messages)).not.toContain(dollName);
    expect(messages.some(m => m.content === overrides['phone.doll_blackbook'])).toBe(true);
  }
});

it('restores the program-created identity, portrait and album together through the existing backup', async () => {
  const live = await input();
  const scope = { saveId: live.state.saveId, createdAt: live.state.createdAt, instance: live.instance ?? undefined };
  const target = targetFor(live.state, 'npc', dollId)!;
  expect(target).toMatchObject({ title: dollName, identity: live.state.npc[dollId].identityKey });
  const bytes = decode('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAJUlEQVR4nGMwd/GHo40TwuAIlzjDINRAjCJk8cGoYRAG60iMBwCD3jCQMEj40QAAAABJRU5ErkJggg==');
  await repo.images.save(scope, target, 'avatar', bytes);
  await repo.images.save(scope, target, 'full', bytes);
  const backup = await serializeBackup(await repo.exportBackup([scope.saveId]), 'test');
  const [entry] = (await parseBackup(backup)).entries;
  if (!entry.ok) throw new Error(entry.error);
  const restored = await SaveRepository.open('doll-restore', new IDBFactory());
  try {
    await restored.importBackup(entry, (await restored.compareBackup(entry)).confirmation);
    const state = await restored.load(scope.saveId);
    expect(state.npc[dollId]).toEqual(live.state.npc[dollId]);
    expect(validTarget(state, target)).toBe(true);
    const images = await restored.images.read(scope.saveId);
    expect(images.library.pictures).toEqual(expect.arrayContaining([
      expect.objectContaining({ slot: 'avatar', current: true, target }),
      expect.objectContaining({ slot: 'full', current: true, target }),
    ]));
  } finally {
    restored.close();
  }
});
