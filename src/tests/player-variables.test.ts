import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { SaveRepository } from '../services/storage/saveRepository';
import { createTurnDraft, rerollStory } from '../domain/drafts';
import { editAtPath, validateVariableEdit } from '../domain/playerVariables';
import { reserveStageSession } from '../workflows/stageGuard';
import { parseTextVariables, parseVariables, parseWorld } from '../services/validation/aiOutputs';
import { composePrompt } from '../prompts/composer';
import { defaultSettings } from '../ui/settings/model';
import { worldState, worldDraft, worldResult } from './fixtures/world';
import { event, npc, organizationBase, task } from './fixtures/game';
import { historyState } from './fixtures/history';
import { completeDraft, elapsedVariables, submission } from './fixtures/turn';
import { sentContext } from './fixtures/contextAssertions';
import { initialCompanionProfile, loadCompanionProfile } from '../services/local/companionProfile';

let repo: SaveRepository;
let factory: IDBFactory;
const id = 'save-a';
beforeEach(async () => {
  factory = new IDBFactory();
  repo = await SaveRepository.open('vars', factory);
  const state = worldState();
  state.initialCompanionId = 'npc-a';
  state.npc['npc-a'].identityKey = id + ':initial-companion';
  state.npc.scene.age = 55;
  await repo.create(state);
});
afterEach(() => repo.close());

it('Variables 文本命令可从剧情更新未逐字出现的称呼，保留另一方向及其他 NPC 的设置', async () => {
  const snap = await repo.loadVariableSnapshot(id);
  expect(snap.state.schemaVersion).toBe(17);
  expect(snap.state.npc.scene).not.toHaveProperty('addressing');
  const documents = new Map<string,string>();
  const storage = {getItem:(key:string)=>documents.get(key) ?? null, setItem:(key:string,data:string)=>{documents.set(key,data);}};
  const archive = loadCompanionProfile(storage,snap.state);
  expect(archive?.npcId).toBe('npc-a');
  const originalBytes = [...documents.entries()];
  const edited = structuredClone(snap.state);
  edited.npc.scene.addressing = { playerToNpc: '晚晴' };
  edited.npc['npc-a'].addressing = { npcToPlayer: '老板' };
  edited.npc['npc-a'].appearance = '当前外貌';
  const saved = await repo.savePlayerVariables(snap, edited);
  expect(archive?.profile.appearance).not.toBe('当前外貌');
  expect(initialCompanionProfile(saved.state)).toBeUndefined();
  expect(loadCompanionProfile(storage,saved.state)).toEqual(archive);
  expect([...documents.entries()]).toEqual(originalBytes);
  const draft = rerollStory(createTurnDraft(id, 0, 'address', 'opening', '交谈'), {
    turnKind: 'opening',
    narrative: '【旁白】对方笑着换了个更亲近的称呼。',
    summary: '双方约定称呼。',
    variableGuide: [],
  });
  const vars = await parseTextVariables(
    '<thinking>根据当场约定更新。</thinking><说明></说明><命令>\nset npc[scene].addressing = {"npcToPlayer":"老大"}\n</命令>',
    saved.state,
    draft,
  );
  const ready = await completeDraft(repo, {
    variables: vars,
    world: worldResult(),
    narrative: draft.story!.narrative,
  });
  const result = await repo.commitTurn(submission(ready, ''));
  expect(result.state.npc.scene.addressing).toEqual({ playerToNpc: '晚晴', npcToPlayer: '老大' });
  expect(result.state.npc['npc-a'].addressing).toEqual({ npcToPlayer: '老板' });
  const w = worldResult();
  const forbidden = {
    type: 'UpdateNpc',
    commandId: 'x',
    expectedRevision: 0,
    npcId: 'npc-a',
    evidence: '旧正文习惯称呼',
    changes: { addressing: { npcToPlayer: '先生' } },
  };
  expect(() =>
    parseWorld(JSON.stringify({ ...w, worldCommands: [forbidden] }), saved.state, worldDraft()),
  ).toThrow();
});

it.each(['UpdateNpc', 'CreateNpc'] as const)('Variables JSON %s 可结算正文未逐字出现的双向称呼', async (type) => {
  const state = await repo.load(id);
  const draft = worldDraft(false, 'opening');
  const addressing = { playerToNpc: '小周', npcToPlayer: '林老师' };
  const npcId = type === 'UpdateNpc' ? 'scene' : 'new-npc';
  const common = { type, commandId: 'addressing', evidence: '剧情中关系趋近' };
  const command = type === 'UpdateNpc'
    ? { ...common, npcId, expectedRevision: state.revision, changes: { addressing } }
    : { ...common, npc: { ...npc(npcId), name: '周岚', addressing } };
  const candidate = parseVariables(JSON.stringify({
    commands: [command], rejectedSuggestions: [], unresolved: [],
  }), state, draft);
  const ready = await completeDraft(repo, { variables: candidate, narrative: draft.story!.narrative });
  const result = await repo.commitTurn(submission(ready, ''));
  expect(result.state.npc[npcId].addressing).toEqual(addressing);
  expect((await repo.load(id)).npc[npcId].addressing).toEqual(addressing);
});

it('称呼 JSON 命令继续拒绝错误字段类型和不存在的 NPC', async () => {
  const state = await repo.load(id);
  const draft = worldDraft(false, 'opening');
  const command = { type: 'UpdateNpc', npcId: 'scene', commandId: 'addressing', expectedRevision: state.revision,
    evidence: '关系趋近', changes: { addressing: { npcToPlayer: '林老师' } } };
  const validate = (value: unknown) => parseVariables(JSON.stringify({
    commands: [value], rejectedSuggestions: [], unresolved: [],
  }), state, draft);
  expect(() => validate({ ...command, changes: { addressing: { npcToPlayer: 10 } } })).toThrow(expect.objectContaining({ code: 'schema_fields' }));
  expect(() => validate({ ...command, npcId: 'missing' })).toThrow(expect.objectContaining({ code: 'data_integrity' }));
  expect(await repo.load(id)).toEqual(state);
});

it('Variables 关闭时，下一次 Story messages 同时保留旧正文并读取正式新称呼', async () => {
  await repo.commitTurn(
    submission(
      await completeDraft(repo, { narrative: '【旁白】过去多次称她为阿姨。\n【主角】阿姨，阿姨。' }),
      '',
    ),
  );
  const snap = await repo.loadVariableSnapshot(id);
  const corrected = { playerToNpc: '晚晴', npcToPlayer: '老大' };
  await repo.savePlayerVariables(snap, editAtPath(snap.state, '/npc/scene/addressing', corrected));
  const { state, draft } = await repo.loadGame(id);
  const settings = defaultSettings();
  settings.runtime.useVariableStage = false;
  const { messages } = await composePrompt({
    stage: 'story',
    mode: 'regular',
    state,
    draft,
    settings,
    userInput: '直呼姓名',
  });
  expect(sentContext(messages).SAVE_STATE).toMatchObject({
    npc: { scene: { age: 55, addressing: corrected } },
  });
  expect(messages.map((m) => m.content).join('\n')).toContain('当前明确设定优先于旧正文');
  expect(state.journal.at(-1)?.story.narrative).toContain('阿姨，阿姨');
});

it('并发、在途阶段与迟到候选受锁和 CAS 保护，行动保留且候选失效', async () => {
  const old = await completeDraft(repo);
  const base = await repo.loadVariableSnapshot(id);
  const other = await SaveRepository.open('vars', factory);
  try {
    const stale = await other.loadVariableSnapshot(id);
    const edited = editAtPath(base.state, '/protagonist/age', 23);
    const held = reserveStageSession(id);
    try {
      await expect(repo.savePlayerVariables(base, edited)).rejects.toMatchObject({ code: 'STORY_BUSY' });
    } finally {
      held.release();
    }
    const saved = await repo.savePlayerVariables(base, edited);
    expect(saved.draft).toMatchObject({
      userInput: old.userInput,
      turnId: old.turnId,
      draftRevision: old.draftRevision + 1,
      stageStatus: { story: 'pending' },
    });
    for (const key of ['story', 'variables', 'world'])
      expect(saved.draft?.[key as 'story']).toBeUndefined();
    await expect(other.savePlayerVariables(stale, edited)).rejects.toMatchObject({
      code: 'REVISION_CONFLICT',
    });
    await expect(other.commitTurn(submission(old))).rejects.toMatchObject({ code: 'DRAFT_CONFLICT' });
    await expect(
      other.saveDraft({ ...old, draftRevision: old.draftRevision + 1 }, old.draftRevision),
    ).rejects.toMatchObject({ code: 'DRAFT_CONFLICT' });
    expect(await repo.loadVariableSnapshot(id)).toEqual(saved);
  } finally {
    other.close();
  }
});

it.each([
  ['/protagonist/age', '二十'],
  ['/protagonist/locationId', 'missing'],
  ['/npc/scene/id', 'new-id'],
  ['/economy/balances/CNY/cash', '错误金额'],
  ['/journal', [{}]],
  ['/npc', []],
  ['/protagonist/newField', true],
])('非法类型、结构、身份和引用均整笔回滚 %s', async (path, value) => {
  const base = await repo.loadVariableSnapshot(id);
  const edited = editAtPath({ ...base.state, title: '不得部分保存' }, String(path), value);
  await expect(repo.savePlayerVariables(base, edited)).rejects.toThrow();
  expect(await repo.loadVariableSnapshot(id)).toEqual(base);
});

it('正式快照、历史收藏、下一回合撤回及备份恢复各自保留所在时点的值', async () => {
  await repo.commitTurn(submission(await completeDraft(repo), ''));
  const node = await repo.history.create(id, '修改前');
  const base = await repo.loadVariableSnapshot(id),
    next = structuredClone(base.state);
  next.npc.scene.addressing = { playerToNpc: '晚晴' };
  next.npc.scene.onScene = false;
  next.protagonist.skills = ['翻译'];
  next.protagonist.age = 23;
  const saved = await repo.savePlayerVariables(base, next);
  expect(saved.state.npc.scene).toMatchObject({ onScene: false, addressing: { playerToNpc: '晚晴' } });
  expect(saved.state.protagonist).toMatchObject({ age: 23, skills: ['翻译'] });
  const hist = await repo.history.preview(id, { kind: 'manual', id: node.id });
  expect(hist.state.npc.scene.addressing).toBeUndefined();
  expect(hist.state.protagonist.age).toBe(base.state.protagonist.age);
  const backup = (await repo.exportBackup([id]))[0];
  const fresh = await SaveRepository.open('backup-vars', factory);
  try {
    const comparison = await fresh.compareBackup(backup);
    await fresh.importBackup(backup, comparison.confirmation);
    expect((await fresh.load(id)).npc.scene.addressing).toEqual(next.npc.scene.addressing);
  } finally {
    fresh.close();
  }
  await repo.bindTurnAction(saved.draft!, '下一步', true, true);
  const turn = await repo.commitTurn(
    submission(
      await completeDraft(repo, { variables: await elapsedVariables(repo, '经过一分钟', 60) }),
      '',
    ),
  );
  const restored = await repo.undoTurn({
    saveId: id,
    expectedRevision: turn.state.revision,
    expectedDraft: turn.draft,
    operationId: 'undo-edited-turn',
  });
  expect(restored.state.npc.scene.addressing).toEqual(next.npc.scene.addressing);
});

it('同 ID 的新实例不能使用旧编辑快照；控制记录写入失败时正式数据和草稿一起回滚', async () => {
  await completeDraft(repo);
  const base = await repo.loadVariableSnapshot(id);
  const copy = (await repo.exportBackup([id]))[0],
    compared = await repo.compareBackup(copy);
  await repo.importBackup(copy, compared.confirmation, { overwrite: true });
  await expect(
    repo.savePlayerVariables(base, { ...base.state, title: '过期编辑' }),
  ).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
  const restored = await repo.loadVariableSnapshot(id);
  expect(restored.instance).not.toBe(base.instance);
  const put = IDBObjectStore.prototype.put;
  const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: InstanceType<typeof IDBObjectStore>,
    ...args: Parameters<typeof put>
  ) {
    if (this.name === 'saveControls') throw new DOMException('mock quota', 'QuotaExceededError');
    return put.apply(this, args);
  });
  try {
    await expect(
      repo.savePlayerVariables(restored, { ...restored.state, title: '不得部分保存' }),
    ).rejects.toThrow();
  } finally {
    spy.mockRestore();
  }
  expect(await repo.loadVariableSnapshot(id)).toEqual(restored);
});

it('跨分区编辑天赋、好感、余额、装备、世界时钟和身份，重开数据库仍读取同一结果', async () => {
  const base = await repo.loadVariableSnapshot(id);
  let working = editAtPath(base.state, '/protagonist/birthDate', { year: 1996, month: 10, day: 18 });
  working = editAtPath(working, '/protagonist/talentId', 'golden_edict');
  working = editAtPath(working, '/economy/balances/CNY/cash', 999999999);
  working = editAtPath(working, '/worldClock', '2028-10-18T08:00:00+08:00');
  working = editAtPath(working, '/npc/scene/affinity', 98);
  working = editAtPath(working, '/npc/scene/kind', 'special');
  working = editAtPath(working, '/locations/studio', { name: '工作室', parentId: 'chongqing' });
  working = editAtPath(working, '/items/coat', { name: '外套', category: 'top', quantity: 40, conditionText: '完好',
    ownerRef: { kind: 'protagonist', id: 'hero' } });
  const saved = await repo.savePlayerVariables(base, working);
  expect(saved.state.protagonist).toMatchObject({ talentId: 'golden_edict', age: 32, birthDate: { year: 1996, month: 10, day: 18 } });
  expect(saved.state.npc.scene).toMatchObject({ kind: 'special', affinity: 98, affinityConfirmed: true, profilePending: true });
  expect(saved.state.items.coat).toMatchObject({ id: 'coat', quantity: 40 });
  const fresh = await SaveRepository.open('vars', factory);
  try { expect(await fresh.loadVariableSnapshot(id)).toEqual(saved); } finally { fresh.close(); }

  const aged = editAtPath(saved.state, '/protagonist/age', 45);
  const persisted = await repo.savePlayerVariables(saved, aged);
  expect(persisted.state.protagonist.birthDate).toEqual({ year: 1983, month: 10, day: 18 });
  const equipped = editAtPath(persisted.state, '/protagonist/currentWear/topItemId', 'coat');
  const equippedSave = await repo.savePlayerVariables(persisted, equipped);
  const transfer = editAtPath(equippedSave.state, '/items/coat/ownerRef', { kind: 'npc', id: 'scene' });
  const transferred = await repo.savePlayerVariables(equippedSave, transfer);
  expect(transferred.state.items.coat.ownerRef).toEqual({ kind: 'npc', id: 'scene' });
  expect(transferred.state.protagonist.currentWear.topItemId).toBeUndefined();
});

it('玩家编辑可删在场人物与地点，复用引用清理并保留历史正文和创角快照', async () => {
  await repo.commitTurn(submission(await completeDraft(repo), ''));
  const base = await repo.loadVariableSnapshot(id);
  const seeded = structuredClone(base.state);
  seeded.locations.studio = { id: 'studio', name: '工作室', parentId: 'chongqing' };
  seeded.protagonist.locationId = 'studio';
  seeded.npc.scene.onScene = true;
  seeded.npc.scene.locationId = 'studio';
  seeded.items.coat = { id: 'coat', name: '外套', category: 'top', quantity: 1, conditionText: '', locationId: 'studio',
    ownerRef: { kind: 'npc', id: 'scene' } };
  const equipped = await repo.savePlayerVariables(base, seeded);
  const edits = structuredClone(equipped.state);
  delete edits.npc.scene;
  delete edits.npc['npc-a'];
  delete edits.locations.studio;
  edits.protagonist.locationId = 'chongqing';
  const result = await repo.savePlayerVariables(equipped, edits);
  expect(result.state.npc).toEqual({});
  expect(result.state.initialCompanionId).toBeUndefined();
  expect(result.state.locations.studio).toBeUndefined();
  expect(result.state.items.coat).toMatchObject({ locationId: 'chongqing' });
  expect(result.state.items.coat.ownerRef).toBeUndefined();
  expect(result.state.journal.map(row => row.story)).toEqual(base.state.journal.map(row => row.story));
});

it('历史修订同步完全等同的短期摘要，保留压缩层、来源、收藏节点和其它回合', async () => {
  await repo.commitTurn(submission(await completeDraft(repo, { narrative: '第一轮旧正文' }), ''));
  const node = await repo.history.create(id, '历史修改前');
  const base = await repo.loadVariableSnapshot(id);
  const turnId = base.state.journal[0].turnId;
  expect(base.state.journal[0]).not.toHaveProperty('playerAction');
  const action = '补记的历史行动\n等候片刻';
  const next = editAtPath(base.state, '/journal/0/playerAction', action);
  next.journal[0].story.narrative = '第一轮修订后的正文';
  next.journal[0].story.summary = '修订后的摘要';
  next.memories.long.push({ id: 'manual-overview', text: '独立长期记忆', sourceTurnIds: [],
    affectedEntityRefs: [], visibility: 'player_known', createdAtGameTime: next.worldClock });
  const saved = await repo.savePlayerVariables(base, next);
  expect(saved.state.journal[0]).toMatchObject({ turnId, revision: base.state.journal[0].revision,
    playerAction: action, story: { narrative: '第一轮修订后的正文', summary: '修订后的摘要' } });
  expect(saved.state.memories.short.find(entry => entry.id === turnId)).toMatchObject({ text: '修订后的摘要', sourceTurnIds: [turnId] });
  expect(saved.state.memories.long.find(entry => entry.id === 'manual-overview')?.text).toBe('独立长期记忆');
  const archived = await repo.history.preview(id, { kind: 'manual', id: node.id });
  expect(archived.state.journal).toEqual(base.state.journal);

  for (const [path, value] of [
    ['/journal/0/turnId', 'fake-turn'],
    ['/journal/0/story/variableGuide', [{ group: 'protagonist', observedFact: '伪造来源' }]],
    ['/memories/long/0/sourceTurnIds', [turnId]],
    ['/appliedCommands', [{ turnId, commandId: 'fake', fingerprint: 'fake' }]],
  ] as const) await expect(repo.savePlayerVariables(saved, editAtPath(saved.state, path, value))).rejects.toThrow(/只读/);
  expect(await repo.loadVariableSnapshot(id)).toEqual(saved);
});

it('事件、任务、手机、记忆、后宫和资产可在一批修订并正确投影关联', async () => {
  const base = await repo.loadVariableSnapshot(id);
  const now = base.state.worldClock;
  let next = editAtPath(base.state, '/npc/scene/gender', 'female');
  next = editAtPath(next, '/contactNpcIds', ['scene']);
  next = editAtPath(next, '/harem', {
    members: { scene: { changes: [{ from: null, to: 100, at: now, reason: '玩家设定' }] } }, pairs: [], children: [],
  });
  next = editAtPath(next, '/events/market', {
    title: '周末市集', status: 'active', startAt: now, actorRefs: [], linkedTaskIds: [],
    prerequisites: [], blockers: [], visibility: 'known', impact: 'minor',
  });
  next = editAtPath(next, '/tasks/setup', {
    actorRef: { kind: 'npc', id: 'scene' }, goal: '布置市集', startAt: now,
    linkedEventId: 'market', status: 'active', prerequisites: [], blockers: [],
  });
  next = editAtPath(next, '/economy/otherAssets/plot', { currencyId: 'CNY',
    kind: 'other', name: '摊位', ownerRef: { kind: 'npc', id: 'scene' },
    estimatedValue: 3000, source: '玩家设定', statusText: '使用中', category: '经营', details: '',
  });
  next = editAtPath(next, '/phone/moments', [{ id: 'market-post', author: { kind: 'npc', id: 'scene' },
    text: '市集开张', at: now, npcLikes: [], npcComments: [] }]);
  next = editAtPath(next, '/memories/long', [{ id: 'market-memory', text: '市集开张', affectedEntityRefs: [],
    visibility: 'player_known', createdAtGameTime: now }]);
  const saved = await repo.savePlayerVariables(base, next);
  expect(saved.state.events.market.linkedTaskIds).toEqual(['setup']);
  expect(saved.state.economy.otherAssets.plot.ownerRef?.id).toBe('scene');
  expect(saved.state.harem?.members.scene.changes[0]).toMatchObject({ turnId: 'player-edit', to: 100 });
  expect(saved.state.npc.scene.phoneContact).toEqual({ status: 'known' });
  expect(saved.state.phone.moments?.[0].text).toBe('市集开张');
  expect(saved.state.phone.momentEditVersion).toBeTruthy();
  expect(saved.state.memories.long[0].sourceTurnIds).toEqual([]);
});

it('普通与特殊身份来回切换保留稳定 ID 和休眠档案，可同时修改游戏年龄', async () => {
  const base = await repo.loadVariableSnapshot(id);
  const lowered = await repo.savePlayerVariables(base, editAtPath(base.state, '/npc/npc-a/kind', 'ordinary'));
  expect(lowered.state.npc['npc-a']).toMatchObject({ kind: 'ordinary', identityKey: 'save-a:initial-companion' });
  expect(lowered.state.dormantNpcProfiles?.['npc-a'].profile.detailedBackground).toBe('值班医师');
  let edited = editAtPath(lowered.state, '/dormantNpcProfiles/npc-a/profile/detailedBackground', '休眠时修订的背景');
  edited = editAtPath(edited, '/npc/npc-a/age', 42);
  edited = editAtPath(edited, '/npc/npc-a/importancePreference', 'special');
  const restored = await repo.savePlayerVariables(lowered, edited);
  expect(restored.state.npc['npc-a']).toMatchObject({ age: 42, kind: 'special', detailedBackground: '休眠时修订的背景' });
  expect(restored.state.dormantNpcProfiles?.['npc-a']).toBeUndefined();
});

it('可以显式设定开局时钟并同步年龄，手工输入不能伪造开局及记忆来源凭据', async () => {
  const openingId = 'pending-variable-editor';
  const { pendingOpeningClock } = await import('../domain/openingTime');
  const seed = worldState();
  await repo.create({ ...seed, saveId: openingId, worldClock: pendingOpeningClock, openingTimePending: true });
  const base = await repo.loadVariableSnapshot(openingId);
  let edited = editAtPath(base.state, '/worldClock', '2016-03-01T00:00:00+08:00');
  edited = editAtPath(edited, '/protagonist/birthDate', { year: 1980, month: 2, day: 29 });
  const saved = await repo.savePlayerVariables(base, edited);
  expect(saved.state.openingTimePending).toBeUndefined();
  expect(saved.state.protagonist.age).toBe(36);
  const forged = editAtPath(saved.state, '/memories/short', [{ id: 'forged-memory', sourceTurnIds: ['turn-a'],
    text: '冒用来源', visibility: 'player_known', affectedEntityRefs: [], createdAtGameTime: saved.state.worldClock }]);
  await expect(repo.savePlayerVariables(saved, forged)).rejects.toThrow(/只读/);
  await expect(repo.savePlayerVariables(saved, { ...saved.state, openingInitializationPending: true })).rejects.toThrow(/只读/);
  expect(await repo.loadVariableSnapshot(openingId)).toEqual(saved);
});

it('同时删除相互引用的人物，清理正式和归档引用，结果不随人物表顺序改变', async () => {
  const state = worldState();
  state.npc['npc-a'].name = '林澄';
  state.npc.scene.name = '许岸';
  const first = state.npc['npc-a'], second = state.npc.scene;
  if (first.kind !== 'special') throw new Error('fixture requires a special NPC');
  const actor = (id: string) => ({ kind: 'npc' as const, id });
  const memory = (id: string, target: string) => ({
    id, text: '协助整理诊室', knowledgeSource: '亲历', sourceTurnIds: [],
    affectedEntityRefs: [actor(target)], visibility: 'npc_private' as const, createdAtGameTime: state.worldClock,
  });
  first.memories = [memory('memory-first', second.id)];
  second.memories = [memory('memory-second', first.id)];
  first.relationshipNetwork = [{ npcId: second.id, name: second.name, relationship: '同事', description: '' }];
  state.npc.remaining = { ...first, id: 'remaining', identityKey: 'remaining-person', onScene: false,
    name: '仍在档人物', memories: [memory('memory-remaining', second.id)],
    relationshipNetwork: [{ npcId: first.id, name: first.name, relationship: '同事', description: '' }] };
  state.contactNpcIds = [first.id, second.id];
  first.phoneContact = { status: 'known' };
  second.phoneContact = { status: 'known' };
  state.organizations['org-a'] = { ...organizationBase, kind: 'gang', industries: [],
    keyNpcIds: [first.id, second.id], members: [{ npcId: first.id, position: '主任' }, { npcId: second.id, position: '助理' }] };
  state.phone.threads = Object.fromEntries([first.id, second.id].map(npcId => [npcId, {
    kind: 'direct', npcId, createdAt: state.worldClock, createdTurnId: 'fixture-turn',
    messages: [{ id: 'message-' + npcId, sender: 'npc', medium: 'text', text: '诊室开门了。', at: state.worldClock,
      source: 'story', sourceTurnId: 'fixture-turn', deliveredTurnId: 'fixture-turn' }],
  }]));
  state.phone.moments = [{ id: 'post', author: actor(first.id), at: state.worldClock, text: '今日值班',
    npcLikes: [second.id], npcComments: [{ npcId: second.id, at: state.worldClock, text: '我也在。' }] }];
  state.economy.otherAssets.desk = { currencyId: 'CNY', id: 'desk', name: '诊室办公桌', ownerRef: actor(second.id),
    kind: 'other', source: '诊室资产', estimatedValue: 500, statusText: '', category: '办公', details: '' };
  const history = historyState(1);
  state.revision = history.revision;
  state.turnNumber = history.turnNumber;
  state.journal = history.journal;
  state.saveId = 'mutual-npc-delete';
  const entry = { state };
  await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation);
  const base = await repo.loadVariableSnapshot(state.saveId);
  const working = structuredClone(base.state);
  delete working.npc[first.id];
  delete working.npc[second.id];
  const node = await repo.history.create(state.saveId, '批删前');
  const saved = await repo.savePlayerVariables(base, working);
  const reordered = { ...base.state, npc: Object.fromEntries(Object.entries(base.state.npc).reverse()) };
  const otherOrder = validateVariableEdit(reordered, working);
  expect(otherOrder.memories.formerNpcMemories).toEqual(saved.state.memories.formerNpcMemories);
  expect(saved.state.phone.momentEditVersion).toEqual(expect.any(String));
  const committedPhone = { ...saved.state.phone };
  delete committedPhone.momentEditVersion;
  expect(otherOrder.phone).toEqual(committedPhone);
  expect(saved.state.memories.formerNpcMemories?.map(row => row.memories[0].affectedEntityRefs)).toEqual([[], []]);
  expect(saved.state.npc.remaining).toMatchObject({ memories: [{ affectedEntityRefs: [] }], relationshipNetwork: [{ name: first.name }] });
  expect(saved.state.npc.remaining).not.toHaveProperty('relationshipNetwork.0.npcId');
  expect(saved.state.organizations['org-a']).toMatchObject({ keyNpcIds: [], members: [] });
  expect(saved.state.phone.threads).toEqual({});
  expect(saved.state.phone.formerDirectThreads?.map(thread => thread.messages[0].text)).toEqual(['诊室开门了。', '诊室开门了。']);
  expect(saved.state.phone.moments?.[0]).toMatchObject({ author: { kind: 'formerNpc', name: first.name }, npcLikes: [], npcComments: [{ formerName: second.name }] });
  expect(saved.state.economy.otherAssets.desk.ownerRef).toBeUndefined();
  expect((await repo.history.preview(state.saveId, { kind: 'manual', id: node.id })).state.npc[first.id].memories).toEqual(first.memories);
  repo.close();
  repo = await SaveRepository.open('vars', factory);
  expect(await repo.loadVariableSnapshot(state.saveId)).toEqual(saved);
});

it('同批删除地点层级、组织、事件、任务和债务时，保留其余实体并清理关联', () => {
  const base = worldState();
  base.locations.area = { id: 'area', name: '园区', parentId: 'chongqing' };
  base.locations.building = { id: 'building', name: '诊室', parentId: 'area' };
  base.locations.room = { id: 'room', name: '办公室', parentId: 'building' };
  base.organizations['org-a'] = { ...organizationBase, kind: 'gang', industries: [],
    currentTaskIds: ['assigned'], relations: [{ organizationId: 'org-b', relation: '协作', description: '' }] };
  base.organizations['org-b'] = { ...organizationBase, id: 'org-b', kind: 'gang', industries: [],
    relations: [{ organizationId: 'org-a', relation: '协作', description: '' }] };
  base.tasks.assigned = { ...task('assigned'), actorRef: { kind: 'organization', id: 'org-a' }, locationId: 'building',
    linkedEventId: 'old-event' };
  base.tasks.removed = { ...task('removed'), linkedEventId: 'kept-event' };
  base.events['old-event'] = { ...event('old-event'), linkedTaskIds: ['assigned'] };
  base.events['kept-event'] = { ...event('kept-event'), linkedTaskIds: ['removed'], locationId: 'building' };
  base.economy.debts.loan = { currencyId: 'CNY', id: 'loan', creditor: '银行', principal: 100, outstanding: 100, status: 'active',
    repaymentTerms: '', collateralAssetIds: ['property'], autoPaymentAuthorized: false, source: '契约' };
  base.economy.properties.property = { currencyId: 'CNY', id: 'property', kind: 'property', name: '旧铺子',
    ownerRef: { kind: 'organization', id: 'org-a' }, source: '买卖', estimatedValue: 200,
    statusText: '', ownershipText: '', locationId: 'building', mortgageDebtId: 'loan' };
  const edit = structuredClone(base);
  delete edit.locations.area;
  delete edit.locations.building;
  delete edit.organizations['org-a'];
  delete edit.tasks.removed;
  delete edit.events['old-event'];
  delete edit.economy.debts.loan;
  const saved = validateVariableEdit(base, edit);
  expect(saved.locations.room.parentId).toBe('chongqing');
  expect(saved.organizations['org-b'].relations).toEqual([]);
  expect(saved.events['kept-event']).toMatchObject({ linkedTaskIds: [], locationId: 'chongqing' });
  expect(saved.tasks.assigned).toMatchObject({ status: 'cancelled', locationId: 'chongqing' });
  expect(saved.tasks.assigned.actorRef).toBeUndefined();
  expect(saved.tasks.assigned.linkedEventId).toBeUndefined();
  expect(saved.economy.properties.property.locationId).toBe('chongqing');
  expect(saved.economy.properties.property.ownerRef).toBeUndefined();
  expect(saved.economy.properties.property.mortgageDebtId).toBeUndefined();
});
