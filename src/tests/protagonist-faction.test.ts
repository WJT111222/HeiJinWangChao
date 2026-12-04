import { describe, expect, it } from 'vitest';
import { commitCommands } from '../domain/commands';
import type { DomainCommand } from '../domain/commands';
import { createTurnDraft, rerollStory, startStageAttempt, type TurnDraft } from '../domain/drafts';
import { prepareVariableProjection, projectTurn } from '../domain/turnProjection';
import { GameStateSchema } from '../domain/state';
import type { GameState } from '../domain/state';
import { parseEntities, parseTextVariables, parseWorld } from '../services/validation/aiOutputs';
import { commandCatalog } from '../services/validation/commandCatalog';
import { textVariableCatalog } from '../executors/variableText/catalog';
import { sharedContext } from '../prompts/sharedContext';
import { organizationState, organizationUpdate, organizationWorld } from './fixtures/organizations';
import { organizations } from './fixtures/game';
import { settleTurn } from '../domain/turnCommit';
import { buildCreationState, newCreation } from '../ui/creation/model';
import { defaultSettings } from '../ui/settings/model';
import { composeTextVariablesPrompt } from '../prompts/composer';
import { contextFor } from '../prompts/context';
import { validateTurnCandidates } from '../services/validation/turnCommit';
import { SaveRepository } from '../services/storage/saveRepository';
import { IDBFactory } from 'fake-indexeddb';
import { saveFixtureStory } from './fixtures/turn';

type Relation = Extract<DomainCommand, { type: 'RecordOrgRelation' }>;
type Knowledge = Extract<DomainCommand, { type: 'RecordOrgKnowledge' }>;
const relation = (organizationId: string, faction?: Relation['faction'], commandId = 'relation'): Relation =>
  ({ type: 'RecordOrgRelation', commandId, evidence: '本幕剧情', organizationId, relation: '正式成员', reason: '本幕正式入伙', ...(faction ? { faction } : {}) });
const bind = (position = '看场', departmentId?: string): Relation['faction'] =>
  ({ action: 'bind', position, bondText: '由引荐人带入会，在夜场看场', ...(departmentId ? { departmentId } : {}) });
const knowledge = (state: GameState, id = 'know-1', organizationId = 'org-gang'): Knowledge =>
  ({ type: 'RecordOrgKnowledge', commandId: id, evidence: '本幕剧情', organizationId,
    entry: { id, category: 'intel', text: '账由二把手的人亲自来收', source: '夜班时亲眼看到', learnedAt: state.worldClock, knowledgeKind: 'observed' } });
const departments = [{ id: 'dept-door', name: '看场组', duty: '夜场看场', headPosition: '红棍', headPublicName: '阿虎', headNpcId: 'person' },
  { id: 'dept-books', name: '账房', duty: '收账分钱' }];
function regularDraft(state: GameState, action = '拜码头入会', narrative = '【旁白】主角在堂口正式拜了码头。') {
  return rerollStory(createTurnDraft(state.saveId, state.revision, 'faction-turn', 'regular', action), {
    turnKind: 'regular', narrative, summary: '本轮行动', variableGuide: [] });
}
const body = (...lines: string[]) => `<thinking>只处理实际变化。</thinking><说明></说明><命令>\n${lines.join('\n')}\n</命令>`;

describe('主势力与组织扩展字段：旧档兼容', () => {
  it('旧存档与旧组织不带新字段照常读取，默认孤身一人', () => {
    const state = organizationState();
    expect(state.protagonistFaction).toBeUndefined();
    for (const org of Object.values(state.organizations)) {
      expect(org.departments).toBeUndefined(); expect(org.members).toBeUndefined(); expect(org.protagonistKnown).toBeUndefined();
    }
    const rawOld = JSON.parse(JSON.stringify(state));
    expect(GameStateSchema.safeParse(rawOld).success).toBe(true);
  });

  it('不带faction的关系记录行为不变', () => {
    const state = organizationState();
    const next = commitCommands(state, 'plain', state.revision, [relation('org-gang')]);
    expect(next.organizations['org-gang']).toMatchObject({ protagonistRelation: '正式成员', relationHistory: ['本幕正式入伙'] });
    expect(next.protagonistFaction).toBeUndefined();
  });
});

describe('主势力绑定：只有一个', () => {
  it('绑定、更新职位与部门、解除', () => {
    const state = organizationState();
    const withDepts = commitCommands(state, 'depts', state.revision, [organizationUpdate('org-gang', { departments })]);
    const bound = commitCommands(withDepts, 'bind', withDepts.revision, [relation('org-gang', bind('看场', 'dept-door'))]);
    expect(bound.protagonistFaction).toEqual({ organizationId: 'org-gang', position: '看场', departmentId: 'dept-door',
      bondText: '由引荐人带入会，在夜场看场', joinedAt: bound.worldClock });
    const promoted = commitCommands(bound, 'promote', bound.revision, [relation('org-gang', { action: 'update', position: '账房先生', departmentId: 'dept-books' }, 'promote')]);
    expect(promoted.protagonistFaction).toMatchObject({ position: '账房先生', departmentId: 'dept-books', joinedAt: bound.protagonistFaction!.joinedAt });
    const cleared = commitCommands(promoted, 'clear-dept', promoted.revision, [relation('org-gang', { action: 'update', departmentId: null }, 'clear-dept')]);
    expect(cleared.protagonistFaction).not.toHaveProperty('departmentId');
    const left = commitCommands(cleared, 'leave', cleared.revision, [relation('org-gang', { action: 'unbind' }, 'leave')]);
    expect(left.protagonistFaction).toBeUndefined();
    expect(left.organizations['org-gang'].relationHistory.length).toBeGreaterThan(0);
  });

  it('改投新势力自动解除旧绑定，并在旧组织关系历史留下记录', () => {
    const state = organizationState();
    const first = commitCommands(state, 'first', state.revision, [relation('org-gang', bind())]);
    const second = commitCommands(first, 'second', first.revision, [relation('org-business', bind('合伙人'), 'second')]);
    expect(second.protagonistFaction).toMatchObject({ organizationId: 'org-business', position: '合伙人' });
    expect(second.organizations['org-gang'].relationHistory.at(-1)).toContain(second.organizations['org-business'].name);
  });

  it.each([
    ['未绑定时更新', [relation('org-gang', { action: 'update', position: '红棍' })]],
    ['未绑定时解除', [relation('org-gang', { action: 'unbind' })]],
    ['部门不存在', [relation('org-gang', bind('看场', 'no-dept'))]],
    ['组织不存在', [relation('no-org', bind())]],
  ] as const)('%s被拒绝，源状态不变', (_name, commands) => {
    const state = organizationState(), before = structuredClone(state);
    expect(() => commitCommands(state, 'bad', state.revision, [...commands])).toThrow();
    expect(state).toEqual(before);
  });

  it('不能对另一个组织更新或解除当前绑定', () => {
    const state = organizationState();
    const bound = commitCommands(state, 'bind', state.revision, [relation('org-gang', bind())]);
    expect(() => commitCommands(bound, 'other', bound.revision, [relation('org-business', { action: 'unbind' }, 'other')])).toThrow();
  });
});

describe('部门、成员与补齐的公开字段', () => {
  it('部门与成员经白名单更新，引用须存在', () => {
    const state = organizationState();
    const next = commitCommands(state, 'roster', state.revision, [organizationUpdate('org-gang', {
      departments, members: [{ npcId: 'person', position: '红棍', departmentId: 'dept-door' }] })]);
    expect(next.organizations['org-gang'].members).toEqual([{ npcId: 'person', position: '红棍', departmentId: 'dept-door' }]);
    for (const changes of [
      { members: [{ npcId: 'missing', position: '看场' }] },
      { departments, members: [{ npcId: 'person', position: '看场', departmentId: 'no-dept' }] },
      { departments: [{ ...departments[0], headNpcId: 'missing' }] },
      { departments: [departments[0], departments[0]] },
      { departments: [{ id: 'secret', name: '暗线', duty: '不公开', headPublicName: null, headNpcId: 'person' }] },
    ]) expect(() => commitCommands(state, 'bad', state.revision, [organizationUpdate('org-gang', changes)])).toThrow();
  });

  it('五个公开字段只属于对应类型', () => {
    const state = organizationState();
    const cases = [['org-gang', { reputationText: '道上都知道' }], ['org-government', { fundingText: '财政拨款' }],
      ['org-civil', { fundingText: '会员捐助' }], ['org-business', { reputationText: '口碑稳定', operatingAreaText: '沿江三区' }]] as const;
    for (const [id, changes] of cases) {
      const next = commitCommands(state, `field-${id}`, state.revision, [organizationUpdate(id, changes)]);
      expect(next.organizations[id]).toMatchObject(changes);
    }
    expect(() => commitCommands(state, 'wrong', state.revision, [organizationUpdate('org-government', { reputationText: '不属于政府' })])).toThrow();
    expect(() => commitCommands(state, 'wrong', state.revision, [organizationUpdate('org-gang', { fundingText: '不属于帮派' })])).toThrow();
  });
});

describe('主角已知列表', () => {
  it('逐条追加；重复ID、未来时间与创建时内联均拒绝', () => {
    const state = organizationState();
    const once = commitCommands(state, 'know', state.revision, [knowledge(state)]);
    expect(once.organizations['org-gang'].protagonistKnown).toHaveLength(1);
    const twice = commitCommands(once, 'know-2', once.revision, [knowledge(once, 'know-2')]);
    expect(twice.organizations['org-gang'].protagonistKnown!.map(row => row.id)).toEqual(['know-1', 'know-2']);
    expect(() => commitCommands(once, 'dup', once.revision, [{ ...knowledge(once), commandId: 'dup' }])).toThrow();
    const future = knowledge(state, 'future');
    expect(() => commitCommands(state, 'future', state.revision, [{ ...future, entry: { ...future.entry, learnedAt: '2099-01-01T00:00:00+08:00' } }])).toThrow();
    const create = { type: 'CreateOrganization' as const, commandId: 'inline', evidence: '正文', organization: { ...organizations[0], id: 'new-gang', name: '新堂口',
      protagonistRelation: '闻所未闻', relationHistory: [], protagonistKnown: [knowledge(state).entry] } };
    expect(() => commitCommands(state, 'inline', state.revision, [create])).toThrow();
  });
});

describe('文本变量协议', () => {
  it('普通回合可绑定主势力并追加已知条目，id与时间由程序填写', async () => {
    const state = organizationState(), selected = regularDraft(state);
    const result = await parseTextVariables(body(
      `set organizations[org-gang].protagonistRelation = ${JSON.stringify({ relation: '正式成员', reason: '本幕拜码头', faction: bind() })}`,
      `push organizations[org-gang].protagonistKnown = ${JSON.stringify({ category: 'holding', text: '金樽KTV是帮里的场子', source: '亲自在那里看场', knowledgeKind: 'observed', statusText: '营业中' })}`,
    ), state, selected);
    expect(result.commands[0]).toMatchObject({ type: 'RecordOrgRelation', faction: { action: 'bind', position: '看场' } });
    expect(result.commands[1]).toMatchObject({ type: 'RecordOrgKnowledge', organizationId: 'org-gang',
      entry: { category: 'holding', text: '金樽KTV是帮里的场子', learnedAt: state.worldClock } });
    expect((result.commands[1] as Knowledge).entry.id).toMatch(/^text-orgknow:/);
  });

  it('已知条目只接受push，且不接受模型自填id', async () => {
    const state = organizationState(), selected = regularDraft(state);
    const value = { category: 'intel', text: '内情', source: '听说', knowledgeKind: 'reported' };
    await expect(parseTextVariables(body(`set organizations[org-gang].protagonistKnown = ${JSON.stringify(value)}`), state, selected)).rejects.toThrow();
    await expect(parseTextVariables(body(`push organizations[org-gang].protagonistKnown = ${JSON.stringify({ ...value, id: 'model-id' })}`), state, selected)).rejects.toThrow();
  });

  it('文本目录列出绑定与已知入口', () => {
    const catalog = textVariableCatalog();
    expect(catalog.entries).toContainEqual(expect.objectContaining({ operation: 'push', path: 'organizations[id].protagonistKnown', commandType: 'RecordOrgKnowledge' }));
    expect(JSON.stringify(catalog.entries.find(e => e.path === 'organizations[id].protagonistRelation')?.valueSchema)).toContain('faction');
  });
});

describe('World权限', () => {
  function worldDraft(state: GameState) {
    const draft = regularDraft(state);
    draft.variables = { result: { commands: [], rejectedSuggestions: [], unresolved: [] }, storyRevision: draft.storyRevision, candidateRevision: 1, requestRevision: 0, validation: 'validated' };
    draft.stageStatus.variables = 'ready';
    return draft;
  }
  it('World不能写主势力绑定，也不能记录主角已知', () => {
    const state = organizationState(), draft = worldDraft(state);
    expect(() => parseWorld(JSON.stringify(organizationWorld([relation('org-gang', bind())])), state, draft)).toThrow();
    expect(() => parseWorld(JSON.stringify(organizationWorld([knowledge(state)])), state, draft)).toThrow();
    expect(() => parseWorld(JSON.stringify(organizationWorld([relation('org-gang')])), state, draft)).not.toThrow();
  });
  it('World可更新部门与成员；目录不展示faction', () => {
    const state = organizationState(), draft = worldDraft(state);
    const update = organizationUpdate('org-gang', { departments, members: [{ npcId: 'person', position: '红棍', departmentId: 'dept-door' }] });
    expect(parseWorld(JSON.stringify(organizationWorld([update])), state, draft).worldCommands).toEqual([update]);
    const world = JSON.stringify(commandCatalog('world').schema);
    expect(world).not.toContain('"faction"');
    expect(world).not.toContain('RecordOrgKnowledge');
  });
});

describe('按需加载的势力上下文', () => {
  it('未绑定时不注入；绑定后三个阶段各带本阶段边界', () => {
    const state = organizationState();
    for (const stage of ['story', 'variables', 'world'] as const)
      expect(sharedContext(state, 3, '', false, { stage, playerInput: '' })).not.toHaveProperty('PROTAGONIST_FACTION');
    const bound = commitCommands(state, 'bind', state.revision, [relation('org-gang', bind())]);
    const policies = new Set<string>();
    for (const stage of ['story', 'variables', 'world'] as const) {
      const context = sharedContext(bound, 3, '', false, { stage, playerInput: '' }) as { PROTAGONIST_FACTION?: { name: string; position: string; policy: string } };
      expect(context.PROTAGONIST_FACTION).toMatchObject({ name: bound.organizations['org-gang'].name, position: '看场' });
      policies.add(context.PROTAGONIST_FACTION!.policy);
    }
    expect(policies.size).toBe(3);
  });
});

describe('部门撤销与开局归属', () => {
  it('撤销主角所在部门时，成员与主角的部门归属同步清空，职位保留，更新不被拒绝', () => {
    const state = organizationState();
    const roster = commitCommands(state, 'roster', state.revision, [organizationUpdate('org-gang', {
      departments, members: [{ npcId: 'person', position: '红棍', departmentId: 'dept-door' }] })]);
    const bound = commitCommands(roster, 'bind', roster.revision, [relation('org-gang', bind('看场', 'dept-door'))]);
    const next = commitCommands(bound, 'reorg', bound.revision, [{ ...organizationUpdate('org-gang', { departments: [departments[1]] }, bound.revision), commandId: 'reorg' }]);
    expect(next.organizations['org-gang'].members).toEqual([{ npcId: 'person', position: '红棍' }]);
    expect(next.protagonistFaction).toMatchObject({ organizationId: 'org-gang', position: '看场' });
    expect(next.protagonistFaction).not.toHaveProperty('departmentId');
  });

  it('只改成员却引用不存在的部门仍然拒绝', () => {
    const state = organizationState();
    expect(() => commitCommands(state, 'bad', state.revision, [organizationUpdate('org-gang', { members: [{ npcId: 'person', position: '红棍', departmentId: 'ghost' }] })])).toThrow();
  });

  it('开局候选可落实有依据的主势力绑定', () => {
    const state = organizationState();
    const draft = rerollStory(createTurnDraft(state.saveId, state.revision, 'opening-turn', 'opening', ''), {
      turnKind: 'opening', narrative: '【旁白】开局。', summary: '开局', variableGuide: [] });
    expect(prepareVariableProjection(state, draft, [relation('org-gang', bind())]).commands).toContainEqual(relation('org-gang', bind()));
  });
});

describe('玩家指定的主势力', () => {
  const sceneOnly = (draft: TurnDraft, commands: DomainCommand[] = []): TurnDraft => ({
    ...draft, useEntityStage: false, useWorldStage: false,
    stageStatus: { story: 'ready', entities: 'skipped', variables: 'ready', world: 'skipped' },
    variables: { validation: 'validated', storyRevision: draft.storyRevision, candidateRevision: 1, requestRevision: 0,
      result: { commands, rejectedSuggestions: [], unresolved: [] } },
  });
  const unrelated = '下雨了，主角坐在窗边看街灯。';

  it('明确指定已建档组织，同回合绑定；再次指定不会重建或变更原加入时间', () => {
    const state = organizationState(), target = state.organizations['org-gang'];
    const draft = sceneOnly(regularDraft(state, `【我的势力：${target.name}】`, unrelated));
    const projected = projectTurn(state, draft);
    expect(projected.protagonistFaction).toMatchObject({ organizationId: target.id, position: '成员' });
    expect(Object.keys(projected.organizations)).toEqual(Object.keys(state.organizations));
    expect(prepareVariableProjection(projected, draft, []).commands).toEqual([]);
    const mention = sceneOnly(regularDraft(state, `我读到「【我的势力：${target.name}】」这句话。`, unrelated));
    expect(projectTurn(state, mention).protagonistFaction).toBeUndefined();
  });

  it('指定未建档组织，同一批次先建档再绑定；改投会解除原主势力', () => {
    const state = organizationState();
    const source = commitCommands(state, 'prior-faction', state.revision, [relation('org-gang', bind())]);
    const draft = sceneOnly(regularDraft(source, '【我的势力：李系】', unrelated));
    const projected = projectTurn(source, draft);
    expect(recorded(projected, draft).map(c => c.type)).toEqual(['CreateOrganization', 'RecordOrgRelation']);
    expect(projected.organizations[projected.protagonistFaction!.organizationId]).toMatchObject({ name: '李系', kind: 'civil' });
    expect(projected.protagonistFaction?.position).toBe('成员');
    expect(projected.organizations['org-gang'].relationHistory.at(-1)).toContain('不再以本组织为主势力');
  });

  it('明确要求解除时用既有文本命令结算，无须正文演出退会', async () => {
    const state = organizationState();
    const source = commitCommands(state, 'prior-faction', state.revision, [relation('org-gang', bind())]);
    const draft = sceneOnly(regularDraft(source, '解除我当前的主势力', unrelated));
    expect(projectTurn(source, draft).protagonistFaction).toBeUndefined();
    const result = await parseTextVariables(body(
      'set organizations[org-gang].protagonistRelation = {"relation":"已退出","reason":"玩家明确要求解除","faction":{"action":"unbind"}}',
    ), source, draft);
    expect(projectTurn(source, sceneOnly(draft, result.commands)).protagonistFaction).toBeUndefined();
  });

  it('指定和加入的直接表述分别复用已有组织、建档未有组织，并保留已推断身份', () => {
    const base = organizationState(), known = Object.values(base.organizations)[0];
    const state = { ...base, organizations: { [known.id]: { ...known, name: '李系' } } };
    const specified = sceneOnly(regularDraft(state, '把李系设为我的势力', unrelated), [relation(known.id, bind('家族子弟'))]);
    expect(projectTurn(state, specified).protagonistFaction).toMatchObject({ organizationId: known.id, position: '家族子弟' });
    const joined = projectTurn(state, sceneOnly(regularDraft(state, '我加入青龙帮', unrelated)));
    expect(joined.organizations[joined.protagonistFaction!.organizationId]).toMatchObject({ name: '青龙帮', kind: 'gang' });
    expect(joined.protagonistFaction?.position).toBe('成员');
  });

  it('自然语言行动作为变量阶段依据，即使没有已建档的组织模块', async () => {
    const saved = organizationState(), state = { ...saved, organizations: {} };
    const draft = sceneOnly(regularDraft(state, '我加入青龙帮', unrelated));
    const prompt = await composeTextVariablesPrompt({ stage: 'variables', mode: 'regular', state, draft,
      userInput: draft.userInput, settings: defaultSettings() });
    const request = prompt.messages.map(message => message.content).join('\n');
    expect(request).toContain('我加入青龙帮');
    expect(request).toContain('PLAYER_ACTION 明确指定、加入或改投主势力');
  });

  it('创角归属由开局结算落实，即使变量模型没有生成组织或玩家关闭了变量生成', () => {
    const form = newCreation();
    form.person = { name: '林舟', age: '30', gender: '女性', appearance: '', personality: '' };
    form.customProfession = '店员';
    form.worldClock = organizationState().worldClock;
    delete form.openingTimePending;
    form.openingFaction = { name: '李系', position: '家族子弟' };
    const state = buildCreationState(form, defaultSettings());
    expect(state.protagonistFaction).toBeUndefined();
    const draft = rerollStory(createTurnDraft(state.saveId, 0, 'player-opening', 'opening', '', false, false, false),
      { turnKind: 'opening', narrative: unrelated, summary: unrelated, variableGuide: [] });
    const settled = settleTurn(state, draft, state.updatedAt);
    expect(settled.organizations[settled.protagonistFaction!.organizationId]).toMatchObject({ name: '李系', kind: 'civil' });
    expect(settled.protagonistFaction).toMatchObject({ position: '家族子弟', joinedAt: state.worldClock });
    expect(settled).not.toHaveProperty('openingFaction');
    expect(settled.turnNumber).toBe(1);
  });

  function settledLikeScene(state: GameState, draft: TurnDraft) {
    const projected = projectTurn(state, draft);
    const worldDraft = { ...draft, useWorldStage: true, stageStatus: { ...draft.stageStatus, world: 'pending' as const } };
    const world = contextFor({ stage: 'world', mode: draft.turnKind, state, draft: worldDraft,
      userInput: draft.userInput, settings: defaultSettings() }).SAVE_STATE as GameState;
    validateTurnCandidates(state, draft);
    const settled = settleTurn(state, draft, state.updatedAt);
    expect(world.protagonistFaction).toEqual(settled.protagonistFaction);
    expect(projected.protagonistFaction).toEqual(settled.protagonistFaction);
    expect(world.organizations).toEqual(settled.organizations);
    expect(projected.organizations).toEqual(settled.organizations);
    expect(projectTurn(state, draft)).toEqual(projected);
    return settled;
  }

  const recorded = (state: GameState, draft: TurnDraft) =>
    state.appliedCommands.filter(entry => entry.turnId === draft.turnId).map(entry => JSON.parse(entry.fingerprint) as DomainCommand);

  it('重复指定已绑定组织时保留晋升、部门、归属依据和原先加入时间', async () => {
    const base = organizationState();
    const roster = commitCommands(base, 'dept-list', base.revision, [organizationUpdate('org-gang', { departments }, base.revision)]);
    const state = commitCommands(roster, 'joined', roster.revision, [relation('org-gang', bind('看场', 'dept-door'))]);
    const draft = regularDraft(state, `【我的势力：${state.organizations['org-gang'].name}】`, unrelated);
    const fields = { position: '账房先生', departmentId: 'dept-books', bondText: '由长辈正式委任' };
    const newTime = new Date(Date.parse(state.worldClock) + 60_000).toISOString();
    const reply = body(`set worldClock = ${JSON.stringify(newTime)}`,
      `set organizations[org-gang].protagonistRelation = ${JSON.stringify({
        relation: '正式管账', reason: '任命新职', faction: { action: 'update', ...fields },
      })}`);
    const result = await parseTextVariables(reply, state, sceneOnly(draft));
    const next = settledLikeScene(state, sceneOnly(draft, result.commands));
    expect(next.worldClock).toBe(newTime);
    expect(next.protagonistFaction).toMatchObject({ ...fields, joinedAt: state.protagonistFaction!.joinedAt });
    expect(recorded(next, draft)).toEqual(result.commands);
    expect(next.organizations['org-gang'].relationHistory.slice(-1)).toEqual(['任命新职']);
  });

  it.each([true, false])('同名组织由合法候选确定稳定 ID，存档顺序不起作用（候选指明：%s）', confirmed => {
    const state = organizationState();
    state.organizations['org-gang'].name = state.organizations['org-civil'].name = '北岸同盟';
    const draft = sceneOnly(regularDraft(state, '把北岸同盟设为我的势力', unrelated),
      confirmed ? [relation('org-civil', bind('志愿者'))] : []);
    const next = settledLikeScene(state, draft);
    expect(next.protagonistFaction?.organizationId).toBe(confirmed ? 'org-civil' : undefined);
    expect(recorded(next, draft)).toEqual(draft.variables!.result.commands);
  });

  it('同名组织之一被更名，仍沿用模型确认的稳定 ID', () => {
    const state = organizationState();
    state.organizations['org-gang'].name = state.organizations['org-civil'].name = '北岸同盟';
    const draft = sceneOnly(regularDraft(state, '【我的势力：北岸同盟】', unrelated), [
      organizationUpdate('org-civil', { name: '新港互助会' }, state.revision), relation('org-civil', bind('成员')),
    ]);
    const next = settledLikeScene(state, draft);
    expect(next.protagonistFaction?.organizationId).toBe('org-civil');
    expect(next.organizations['org-civil'].name).toBe('新港互助会');
    expect(recorded(next, draft)).toEqual(draft.variables!.result.commands);
  });

  it.each([
    ['无绑定证据', undefined],
    ['已有绑定', 'org-gang'],
    ['候选绑定', 'org-gang'],
  ] as const)('原名称在同回合由其他组织接替（%s）', (evidence, expected) => {
    const base = organizationState(), originalName = base.organizations['org-gang'].name;
    const state = evidence === '已有绑定'
      ? commitCommands(base, 'prior-binding', base.revision, [relation('org-gang', bind())]) : base;
    const commands = [
      organizationUpdate('org-gang', { name: '新港同盟' }, state.revision),
      { ...organizationUpdate('org-civil', { name: originalName }, state.revision), commandId: 'adopt-name' },
      ...(evidence === '候选绑定' ? [relation('org-gang', bind())] : []),
    ];
    const draft = sceneOnly(regularDraft(state, `【我的势力：${originalName}】`, unrelated), commands);
    const next = settledLikeScene(state, draft);
    expect(next.organizations['org-gang'].name).toBe('新港同盟');
    expect(next.organizations['org-civil'].name).toBe(originalName);
    expect(next.protagonistFaction?.organizationId).toBe(expected);
    expect(recorded(next, draft)).toEqual(commands);
  });

  it('回合开始时同名的组织之一更名，但没有绑定证据，维持未绑定', () => {
    const state = organizationState();
    state.organizations['org-gang'].name = state.organizations['org-civil'].name = '北岸同盟';
    const commands = [organizationUpdate('org-civil', { name: '新港互助会' }, state.revision)];
    const draft = sceneOnly(regularDraft(state, '【我的势力：北岸同盟】', unrelated), commands);
    const next = settledLikeScene(state, draft);
    expect(next.organizations['org-civil'].name).toBe('新港互助会');
    expect(next.protagonistFaction).toBeUndefined();
    expect(recorded(next, draft)).toEqual(commands);
  });

  it.each(['新港公司', '澄川工贸'])('同回合更名时复用原 ID：玩家指定%s', name => {
    const state = organizationState();
    const draft = sceneOnly(regularDraft(state, `【我的势力：${name}】`, unrelated),
      [organizationUpdate('org-business', { name: '新港公司' }, state.revision)]);
    const next = settledLikeScene(state, draft);
    expect(next.protagonistFaction?.organizationId).toBe('org-business');
    expect(next.organizations['org-business'].name).toBe('新港公司');
    expect(Object.keys(next.organizations)).toEqual(Object.keys(state.organizations));
  });

  it.each([true, false])('解除候选的最终势力，bind → update 后可解除（候选已经解除：%s）', removed => {
    const base = organizationState();
    const state = commitCommands(base, 'old-binding', base.revision, [relation('org-gang', bind())]);
    const sequence = [relation('org-civil', bind('理事'), 'switch'), relation('org-civil', { action: 'update', position: '顾问' }, 'update')];
    if (removed) sequence.push(relation('org-civil', { action: 'unbind' }, 'done'));
    const draft = sceneOnly(regularDraft(state, '解除我当前的主势力', unrelated), sequence);
    const next = settledLikeScene(state, draft);
    expect(next.protagonistFaction).toBeUndefined();
    const unbind = recorded(next, draft).filter(command => command.type === 'RecordOrgRelation' && command.faction?.action === 'unbind');
    expect(unbind).toHaveLength(1);
    expect(unbind[0]).toMatchObject({ organizationId: 'org-civil', commandId: removed ? 'done' : 'player-faction-unbind' });
  });

  it('实体候选先建组织，创角身份只更正模型的职位，保留部门和关系', async () => {
    const form = newCreation();
    form.person = { name: '林舟', age: '30', gender: '女性', appearance: '', personality: '' };
    form.customProfession = '店员'; form.worldClock = organizationState().worldClock;
    delete form.openingTimePending;
    form.openingFaction = { name: '李系', position: '家族子弟' };
    const state = buildCreationState(form, defaultSettings());
    const draft = rerollStory(createTurnDraft(state.saveId, 0, 'opening-faction', 'opening', '', true, false, true),
      { turnKind: 'opening', narrative: unrelated, summary: unrelated, variableGuide: [] });
    const org = { kind: 'civil', name: '李系', description: '主角的家族', protagonistRelation: '家庭成员', relationHistory: [],
      keyNpcIds: [], currentTaskIds: [], activities: [], departments: [{ id: 'family-office', name: '族务', duty: '联络家族' }] };
    const entities = await parseEntities('<接触者>[]</接触者>' + body(`set organizations[family] = ${JSON.stringify(org)}`), state, draft);
    const staged: TurnDraft = { ...draft, stageStatus: { ...draft.stageStatus, entities: 'ready' },
      entities: { validation: 'structural', storyRevision: draft.storyRevision, candidateRevision: 1, requestRevision: 0,
        contactedNpcIds: entities.contactedNpcIds, result: { commands: entities.commands, rejectedSuggestions: [], unresolved: [] } } };
    const reply = body('set organizations[family].protagonistRelation = {"relation":"家庭成员","reason":"长辈认可","faction":{"action":"bind","position":"管事","departmentId":"family-office","bondText":"经长辈引荐"}}');
    const variables = await parseTextVariables(reply, state, staged);
    const ready = sceneOnly(staged, variables.commands);
    ready.useEntityStage = true;
    ready.stageStatus.entities = 'ready';
    ready.variables!.basedOnEntityRevision = staged.entities!.candidateRevision;
    const next = settledLikeScene(state, ready);
    expect(next.protagonistFaction).toMatchObject({ organizationId: 'family', position: '家族子弟', departmentId: 'family-office',
      bondText: '经长辈引荐', joinedAt: state.worldClock });
    expect(next.organizations.family.protagonistRelation).toBe('家庭成员');
    expect(recorded(next, ready).filter(command => command.type === 'RecordOrgRelation').map(command => command.faction?.action)).toEqual(['bind', 'update']);
    expect(next).not.toHaveProperty('openingFaction');
  });

  it('暂不可用的候选不会写正式存档，重试后按同一投影结算一次', async () => {
    const repo = await SaveRepository.open('faction-retry', new IDBFactory());
    try {
      const old = organizationState();
      const backup = { state: old };
      await repo.importBackup(backup, (await repo.compareBackup(backup)).confirmation);
      const state = await repo.load(old.saveId);
      const rawDraft = createTurnDraft(state.saveId, state.revision, 'faction-retry', 'regular',
        '【我的势力：新港商会】', true, false, false);
      const start = await repo.saveDraft(rawDraft, null);
      const story = await saveFixtureStory(repo, rerollStory(start,
        { turnKind: 'regular', narrative: unrelated, summary: unrelated, variableGuide: [] }), start.draftRevision);
      const attempt = await repo.saveDraft(startStageAttempt(story, ['variables']), story.draftRevision);
      const invalid = sceneOnly(attempt, [relation('missing', bind())]);
      invalid.variables!.requestRevision = attempt.stageRequestRevisions.variables;
      expect(() => validateTurnCandidates(state, invalid)).toThrow();
      expect(await repo.load(state.saveId)).toEqual(state);
      const retry = await repo.saveDraft(startStageAttempt(attempt, ['variables']), attempt.draftRevision);
      const accepted = await parseTextVariables(body('set organizations[org-business].state = {"name":"新港商会"}'), state, retry);
      const ready = sceneOnly({ ...retry, draftRevision: retry.draftRevision + 1 }, accepted.commands);
      ready.variables!.requestRevision = retry.stageRequestRevisions.variables;
      const draft = await repo.saveDraft(ready, retry.draftRevision);
      const snapshot = settledLikeScene(state, draft);
      const request = { draft, nextAction: '', useEntityStage: false, useVariableStage: true, useWorldStage: false };
      const final = await repo.commitTurn(request);
      expect(final.state.protagonistFaction).toEqual(snapshot.protagonistFaction);
      expect(final.state.protagonistFaction?.organizationId).toBe('org-business');
      expect(Object.keys(final.state.organizations)).toEqual(Object.keys(state.organizations));
      const replay = await repo.commitTurn(request);
      expect(replay).toEqual({ ...final, replayed: true });
    } finally { repo.close(); }
  });

  it('关闭场景变量或纯过去回顾时，行动指令不写入主势力', () => {
    const state = organizationState();
    const draft = regularDraft(state, '【我的势力：新港商会】', unrelated);
    const closed = { ...draft, useVariableStage: false, useEntityStage: false, useWorldStage: false,
      stageStatus: { story: 'ready', entities: 'skipped', variables: 'skipped', world: 'skipped' } as const };
    expect(settledLikeScene(state, closed).protagonistFaction).toBeUndefined();

    const npc = state.npc.person;
    const perspectiveRequest = `从${npc.name}的视角`, pastRequest = '回顾去年在码头时的经历';
    const retrospective = regularDraft(state, `【我的势力：新港商会】\n${perspectiveRequest}${pastRequest}`, unrelated);
    retrospective.story!.variableGuide = [{ group: 'time', subjectHint: 'time:retrospective',
      observedFact: JSON.stringify({ npcId: npc.id, perspectiveRequest, pastRequest, temporalScope: 'past_only', currentPlotAdvances: false }) }];
    const readOnly = sceneOnly(retrospective);
    expect(settledLikeScene(state, readOnly).protagonistFaction).toBeUndefined();
  });

});
