import { parseNpcSummary, planNpcSummary } from '../domain/memories/npcMemory';
import { npcSummaryOutput } from './fixtures/npcMemory';
import { IDBFactory } from 'fake-indexeddb';
import { expect, it } from 'vitest';
import type { DomainCommand } from '../domain/commands';
import { createTurnDraft, rerollStory, TurnDraftSchema, type TurnDraft } from '../domain/drafts';
import { projectStoredEntities } from '../domain/entityCandidate';
import { validateVariableEdit } from '../domain/playerVariables';
import type { GameState } from '../domain/state';
import { initializeSystemDoll, systemDollId } from '../domain/systemFlow/doll';
import { systemPoints } from '../domain/systemFlow/rules';
import { createSystemConfig, initializeSystem } from '../domain/systemFlow/templates';
import type { SystemTemplateId } from '../domain/systemFlow/schema';
import { settleTurn } from '../domain/turnCommit';
import { projectTurn } from '../domain/turnProjection';
import { SaveRepository } from '../services/storage/saveRepository';
import { parsePartialEntities, parsePartialVariables, parsePartialWorld } from '../services/validation/partialOutputs';
import { game, gameTime, npc, organizations } from './fixtures/game';
import { completeDraft, elapsedVariables, submission } from './fixtures/turn';
import { worldResult } from './fixtures/world';

function setup(template: SystemTemplateId) {
  const state = Object.assign(game(), { system: initializeSystem(createSystemConfig(template)) });
  initializeSystemDoll(state);
  state.locations.dock = { id: 'dock', name: '码头' };
  return state;
}
function begin(state: GameState, scene = true, world = false, entities = true) {
  const mode = state.turnNumber ? 'regular' : 'opening';
  return rerollStory(createTurnDraft(state.saveId, state.revision, 'round', mode, '动身', scene, world, entities),
    { turnKind: mode, narrative: '主角离开老城来到码头。', summary: '抵达码头。', variableGuide: [] });
}
const wrap = (...lines: string[]) => '<说明>记录实际变化。</说明><命令>\n' + lines.join('\n') + '\n</命令>';
const assign = (path: string, value: unknown) => 'set ' + path + ' = ' + JSON.stringify(value);
const memory = (id: string, text: string) => `push npc[${id}].memories = ` + JSON.stringify({ text, knowledgeKind: 'observed', knowledgeSource: '当面交流', visibility: 'npc_private' });
const affinity = (id: string, to: number) => assign(`npc[${id}].affinityChange`, { to, reason: '当面理解和回应', relationshipText: '相互信任' });
const empty = { commands: [], rejectedSuggestions: [], unresolved: [] };
type Vars = NonNullable<TurnDraft['variables']>['result'];
function setEntities(draft: TurnDraft, { contactedNpcIds = [], cityPlan, ...result }: Vars & { contactedNpcIds?: string[]; cityPlan?: string }) {
  return TurnDraftSchema.parse({ ...draft, stageStatus: { ...draft.stageStatus, entities: 'ready' }, entities: {
    validation: 'structural', storyRevision: draft.storyRevision, candidateRevision: 1, requestRevision: 0, contactedNpcIds, cityPlan, result,
  } });
}
function setScene(draft: TurnDraft, result: Vars) {
  return TurnDraftSchema.parse({ ...draft, stageStatus: { ...draft.stageStatus, variables: 'ready' }, variables: {
    validation: 'validated', storyRevision: draft.storyRevision, candidateRevision: 1, requestRevision: 0, basedOnEntityRevision: draft.entities?.candidateRevision, result,
  } });
}
it('灵偶自己的好感与记忆通过，他人记忆逐行隔离，移动后人物档始终随主角', async () => {
  const state = setup('doll'), id = systemDollId(state)!, name = '长安';
  state.npc[id].name = name;
  state.npc.peer = npc('peer');
  const draft = begin(state);
  const result = await parsePartialEntities(wrap(memory(id, `${name}记得这次陪主角去码头。`), memory('peer', '在长安街看到长安汽车。'),
    memory('peer', '我听见主角像在自言自语。'), affinity(id, 42)), state, draft);
  expect(result.settlement?.skipped).toEqual([]);
  const peerMemory = result.commands.find(c => c.type === 'RecordNpcMemory' && c.npcId === 'peer');
  if (peerMemory?.type !== 'RecordNpcMemory') throw Error('缺少普通人物记忆样本');
  const explicitRef = { ...peerMemory, commandId: 'entity-v1:s1:c5', memory: { ...peerMemory.memory, id: 'peer-explicit-private',
    text: '只有结构化引用能识别这次见面', affectedEntityRefs: [{ kind: 'npc' as const, id }] } };
  const selected = setEntities(draft, { ...result, commands: [...result.commands, explicitRef] });
  const scene = await parsePartialVariables(wrap(assign('protagonist.locationId', 'dock')), state, selected);
  const ready = setScene(selected, scene), projected = projectTurn(state, ready), settled = settleTurn(state, ready, state.updatedAt);
  expect(settled.system).toEqual(projected.system);
  expect(settled.npc[id]).toMatchObject({ affinity: 42, onScene: true, locationId: 'dock', protagonistOnly: true });
  expect(settled.npc[id].memories.map(m => m.text)).toEqual([`${name}记得这次陪主角去码头。`]);
  expect(settled.npc.peer.memories.map(m => m.text)).toEqual(['在长安街看到长安汽车。','我听见主角像在自言自语。']);
  expect(settled.journal.at(-1)?.settlement?.entities?.skipped).toMatchObject([{ commandIndex: 4, reason: 'permission' }]);
  expect(settled.npc.peer.onScene).toBe(false);
  expect(systemPoints(settled.system!).value).toBe(45);
  expect(state.npc[id].affinity).toBe(0);
});

it('灵偶与主角同回合到达同一新地点时保留人物阶段的位置命令', async () => {
  const state = setup('doll'), id = systemDollId(state)!;
  const draft = begin(state, true, true);
  const result = await parsePartialEntities(wrap(assign(`npc[${id}].locationId`, 'dock')), state, draft);
  const [move] = result.commands;
  expect(move).toMatchObject({ type: 'UpdateNpc', npcId: id, changes: { locationId: 'dock' } });
  expect(result.settlement?.skipped ?? []).toEqual([]);

  const selected = setEntities(draft, result);
  expect(projectStoredEntities(state, selected).npc[id].locationId).toBe('chongqing');
  const scene = await parsePartialVariables(wrap(assign('protagonist.locationId', 'dock')), state, selected);
  const ready = setScene(selected, scene);
  const reloaded = TurnDraftSchema.parse(JSON.parse(JSON.stringify(ready)));
  const worldMove: DomainCommand = { type: 'UpdateNpc', commandId: 'world-move', expectedRevision: 0,
    evidence: '场外命令', npcId: id, changes: { locationId: 'dock' } };
  const world = await parsePartialWorld(JSON.stringify(worldResult([worldMove])), state, reloaded);
  expect(world.worldCommands).toEqual([]);
  expect(world.settlement?.skipped).toMatchObject([{ commandIndex: 0, reason: 'permission' }]);
  const complete = TurnDraftSchema.parse({ ...reloaded, stageStatus: { ...reloaded.stageStatus, world: 'ready' }, world: {
    storyRevision: reloaded.storyRevision, candidateRevision: 1, requestRevision: 0,
    basedOnEntityRevision: 1, basedOnVariableRevision: 1, validation: 'validated', result: world,
  } });
  const settled = settleTurn(state, complete, state.updatedAt);
  expect(projectTurn(state, reloaded).npc[id]).toMatchObject({ locationId: 'dock', onScene: true });
  expect(settled.protagonist.locationId).toBe('dock');
  expect(settled.npc[id]).toMatchObject({ locationId: 'dock', onScene: true });
  expect(settled.journal[0].settlement?.entities).toMatchObject({ accepted: 1, skipped: [] });
  expect(settled.appliedCommands).toContainEqual(expect.objectContaining({ commandId: move.commandId }));
  expect(state.protagonist.locationId).toBe('chongqing');
  expect(state.npc[id].locationId).toBe('chongqing');
});

it('主角的移动未通过时仍隔离灵偶独立改写位置', async () => {
  const state = setup('doll'), id = systemDollId(state)!;
  const draft = begin(state);
  const result = await parsePartialEntities(wrap(assign(`npc[${id}].locationId`, 'dock')), state, draft);
  const selected = setEntities(draft, result);
  const scene = await parsePartialVariables(wrap(assign('protagonist', { locationId: 'dock', profession: 12 })), state, selected);
  expect(scene.commands).toEqual([]);
  expect(scene.settlement?.skipped).toHaveLength(1);

  const settled = settleTurn(state, setScene(selected, scene), state.updatedAt);
  expect(settled.protagonist.locationId).toBe('chongqing');
  expect(settled.npc[id]).toMatchObject({ locationId: 'chongqing', onScene: true });
  expect(settled.journal[0].settlement?.entities).toMatchObject({ accepted: 0,
    skipped: [{ commandIndex: 0, reason: 'permission' }] });
  expect(settled.appliedCommands).toEqual([]);
});

it('组织保留文字记录，显式关联灵偶的成员变更和灵偶联系方式仍隔离', () => {
  const state = setup('doll'), id = systemDollId(state)!;
  state.npc[id].name = '长安';
  state.organizations[organizations[0].id] = organizations[0];
  const entity = { type: 'UpdateNpc' as const, commandId: 'entity-v1:s1:c1', expectedRevision: state.revision, npcId: id,
    evidence: '持续陪伴', changes: { phoneContact: { status: 'known' as const }, onScene: false, locationId: 'dock', relationshipText: '熟悉了' },
    affinityChange: { from: 0, to: 20, reason: '关心她' } };
  const org: DomainCommand = { type: 'RecordOrgKnowledge', organizationId: organizations[0].id, commandId: 'text-v1:s1:c1', evidence: '对话',
    entry: { id: 'org-note', category: 'intel', learnedAt: state.worldClock, knowledgeKind: 'reported', source: '会议', text: '到长安区走访长安汽车。' } };
  const selected = setEntities(begin(state), { ...empty, commands: [entity] });
  const membership: DomainCommand = { type: 'UpdateOrganization', commandId: 'text-v1:s1:c2',
    organizationId: org.organizationId, expectedRevision: state.revision, evidence: '登记成员',
    changes: { keyNpcIds: [id] } };
  const ready = setScene(selected, { ...empty, commands: [org, membership] });
  const settled = settleTurn(state, ready, state.updatedAt);
  expect(ready.entities?.result.commands[0]).toEqual(entity);
  expect(settled.npc[id]).toMatchObject({ affinity: 20, onScene: true, locationId: 'chongqing' });
  expect(settled.npc[id].phoneContact).toBeUndefined();
  expect(settled.organizations[organizations[0].id].protagonistKnown).toEqual([org.entry]);
  expect(settled.organizations[organizations[0].id].keyNpcIds).not.toContain(id);
  const report = settled.journal.at(-1)!.settlement!;
  expect(report.entities).toMatchObject({ accepted: 1, skipped: [{ reason: 'permission', commandIndex: 0 }] });
  expect(report.variables).toMatchObject({ accepted: 1, skipped: [{ reason: 'permission', commandIndex: 1 }] });
});

it('场外不能移动灵偶，合法地点同批生效；变量管理移动主角时自动跟随', async () => {
  const state = setup('doll'), id = systemDollId(state)!;
  const selected = setScene(setEntities(begin(state, true, true), empty), empty);
  const move: DomainCommand = { type: 'UpdateNpc', commandId: 'world-move', npcId: id, changes: { onScene: false, locationId: 'dock' }, expectedRevision: 0, evidence: '移动' };
  const create: DomainCommand = { type: 'CreateLocation', commandId: 'location', location: { id: 'quay', name: '栈桥' }, evidence: '城中既有的栈桥' };
  const world = await parsePartialWorld(JSON.stringify(worldResult([move, create])), state, selected);
  expect(world.worldCommands.map(c => c.commandId)).toEqual(['location']);
  expect(world.settlement?.skipped).toMatchObject([{ commandIndex: 0, reason: 'permission' }]);
  const ready = TurnDraftSchema.parse({ ...selected, stageStatus: { ...selected.stageStatus, world: 'ready' }, world: {
    storyRevision: selected.storyRevision, requestRevision: 0, candidateRevision: 1, basedOnEntityRevision: 1, basedOnVariableRevision: 1, validation: 'validated', result: world,
  } });
  expect(settleTurn(state, ready, state.updatedAt).locations.quay.name).toBe('栈桥');
  const edited = structuredClone(state);
  edited.protagonist.locationId = 'dock';
  expect(validateVariableEdit(state, edited).npc[id].locationId).toBe('dock');
  edited.npc[id].locationId = 'somewhere-else';
  expect(() => validateVariableEdit(state, edited)).toThrow(/灵偶/);
});

it('红颜只接受已成立的成年女性目标，拒绝未成年、年龄不明及参与者中出现的未成年', async () => {
  const state = setup('red');
  state.npc.young = { ...npc('young'), name: '未成年同学', age: 17, gender: 'female' };
  state.npc.unknown = { ...npc('unknown'), name: '陌生人', gender: 'female' };
  const draft = begin(state);
  const actor = { ...npc('adult'), name: '店长', gender: 'female', age: 25 };
  const result = await parsePartialEntities('<接触者>["adult"]</接触者>' + wrap(assign('npc[adult]', actor)), state, draft);
  const selected = setEntities(draft, result);
  const propose = (id: string, target: string, participantNpcIds?: string[]) => assign('system.proposeTask', { task: {
    id, npcId: target, participantNpcIds, goal: '了解她的事业', condition: '聊聊开店的经历', kind: 'normal', deadline: '2026-10-19T08:00:00+08:00',
    reward: { points: 3, deliveries: [] },
  } });
  const scene = await parsePartialVariables(wrap(propose('one', 'young'), propose('two', 'unknown'), propose('three', 'adult', ['young']),
    propose('valid', 'adult')), state, selected);
  expect(scene.settlement?.skipped.map(row => row.commandIndex)).toEqual([0, 1, 2]);
  expect(settleTurn(state, setScene(selected, scene), state.updatedAt).system?.tasks.map(t => t.id)).toEqual(['valid']);
});

it('跨档后当回合再降低不会漏奖，重试和撤回不留下已发档位或积分', async () => {
  const state = setup('doll'), id = systemDollId(state)!;
  const repo = await SaveRepository.open('doll-affinity-undo', new IDBFactory());
  try {
    await repo.create(state);
    const opening = await completeDraft(repo, { variables: await elapsedVariables(repo, '结束开场', 60), world: worldResult([]) });
    const first = await repo.commitTurn(submission(opening, '陪灵偶交谈'));
    const delta = (commandId: string, from: number, to: number): DomainCommand => ({ type: 'UpdateNpc', commandId, evidence: '互动',
      expectedRevision: first.state.revision, npcId: id, changes: { relationshipText: '事情有了变化' }, affinityChange: { from, to, reason: '有过一次争执' } });
    const ready = await completeDraft(repo, { variables: { ...empty, commands: [delta('rise', 0, 41), delta('fall', 41, 15)] }, world: worldResult([]) });
    const input = submission(ready, '');
    const next = await repo.commitTurn(input);
    expect((await repo.commitTurn(input)).replayed).toBe(true);
    expect(next.state.npc[id].affinity).toBe(15);
    expect(systemPoints(next.state.system!).value).toBe(45);
    const view = await repo.loadGame(state.saveId);
    const restored = await repo.undoTurn({ saveId: state.saveId, expectedRevision: view.state.revision, expectedDraft: view.draft, operationId: 'undo-tier' });
    expect(restored.state.system).toEqual(first.state.system);
    expect(restored.state.npc[id].affinity).toBe(0);
  } finally { repo.close(); }
});

it('时钟来自有效授权，关闭现场且未推进时不会按旧暂停补发；正式暂停和整日衰减与场外投影一致', () => {
  for (const template of ['custom', 'clown'] as const) {
    const state = setup(template);
    state.turnNumber = state.revision = 1;
    state.journal.push({ turnId: 'earlier', revision: 1, relatedActorRefs: [], story: { turnKind: 'opening', narrative: '进入城中。', summary: '抵达。', variableGuide: [] } });
    state.system.pointSources = [{ kind: 'periodic', intervalHours: 12, points: 4 }];
    if (template === 'clown') state.system.stats.find(s => s.id === 'attention')!.value = 100;
    const pause = (enabled: boolean) => rerollStory(createTurnDraft(state.saveId, state.revision, 'pause-clock', 'regular', '等待', enabled, false, false),
      { turnKind: 'regular', narrative: '主角等过了一天。', summary: '等待。', variableGuide: [{ group: 'time', subjectHint: 'time:pause', observedFact: '2026-10-19T08:00:00+08:00', textEvidence: '等待一天' }] });
    const off = settleTurn(state, pause(false), state.updatedAt);
    expect(off.worldClock).toBe(gameTime);
    expect(systemPoints(off.system!).value).toBe(30);
    const ready = setScene(pause(true), empty);
    const next = settleTurn(state, ready, state.updatedAt);
    expect(next.system).toEqual(projectTurn(state, ready).system);
    expect(systemPoints(next.system!).value).toBe(38);
    if (template === 'clown') expect(next.system?.stats.find(s => s.id === 'attention')?.value).toBe(80);
  }
});
it('恢复实体草稿时隔离携私密记忆的建档及仅依赖该 ID 的更新，保留其他合法建档', () => {
  const state = setup('doll'), id = systemDollId(state)!;
  const invalid = npc('new-one');
  invalid.memories.push({ id: 'inline-note', text: '我看到她。', knowledgeSource: '当场亲历', visibility: 'npc_private', sourceTurnIds: ['round'],
    createdAtGameTime: gameTime, affectedEntityRefs: [{ kind: 'npc', id }] });
  const commands: DomainCommand[] = [
    { type: 'CreateNpc', npc: invalid, commandId: 'entity-v1:s1:c1', evidence: '新人物' },
    { type: 'UpdateNpc', npcId: invalid.id, changes: { healthText: '精力充沛' }, expectedRevision: 0, commandId: 'entity-v1:s1:c2', evidence: '此人可见' },
    { type: 'CreateLocation', location: { id: 'bridge', name: '桥头' }, commandId: 'entity-v1:s1:c3', evidence: '新地点' },
  ];
  const ready = setScene(setEntities(begin(state), { ...empty, commands, contactedNpcIds: [invalid.id] }), empty);
  const next = settleTurn(state, ready, state.updatedAt);
  expect(next.locations.bridge).toBeDefined();
  expect(next.npc[invalid.id]).toBeUndefined();
  expect(next.journal.at(-1)?.settlement?.entities).toMatchObject({ accepted: 1, skipped: [
    { commandIndex: 0, reason: 'permission' }, { commandIndex: 1, reason: 'dependency' },
  ] });
});

it('纯历史回顾不结算人物好感、周期或衰减，即使当前档存在尚未处理的时间余量', () => {
  const state = setup('clown');
  state.npc.peer = npc('peer');
  state.turnNumber = state.revision = 1;
  state.journal.push({ turnId: 'prior', revision: 1, relatedActorRefs: [], story: { turnKind: 'opening', narrative: '开局。', summary: '开局。', variableGuide: [] } });
  state.system.stats.find(s => s.id === 'attention')!.value = 100;
  state.system.pointSources = [{ kind: 'periodic', intervalHours: 2, points: 10 }, { kind: 'affinity', threshold: 20, points: 5 }];
  const prior = '2026-10-16T08:00:00+08:00';
  state.system.sourceProgress = { decayAt: prior, periodic: { 0: prior } };
  const perspectiveRequest = '从同事的视角', pastRequest = '回顾上周发生的事';
  const turn = rerollStory(createTurnDraft(state.saveId, state.revision, 'past', 'regular', perspectiveRequest + pastRequest, false, false, false),
    { turnKind: 'regular', narrative: '上周的回忆。', summary: '往事。', variableGuide: [
      { group: 'time', subjectHint: 'time:retrospective', observedFact: JSON.stringify({ npcId: 'peer', perspectiveRequest, pastRequest, temporalScope: 'past_only', currentPlotAdvances: false }), textEvidence: '往事' },
    ] });
  expect(settleTurn(state, turn, state.updatedAt).system).toEqual(state.system);
});

it('NPC 摘要事务按权限保留原始记录，灵偶自己的摘要和其他模板不受影响', async () => {
  for (const template of ['doll', 'custom'] as const) {
    const state = setup(template), doll = systemDollId(state);
    if (doll) state.npc[doll].name = '长安';
    state.npc.peer = npc('peer');
    state.npc.linked = npc('linked');
    const owners = doll ? ['peer', 'linked', doll] : ['peer'];
    for (const owner of owners)
      state.npc[owner].memories.push({ id: 'raw-' + owner, text: '记得这次谈话。', knowledgeSource: '亲历', createdAtGameTime: gameTime,
        visibility: 'npc_private', sourceTurnIds: [], affectedEntityRefs: [{ kind: 'npc', id: owner }, ...(owner === 'linked' && doll ? [{ kind: 'npc' as const, id: doll }] : [])] });
    const repo = await SaveRepository.open('summary-' + template, new IDBFactory());
    try {
      await repo.create(state);
      for (const id of owners) {
        const { state: live, lineage } = await repo.loadMemoryContext(state.saveId);
        const batch = planNpcSummary(live, id, { sourceIds: ['raw-' + id] })!;
        const output = npcSummaryOutput(batch);
        output.summaries[0].text = '长安街车展的消息。';
        const summaries = parseNpcSummary(JSON.stringify(output), batch, 'sum-' + id);
        if (id === 'linked') {
          await expect(repo.saveNpcSummary(batch, summaries, lineage)).rejects.toMatchObject({ code: 'MEMORY_OUTPUT', diagnostic: { reason: 'source_permission' } });
          expect(await repo.load(state.saveId)).toEqual(live);
        } else {
          const saved = await repo.saveNpcSummary(batch, summaries, lineage);
          expect(saved.memories.npcSummaries[id]).toEqual(summaries);
        }
      }
    } finally { repo.close(); }
  }
});
