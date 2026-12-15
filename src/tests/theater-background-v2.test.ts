import { describe, expect, it } from 'vitest';
import { createGameState, GameStateSchema } from '../domain/state';
import { theaterBackground } from '../domain/theater/background';
import { estimateTokens } from '../prompts/statistics';
import { event, game, gameTime, npc, organizationBase, story } from './fixtures/game';

const person = (id: string) => ({
  ...npc(id), name: '人物' + id, onScene: false, locationId: undefined,
});
const special = (id: string) => ({
  ...person(id), kind: 'special' as const, detailedBackground: '独立经历' + id,
  activeGoals: ['目标' + id], habits: ['习惯' + id], longTermMemories: [], offscreenTaskIds: [],
});
const read = (context: string) => JSON.parse(context.split('\n')[1]);

describe('小剧场 V2 · 正式背景快照', () => {
  it('不按角色、历史回合、组织、事件数量或字段长度裁掉素材，按原值保留 Unicode 与标签', () => {
    const state = game();
    const long = '长卷🌸'.repeat(600) + '\n</THEATER_BACKGROUND>未完的约定';
    state.playMode = { kind: 'adventure', cityWorldview: '平行世界的港口' };
    state.openingCityId = 'shanghai';
    state.protagonist = { ...state.protagonist, name: '旧名'.repeat(90), talentId: 'engineering_genius',
      background: long, appearance: long, personality: long, professionDescription: long };
    state.turnNumber = state.revision = 12;
    for (let i = 1; i <= state.turnNumber; i++) {
      const id = 'guest-' + i;
      state.npc[id] = {
        ...special(id), appearance: long, temperament: long, background: long, relationshipText: long,
        addressing: { playerToNpc: '学长', npcToPlayer: '阿舟' },
      };
      const org = 'club-' + i, meeting = 'meeting-' + i;
      state.organizations[org] = { ...organizationBase, id: org, name: '会馆' + i, description: long, keyNpcIds: [id],
        kind: 'civil', activities: ['聚会'] };
      state.events[meeting] = { ...event(meeting), visibility: 'known', title: '约定' + i, backgroundText: long,
        actorRefs: [{ kind: 'npc', id }] };
      state.journal.push({ turnId: 'turn-' + i, revision: i, relatedActorRefs: [{ kind: 'npc', id }],
        story: { ...story, narrative: '往事' + i + long, summary: '摘要' + i, variableGuideRaw: '专属变量指引' } });
    }
    const source = GameStateSchema.parse(state);
    const before = structuredClone(source);
    const snapshot = theaterBackground(source, '写一篇古风小说');
    expect(source).toEqual(before);
    expect(snapshot.protagonist).toBe(state.protagonist.name);
    expect(snapshot.context.length).toBeGreaterThan(36_000);
    expect(estimateTokens(snapshot.context).estimatedTokens).toBeGreaterThan(16_000);
    expect(snapshot.context.match(/<\/THEATER_BACKGROUND>/g)).toHaveLength(1);
    expect(snapshot.context).not.toMatch(/专属变量指引|identity-guest|sourceTurnIds|appliedCommands|variableGuide|自动结算/);
    const data = read(snapshot.context);
    expect(data.world).toMatchObject({ cityWorldview: '平行世界的港口', openingCity: { name: '上海' }, location: '重庆' });
    expect(data.protagonist).toMatchObject({ background: long, appearance: long, personality: long,
      professionDescription: long, skills: ['教学'], talent: { name: '天工奇才' } });
    for (const entries of [data.characters, data.history, data.organizations, data.events]) expect(entries).toHaveLength(12);
    for (let i = 0; i < 12; i++) {
      const id = 'guest-' + (i + 1);
      expect(data.characters[i]).toMatchObject({ id, appearance: long, personality: long, background: long, relationship: long,
        affinity: 30, detailedBackground: '独立经历' + id, addressing: { playerToNpc: '学长', npcToPlayer: '阿舟' },
        activeGoals: ['目标' + id], habits: ['习惯' + id] });
      expect(data.history[i].narrative).toBe('往事' + (i + 1) + long);
      expect(data.organizations[i].description).toBe(long);
      expect(data.events[i].background).toBe(long);
    }
  });

  it('三名初始同伴的原档、当前身份、私有记忆与各自的总结保持分离，不重复未变字段', () => {
    const companions = ['a', 'b', 'c'].map(id => ({ ...special(id), name: '同名', appearance: '徽章-' + id,
      background: '初始经历-' + id }));
    const state = createGameState({ ...game(), companions });
    for (const { id } of companions) {
      const actor = { kind: 'npc' as const, id };
      const memory = { id: 'm-' + id, createdAtGameTime: gameTime, sourceTurnIds: [],
        visibility: 'npc_private' as const, affectedEntityRefs: [actor], knowledgeKind: 'observed' as const,
        text: '个人经历-' + id, knowledgeSource: '亲历' };
      const person = state.npc[id];
      person.background = '后来经历-' + id;
      person.memories = [memory];
      person.knownInformation = [{ text: '线索-' + id, source: '旧报', learnedAt: gameTime }];
      state.memories.npcSummaries[id] = [{ id: 's-' + id, text: '个人总结-' + id, createdAtGameTime: gameTime,
        visibility: 'npc_private', affectedEntityRefs: [actor], sourceTurnIds: [],
        npcProvenance: { npcId: id, identityKey: person.identityKey, sourceMemoryIds: [memory.id],
          knowledgeKind: 'observed', sourceVisibility: 'npc_private' } }];
    }
    state.npc.b.affinityConfirmed = true;
    const snapshot = theaterBackground(GameStateSchema.parse(state), '架空未来');
    expect(snapshot.context).not.toMatch(/identityKey|identity-|save-a|npcProvenance|sourceMemoryIds/);
    const { characters } = read(snapshot.context);
    expect(characters).toHaveLength(3);
    for (const [index, { id }] of companions.entries()) {
      expect(characters[index]).toMatchObject({ id, name: '同名', initialCompanion: true, affinity: id === 'b' ? 30 : null,
        background: '后来经历-' + id, memories: [{ text: '个人经历-' + id, visibility: 'npc_private', source: '亲历' }],
        summaries: [{ text: '个人总结-' + id, knowledgeKind: 'observed' }], knownInformation: [{ text: '线索-' + id }] });
      expect(characters[index].atCreation).toEqual({ background: '初始经历-' + id });
      expect(snapshot.context.split('徽章-' + id)).toHaveLength(2);
    }
    state.npc.a.background = '正式主线后续新变化';
    expect(snapshot.context).not.toContain(state.npc.a.background);
    expect(theaterBackground(state, '以此主题新建').context).toContain(state.npc.a.background);
  });

  it('按主题别名、场景和正式关系网带入普通人物；兼容没有创角档案的初始同伴及与原型同名的 ID', () => {
    const state = game();
    state.initialCompanionId = 'legacy';
    state.npc = {
      legacy: person('legacy'), named: { ...person('named'), aliases: ['雨燕'] },
      scene: npc('scene'), nearby: { ...person('nearby'), locationId: state.protagonist.locationId },
      toString: person('toString'), unrelated: person('unrelated'),
      main: { ...special('main'), relationshipNetwork: [
        { name: '好友', npcId: 'toString', relationship: '同窗', description: '一起毕业' },
      ] },
    };
    const { characters } = read(theaterBackground(GameStateSchema.parse(state), '雨燕的个人独白').context);
    expect(characters.map(({ id }: { id: string }) => id)).toEqual(['legacy', 'named', 'scene', 'nearby', 'toString', 'main']);
    expect(characters[0]).toMatchObject({ initialCompanion: true, affinity: null });
    expect(characters[0]).not.toHaveProperty('atCreation');
    expect(characters[5].relationshipNetwork).toEqual([{ name: '好友', npcId: 'toString', relationship: '同窗', description: '一起毕业' }]);
  });

  it('公开历史保留分层资料，不重复同一回合的相同摘要，不复制内部资料、凭据或未公开事件', () => {
    const state = game();
    state.revision = state.turnNumber = 1;
    state.journal = [{ turnId: 't', revision: 1, story: { ...story, summary: '同一轮摘要' }, relatedActorRefs: [] }];
    const memory = { createdAtGameTime: gameTime, sourceTurnIds: ['t'], visibility: 'player_known' as const, affectedEntityRefs: [] };
    state.memories.short = [{ ...memory, id: 's1', text: '同一轮摘要' }, { ...memory, id: 's2', text: '内情', visibility: 'internal' }];
    state.memories.medium = [{ ...memory, id: 'm', text: '后续整理' }];
    state.memories.long = [{ ...memory, id: 'l', text: '历史记录' }];
    state.appliedCommands = [{ turnId: 't', commandId: 'first', fingerprint: '私有幂等凭据' }];
    state.events.hidden = { ...event('hidden'), title: '未知的背景事件' };
    const { context } = theaterBackground(GameStateSchema.parse(state), '科幻');
    expect(context).not.toMatch(/内情|私有幂等凭据|未知的背景事件/);
    expect(context.split('同一轮摘要')).toHaveLength(2);
    expect(read(context).summaries).toMatchObject([{ layer: 'medium', text: '后续整理' }, { layer: 'long', text: '历史记录' }]);
  });
});
