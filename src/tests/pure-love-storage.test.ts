import { legacyMoneyFixture } from './fixtures/legacyMoney';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { configureTurnStages, createTurnDraft, rerollStory, TurnDraftSchema } from '../domain/drafts';
import { emptyPureLove } from '../domain/pureLove/schema';
import type { GameState } from '../domain/state';
import { parseBackup, serializeBackup } from '../services/storage/backup';
import { request, transaction } from '../services/storage/idb';
import { SaveRepository } from '../services/storage/saveRepository';
import { reserveStageSession } from '../workflows/stageGuard';
import { game, npc } from './fixtures/game';
import { householdFixture, joinFamily } from './fixtures/harem';
import { completeDraft, elapsedVariables, submission } from './fixtures/turn';
import { worldState } from './fixtures/world';

const saveId = 'save-a';
const first = { npcId: 'npc-a', identityKey: 'identity-npc-a' };
const second = { npcId: 'scene', identityKey: 'identity-scene' };
const dbName = 'pure-love-storage';
let repo: SaveRepository, factory: IDBFactory;
beforeEach(async () => {
  factory = new IDBFactory();
  repo = await SaveRepository.open(dbName, factory);
});
afterEach(() => { repo.close(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function pureGame() {
  const state = worldState();
  state.relationshipMode = 'pureLove';
  state.pureLove = emptyPureLove();
  state.haremGenderPreference = 'any';
  state.contactNpcIds = [first.npcId, second.npcId];
  for (const id of state.contactNpcIds) {
    state.npc[id].age = 25;
    state.npc[id].gender = id === first.npcId ? 'female' : 'male';
    state.npc[id].phoneContact = { status: 'known' };
  }
  return state;
}

async function turn() {
  const { draft } = await repo.loadGame(saveId);
  if (draft && !draft.userInput) await repo.bindTurnAction(draft, '继续散步', true, true);
  const variables = await elapsedVariables(repo, '经过一分钟', 60);
  return repo.commitTurn(submission(await completeDraft(repo, { variables }), ''));
}

async function readBackup(text: string) {
  const { entries: [entry] } = await parseBackup(text);
  if (!entry.ok) throw Error(entry.error);
  return entry;
}

async function reopen() {
  repo.close();
  repo = await SaveRepository.open(dbName, factory);
  return repo.loadGame(saveId);
}

it('旧版后宫备份迁移、结算、再次备份保留成员、旧妊娠及私密设置，不补写新字段', async () => {
  const legacy = householdFixture(2);
  legacy.haremGenderPreference = 'male';
  const source = { at: legacy.worldClock, turnId: 'family-fixture', reason: '旧存档记录' };
  const member = legacy.harem!.members['family-0'];
  member.pregnancy = { ...source, status: 'ended', outcome: 'birth', visibility: 'internal' };
  member.plan = { ...source, action: '外出', status: 'planned', visibility: 'player_known' };
  legacy.harem!.pairs.push({ ...source, leftNpcId: 'family-0', rightNpcId: 'family-1',
    relationship: '朋友', cooperation: true, conflict: false, visibility: 'player_known' });
  legacy.npc.child = { ...npc('child'), age: 3 };
  legacy.harem!.children.push({ ...source, childNpcId: 'child', parentNpcId: member.id,
    protagonistParentage: 'confirmed', kinship: 'biological', visibility: 'player_known' });
  const entry = await readBackup(JSON.stringify({ format: 'heijin-backup', version: 1,
    saves: [{ state: legacyMoneyFixture({ ...legacy, schemaVersion: 15 }) }] }));
  await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation);
  await turn();
  const result = await readBackup(await serializeBackup(await repo.exportBackup([saveId]), 'test'));
  expect(result.state.harem).toEqual(legacy.harem);
  expect(result.state.haremGenderPreference).toBe('male');
  expect(result.state).not.toHaveProperty('relationshipMode');
  expect(result.state).not.toHaveProperty('pureLove');
  await expect(repo.compareBackup({ state: pureGame() })).rejects.toMatchObject({ code: 'RELATIONSHIP_MODE_CONFLICT' });
  expect((await reopen()).state).toEqual(result.state);
});

it('已结算时可手动绑定、换人、解绑，偏好变动保留原档案，所有操作不改 NPC 或回合进度', async () => {
  await repo.create(pureGame());
  const settled = await turn();
  const chosen = await repo.setManualPartner(settled, first);
  const id = chosen.state.pureLove!.activeSegmentId!;
  expect(chosen.state.pureLove!.segments[id]).toMatchObject({ ...first, status: 'unconfirmed' });
  expect(chosen.draft).toEqual({ ...settled.draft, draftRevision: settled.draft.draftRevision + 1 });
  expect(await repo.setManualPartner(chosen, first)).toEqual(chosen);
  const saved = await repo.setHaremGenderPreference({
    saveId, expectedRevision: chosen.state.revision, expectedTurnId: chosen.draft!.turnId,
    expectedDraftRevision: chosen.draft!.draftRevision, preference: 'male',
  });
  expect(saved.state.pureLove).toEqual(chosen.state.pureLove);
  const fresh = await reopen();
  const next = await repo.setManualPartner(fresh, second);
  const other = next.state.pureLove!.activeSegmentId!;
  expect(other).not.toBe(id);
  expect(next.state.pureLove!.segments[other]).toMatchObject(second);
  const unbound = await repo.setManualPartner(next, null);
  const { state } = await reopen();
  expect(state).toEqual(unbound.state);
  expect(state.pureLove!.activeSegmentId).toBeUndefined();
  expect(Object.keys(state.pureLove!.segments).sort()).toEqual([id, other].sort());
  expect(state.haremGenderPreference).toBe('male');
  expect(state.npc).toEqual(settled.state.npc);
  expect(state.journal).toEqual(settled.state.journal);
  expect(state.revision).toBe(settled.state.revision);
  expect(state.worldClock).toBe(settled.state.worldClock);
});

it('开局前、生成锁占用、行动已绑定、已有待提交候选时均不改写档案或草稿', async () => {
  await repo.create(pureGame());
  const busy = async () => {
    const current = await repo.loadGame(saveId);
    await expect(repo.setManualPartner(current, first)).rejects.toMatchObject({ code: 'STORY_BUSY' });
    expect(await repo.loadGame(saveId)).toEqual(current);
  };
  await busy();
  const settled = await turn();
  const session = reserveStageSession(saveId);
  try { await busy(); } finally { session.release(); }
  vi.stubGlobal('navigator', { locks: { request: (_: string, _options: object, work: (lock: null) => unknown) => work(null) } });
  try { await busy(); } finally { vi.unstubAllGlobals(); }
  await repo.bindTurnAction(settled.draft, '看看日落', true, true);
  await busy();
  await completeDraft(repo, { variables: await elapsedVariables(repo, '天渐暗', 60) });
  await busy();
});

it('同一存档的跨连接旧选择、旧行动、过期覆盖确认都不能改写新选择', async () => {
  await repo.create(pureGame());
  await turn();
  const other = await SaveRepository.open(dbName, factory);
  try {
    const stale = await other.loadGame(saveId);
    const { confirmation } = await other.compareBackup(stale);
    const chosen = await repo.setManualPartner(stale, first);
    await expect(other.setManualPartner(stale, second)).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
    await expect(other.bindTurnAction(stale.draft!, '迟到的行动', true, true)).rejects.toMatchObject({ code: 'DRAFT_CONFLICT' });
    await expect(other.importBackup(stale, confirmation, { overwrite: true })).rejects.toMatchObject({ code: 'IMPORT_CONFLICT' });
    expect((await other.loadGame(saveId)).state).toEqual(chosen.state);
    const replacement = await repo.compareBackup(stale);
    await repo.importBackup(stale, replacement.confirmation, { overwrite: true });
    await expect(other.setManualPartner(stale, first)).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
    expect((await other.load(saveId)).pureLove).toEqual(emptyPureLove());
  } finally { other.close(); }
});

it('损坏档仍可用同模式备份恢复，能识别模式时不允许跨模式替换', async () => {
  const db = await request(factory.open(dbName));
  const pure = { state: pureGame() }, old = { state: householdFixture(2) };
  try {
    for (const [same, other] of [[pure, old], [old, pure], [{ state: game() }, pure]]) {
      await transaction(db, ['saves'], 'readwrite', tx =>
        request(tx.objectStore('saves').put({ ...same.state, worldClock: '损坏' })));
      await expect(repo.compareBackup(other)).rejects.toMatchObject({ code: 'RELATIONSHIP_MODE_CONFLICT' });
      const comparison = await repo.compareBackup(same);
      expect(comparison.kind).toBe('overwrite-unreadable');
      await repo.importBackup(same, comparison.confirmation, { overwrite: true });
      expect(await repo.load(saveId)).toEqual(same.state);
    }
  } finally { db.close(); }
});

it('身份失效、草稿写入失败时不留下半次手动操作', async () => {
  await repo.create(pureGame());
  const settled = await turn();
  const before = await repo.exportRaw(saveId);
  await expect(repo.setManualPartner(settled, { ...first, identityKey: second.identityKey })).rejects.toThrow();
  const put = IDBObjectStore.prototype.put;
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) {
    if (this.name === 'drafts') throw new DOMException('模拟写入失败', 'QuotaExceededError');
    return put.apply(this, args);
  });
  await expect(repo.setManualPartner(settled, first)).rejects.toMatchObject({ name: 'QuotaExceededError' });
  expect(await repo.exportRaw(saveId)).toEqual(before);
});

it('更换伴侣后撤回、恢复历史收藏和节点备份均取对应时间线的档案及日记原文', async () => {
  await repo.create(pureGame());
  const chosen = await repo.setManualPartner(await turn(), first);
  await turn();
  const [snapshot] = await repo.exportBackup([saveId]);
  const { state } = snapshot;
  // 模拟已有的独立日记。本阶段仅校验随存档原样恢复。
  state.pureLove!.diaries.push({ ...first, id: 'diary-1', segmentId: chosen.state.pureLove!.activeSegmentId!,
    turnId: state.journal.at(-1)!.turnId, at: state.worldClock, body: '  写在散步归来之后。\n' + '风吹过树梢。'.repeat(200) + '\n' });
  const incoming = await readBackup(await serializeBackup([snapshot], 'test'));
  await repo.importBackup(incoming, (await repo.compareBackup(incoming)).confirmation, { overwrite: true });
  expect((await reopen()).state.pureLove).toEqual(state.pureLove);
  const manual = await repo.history.create(saveId, '散步归来');
  const selection = { kind: 'manual' as const, id: manual.id };
  const exported = await repo.history.exportNode(saveId, selection, 'test');
  expect((await readBackup(exported.text)).state.pureLove).toEqual(state.pureLove);
  const after = await turn();
  const stale = await repo.history.preview(saveId, selection);
  const switched = await repo.setManualPartner(await repo.loadGame(saveId), second);
  await expect(repo.history.restore(stale.confirmation, '重来', true, true)).rejects.toMatchObject({ code: 'HISTORY_CONFLICT' });
  expect(switched.state.pureLove!.diaries).toEqual(state.pureLove!.diaries);
  const undo = await repo.undoTurn({ saveId, expectedRevision: after.state.revision, expectedDraft: switched.draft, operationId: 'back' });
  expect(undo.state.pureLove).toEqual(state.pureLove);
  await repo.setManualPartner(await repo.loadGame(saveId), null);
  const { confirmation } = await repo.history.preview(saveId, selection);
  const restored = await repo.history.restore(confirmation, '重新出发', true, true);
  expect(restored.state.relationshipMode).toBe('pureLove');
  expect(restored.state.pureLove).toEqual(state.pureLove);
  expect((await reopen()).state.pureLove).toEqual(state.pureLove);
});

it('异模式的历史收藏与撤回点不能切换本机模式，失败不消费原恢复点', async () => {
  await repo.create(pureGame());
  await turn();
  const manual = await repo.history.create(saveId, '留存的纯爱节点');
  const { state, draft } = await turn();
  // 模拟旧客户端留下的混合时间线，保留同一 saveId、回合、实例和版本。
  delete state.relationshipMode;
  delete state.pureLove;
  const db = await request(factory.open(dbName));
  try {
    await transaction(db, ['saves'], 'readwrite', tx => request(tx.objectStore('saves').put(state)));
  } finally { db.close(); }
  const before = await repo.exportRaw(saveId);
  const conflict = { code: 'RELATIONSHIP_MODE_CONFLICT' };
  const preview = await repo.history.preview(saveId, { kind: 'manual', id: manual.id });
  await expect(repo.history.restore(preview.confirmation, '重新出发', true, true)).rejects.toMatchObject(conflict);
  await expect(repo.undoTurn({ saveId, expectedRevision: state.revision, expectedDraft: draft, operationId: 'back' }))
    .rejects.toMatchObject(conflict);
  expect(await repo.exportRaw(saveId)).toEqual(before);
});

const quote = '两人明确同意从今天开始交往。';
function relationshipDraft(state: GameState) {
  const base = createTurnDraft(saveId, state.revision, 'new-turn', 'regular', '约见朋友');
  const selected = rerollStory(base, { turnKind: 'regular', narrative: quote, summary: quote, variableGuide: [] });
  const draft = TurnDraftSchema.parse({ ...selected, draftRevision: selected.draftRevision + 1,
    stageStatus: { ...selected.stageStatus, entities: 'ready' },
    entities: { storyRevision: selected.storyRevision, candidateRevision: 1, validation: 'structural',
      contactedNpcIds: [second.npcId], result: { unresolved: [], rejectedSuggestions: [], commands: [
        { type: 'UpdateNpc', commandId: 'npc-info', expectedRevision: state.revision, npcId: second.npcId,
          evidence: quote, changes: { relationshipText: '恋人', healthText: '身体健康' } },
        { type: 'ApplyPureLoveChanges', commandId: 'relationship', expectedRevision: state.revision, evidence: quote,
          changes: [{ op: 'establish', ...second, segmentId: 'couple', status: 'dating', mutual: true, quote, relationshipCommandId: 'npc-info' }] },
      ] } },
  });
  return { base, selected, draft };
}

it('备份中缓存的旧偏好候选在导入时复核，重启恢复后保留正文和独立字段', async () => {
  await repo.create(pureGame());
  const { state } = await turn();
  const cached = configureTurnStages(relationshipDraft(state).draft, { useEntityStage: false });
  expect(cached.inactiveCandidates!.entities!.result.commands).toHaveLength(2);
  const [entry] = await repo.exportBackup([saveId]);
  entry.draft = cached;
  entry.state.haremGenderPreference = 'female';
  const incoming = await readBackup(await serializeBackup([entry], 'test'));
  await repo.importBackup(incoming, (await repo.compareBackup(incoming)).confirmation, { overwrite: true });
  const restored = await reopen();
  const active = configureTurnStages(restored.draft!, { useEntityStage: true });
  expect(restored.state.haremGenderPreference).toBe('female');
  expect(active.story).toEqual(cached.story);
  expect(active.entities!.result.commands).toMatchObject([{ type: 'UpdateNpc', changes: { healthText: '身体健康' } }]);
  expect(active.entities!.result.commands[0]).not.toHaveProperty('changes.relationshipText');
  expect(active.entities!.result.rejectedSuggestions).toHaveLength(2);
});

it('另一标签切换私密偏好后，旧页面不能再把原候选写回缓存', async () => {
  await repo.create(pureGame());
  const { state, draft } = await turn();
  await repo.bindTurnAction(draft, '约见朋友', true, true);
  const variables = relationshipDraft(state).draft.entities!.result;
  await completeDraft(repo, { variables, narrative: quote });
  const other = await SaveRepository.open(dbName, factory);
  try {
    const before = (await other.loadDraft(saveId))!;
    const stale = configureTurnStages(before, { useEntityStage: false });
    expect(stale.inactiveCandidates!.entities!.result.commands).toHaveLength(2);
    const saved = await repo.setHaremGenderPreference({ saveId, expectedRevision: state.revision,
      expectedTurnId: before.turnId, expectedDraftRevision: before.draftRevision, preference: 'female' });
    await expect(other.saveDraft(stale, before.draftRevision, undefined, before))
      .rejects.toMatchObject({ code: 'DRAFT_CONFLICT' });
    expect(await other.loadDraft(saveId)).toEqual(saved.draft);
    expect(saved.draft!.entities!.result.commands).toHaveLength(1);
  } finally { other.close(); }
});

it('变量编辑器仅更改纯爱私密偏好时保留正文，复核候选后仍可完成本回合', async () => {
  await repo.create(pureGame());
  const { state, draft } = await turn();
  await repo.bindTurnAction(draft, '约见朋友', true, true);
  const variables = relationshipDraft(state).draft.entities!.result;
  variables.commands.push(...(await elapsedVariables(repo, '一分钟后', 60)).commands);
  const ready = await completeDraft(repo, { variables, narrative: quote });
  const basis = await repo.loadVariableSnapshot(saveId);
  const result = await repo.savePlayerVariables(basis, { ...basis.state, haremGenderPreference: 'female' });
  expect(result.draft?.story).toEqual(ready.story);
  expect(result.draft?.variables).toEqual(ready.variables);
  expect(result.draft?.world).toEqual(ready.world);
  expect(result.draft!.entities!.result.commands).toHaveLength(1);
  const fresh = await reopen();
  const committed = await repo.commitTurn(submission(fresh.draft!, ''));
  expect(committed.state.journal.at(-1)!.story.narrative).toBe(quote);
  expect(committed.state.npc.scene.healthText).toBe('身体健康');
  expect(committed.state.npc.scene.relationshipText).toBe(state.npc.scene.relationshipText);
  expect(committed.state.pureLove).toEqual(emptyPureLove());
});

it.each(['harem', 'pureLove'] as const)('变量编辑器原本需要重置候选的 %s 修改仍保留本轮行动、清除旧正文', async mode => {
  await repo.create(mode === 'pureLove' ? pureGame() : worldState());
  const { draft } = await turn();
  await repo.bindTurnAction(draft, '约见朋友', true, true);
  const ready = await completeDraft(repo, { variables: await elapsedVariables(repo, '一分钟后', 60) });
  const basis = await repo.loadVariableSnapshot(saveId);
  const result = await repo.savePlayerVariables(basis, { ...basis.state, haremGenderPreference: 'male',
    ...(mode === 'pureLove' ? { weatherText: '阴天' } : {}) });
  expect(result.draft!.userInput).toBe(ready.userInput);
  expect(result.draft!.story).toBeUndefined();
  expect(result.draft!.entities).toBeUndefined();
});

it.each(['pureLove', 'harem'] as const)('%s 禁止异模式覆盖、写入候选或从备份缓存恢复越权命令', async mode => {
  const pure = pureGame(), legacy = worldState();
  await repo.create(mode === 'pureLove' ? pure : legacy);
  const { state } = await turn();
  await expect(repo.compareBackup({ state: mode === 'pureLove' ? legacy : pure }))
    .rejects.toMatchObject({ code: 'RELATIONSHIP_MODE_CONFLICT' });
  const { base, selected, draft } = relationshipDraft(state);
  if (mode === 'pureLove') draft.entities!.result.commands = [{
    type: 'ApplyHaremChanges', commandId: 'join', expectedRevision: state.revision,
    evidence: '共同生活', changes: [{ ...joinFamily(first.npcId, 100), op: 'join' }],
  }];
  const entry = { state, draft: base };
  await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation, { overwrite: true });
  const initial = (await repo.loadDraft(saveId))!;
  const story = await repo.saveDraft({ ...selected, draftRevision: initial.draftRevision + 1 }, initial.draftRevision);
  await expect(repo.saveDraft({ ...draft, draftRevision: story.draftRevision + 1 }, story.draftRevision))
    .rejects.toMatchObject({ code: 'RELATIONSHIP_MODE_CONFLICT' });
  expect(await repo.loadDraft(saveId)).toEqual(story);
  const [backup] = await repo.exportBackup([saveId]);
  backup.draft = configureTurnStages(draft, { useEntityStage: false });
  const parsed = await readBackup(await serializeBackup([backup], 'test'));
  expect(parsed.draftDropped).toContain('已跳过草稿');
  expect(parsed.draft).toBeUndefined();
  expect(parsed.state).toEqual(state);
});
