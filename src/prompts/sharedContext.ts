import { economyForModel } from './economyContext';
import { initialCompanionIds } from '../domain/npc/initialCompanions';
import { pureLoveContext } from '../domain/pureLove/projection';
import { householdContext } from '../domain/harem/projection';
import { currentStanding, haremGenderPreference } from '../domain/harem/schema';

// 只在存在现役成员时注入场外边界。地位、加入退出、妊娠和子女只由人物阶段写入。
const HAREM_WORLD_POLICY = '后宫成员也是世界里的人：场外安排其行动时须符合其后宫身份、地位、妊娠及子女状况，不写与之矛盾的后台剧情。World只能用ApplyHaremBackground推进离场成员的重要计划（plan）、离场成员之间的关系（pair）和家庭总体局势（overview）；在场成员与本回合Variables已写的同一项不碰。地位、加入退出、妊娠及亲子由人物与实体写入。没有实质场外变化就不写。';
import type { GameState } from '../domain/state';
import { npcContext } from './npcContext';
import { recallJournal } from '../domain/memories/recall';
import type { RecallCues } from '../domain/memories/recall';
import { talentContext } from './talentContext';
import { openingCityContext } from '../domain/openingCity';
import { openingTimeZone } from '../domain/openingTime';
import { factionContext } from './factionContext';
import { withVariableContext } from '../services/ai/variableContextDiagnostic';

// Model-facing snapshot revision is independent of the IndexedDB and backup formats.
const modelSnapshotVersion = 16;

/** 普通笔记只供当轮 Variables。旧草稿保留原有结构化上下文。 */
export function storyForSubsequentStages(story: GameState['journal'][number]['story']) {
  const { variableGuideRaw, variableGuideRawTruncated, variableGuideReferences, ...facts } = story;
  void variableGuideRawTruncated;
  void variableGuideReferences;
  if (variableGuideRaw !== undefined)
    facts.variableGuide = facts.variableGuide.filter(guide => guide.eventInteraction || guide.eventNarration ||
      (guide.group === 'time' && guide.subjectHint === 'time:retrospective'));
  return facts;
}

/** 三阶段共用的模型只读背景。调用方决定正式基线或合法 Variables 投影；
 * 阅读范围不参与任何命令授权。永久 journal 保持现有窗口/检索，幂等凭据不注入。 */
export function sharedContext(state: GameState, windowSize: number, query: string, recall: boolean,
  cues: RecallCues & { worldEnabled?: boolean } = { stage: 'story', playerInput: query }) {
  const { system, playMode, phone, relationshipMode, pureLove, harem: savedHarem, journal, appliedCommands, dormantNpcProfiles, legacyBirthdayBaseline, nearbyAssessment, npc, memories, openingCityProfile, openingFaction, initialCompanionProfiles, ...snapshot } = state;
  // Never spread the private archive (including diaries) or mode into SAVE_STATE.
  void pureLove;
  const harem = relationshipMode === 'pureLove' ? undefined : savedHarem;
  // 开局蓝图只在三段初始化单独提供。
  void system; // Only Story and the scene receive the private system block.
  void phone; // Stage-specific phone history is selected separately. Never send the raw queue.
  void npc;
  void appliedCommands;
  void dormantNpcProfiles; // Persistence-only: not author context, knowledge, retrieval or summary input.
  void legacyBirthdayBaseline;
  void nearbyAssessment; // Only EVENT_SCHEDULE publishes the location-specific assessment.
  if (cues.stage === 'story') {
    snapshot.events = Object.fromEntries(Object.entries(snapshot.events).map(([id, event]) => {
      const { locationText, developmentPhase, revealVia, ...record } = event;
      void locationText; void developmentPhase; void revealVia;
      return [id, record];
    }));
    snapshot.retiredEvents = Object.fromEntries(Object.entries(snapshot.retiredEvents).map(([id, event]) => {
      if (event.detail?.locationText === undefined) return [id, event];
      const { locationText, ...detail } = event.detail;
      void locationText;
      return [id, { ...event, detail }];
    }));
  }
  const memory = withVariableContext(cues.stage, 'shared.recall', () => recallJournal(state, windowSize, cues, recall));
  const recent = journal.slice(-windowSize);
  const recalled = new Set(memory.recalledTurns.map(t => t.turnId));
  const sources = new Set([...recent.map(t => t.turnId), ...recalled]);
  // 已结束的档案保留可寻址索引。当前、近期与明确引用的档案保留全文。
  const cityArchive = playMode?.kind === 'adventure' && state.turnNumber > 0 ? (() => {
    const query = [cues.playerInput, cues.storyText, JSON.stringify(cues.variableGuide), JSON.stringify(cues.validatedVariables)].join('\n');
    const relevant = (id: string, title: string, turns: readonly string[]) =>
      query.includes(id) || Boolean(title && query.includes(title)) || turns.some(turn => sources.has(turn));
    return {
      events: Object.fromEntries(Object.values(snapshot.events).map(event => [event.id,
        !['resolved','cancelled'].includes(event.status) || relevant(event.id,event.title,event.sourceTurnIds) ? event
          : { id:event.id, title:event.title, status:event.status, actorRefs:event.actorRefs, parentEventId:event.parentEventId, outcome:event.outcome }])),
      retiredEvents: Object.fromEntries(Object.values(snapshot.retiredEvents).map(event => [event.id,
        relevant(event.id,event.detail?.title ?? '',event.sourceTurnIds) ? event
          : { id:event.id, title:event.detail?.title, status:event.status, parentEventId:event.parentEventId, retiredAt:event.retiredAt }])),
      timeline: state.timeline.map(entry => relevant(entry.id,entry.title,[entry.sourceTurnId]) ? entry
        : { id:entry.id, title:entry.title, actorRefs:entry.actorRefs, relatedEntryIds:entry.relatedEntryIds }),
    };
  })() : undefined;
  const partner = pureLoveContext(state, cues.stage, recalled, cues.worldEnabled);
  const people = withVariableContext(cues.stage, 'shared.npc', () => npcContext(state, cues, sources, partner?.active?.npcId));
  // 冻结定义只进入 PROTAGONIST_TALENT。不要在存档、开局资料或文学预设角色卡中重复。
  const { customTalent, ...protagonist } = state.protagonist;
  snapshot.protagonist = protagonist;
  // Pending international saves from before named clocks still carry their confirmed opening geography.
  if (state.openingTimePending && openingCityProfile && 'geography' in openingCityProfile)
    snapshot.timeZone = openingTimeZone(state);
  const talent = talentContext(protagonist.talentId, cues.stage, customTalent);
  const openingCity = openingCityContext(state, cues.stage === 'variables');
  const faction = factionContext(state, cues.stage);
  const householdPolicy = harem && cues.stage === 'world' && Object.values(harem.members).some(m => currentStanding(m) !== null) ? HAREM_WORLD_POLICY : undefined;
  const preference = haremGenderPreference(state);
  const household = harem ? householdContext(harem, state.npc, cues.stage !== 'story', query, state) : undefined;
  return {
    ...(openingCity ? { OPENING_CITY: openingCity } : {}),
    ...(openingFaction && (cues.stage === 'story' || cues.stage === 'entities' || cues.stage === 'variables')
      ? { OPENING_FACTION: { ...openingFaction, basis: '玩家在创角时指定的现有归属，可以自然承接，由主角与现场阶段登记。' } } : {}),
    ...(talent ? { PROTAGONIST_TALENT: talent } : {}),
    ...(faction ? { PROTAGONIST_FACTION: faction } : {}),
    ...(householdPolicy ? { HAREM_WORLD_POLICY: householdPolicy } : {}),
    ...(partner ? { PURE_LOVE_CONTEXT: partner } : {}),
    SAVE_STATE: { ...snapshot, economy: economyForModel(state, [query, cues.storyText, JSON.stringify(cues.validatedVariables)].join('\n')), schemaVersion: modelSnapshotVersion, haremGenderPreference: preference, ...cityArchive,
      ...(!state.initialCompanionId && initialCompanionProfiles ? { initialCompanionIds: initialCompanionIds(state) } : {}), ...(household ? { harem: household } : {}), npc:people.npc, memories:{ immediateWindowSize: memories.immediateWindowSize, short: memories.short, medium: memories.medium,
      long: memories.long, npcSummaries: people.npcSummaries }, worldClock: state.openingTimePending ? null : state.worldClock },
    MEMORY_CONTEXT: {
      ...memory,
      immediateWindowSize: windowSize,
      // 分层记忆与人物只读投影仅位于SAVE_STATE；召回只补journal经过，不重抄摘要。
      summaries: [],
      summarySource: 'SAVE_STATE.memories',
      summaryPolicy: '分层记忆完整保留，人物记忆按NPC_CONTEXT只读投影；同一sourceTurnId在近期正文、旧史原文与多层总结中表示同一来源，不是多次独立事件，不重新记账。',
      // 普通坏项原文只供生成当轮 Variables，和历史事实、检索材料分开。
      recentTurns: recent.map((entry, index) => {
        return { turnId: entry.turnId, turnNumber: journal.length - recent.length + index + 1,
          revision: entry.revision, relatedActorRefs: entry.relatedActorRefs, ...storyForSubsequentStages(entry.story) };
      }),
    },
    NPC_CONTEXT: people.index,
    NPC_KNOWLEDGE_POLICY: '人物资料以SAVE_STATE.npc稳定ID归属，总结以SAVE_STATE.memories.npcSummaries同ID归属；模型可读取世界作者背景，分层不授予其他角色知识，阅读不授予主角或其他NPC知识。亲历、转述、推测及可见性标记保留；总结是历史认知，较新原始记忆中的纠正优先。初始同伴缺少affinityConfirmed时，好感数值仍是未确认占位。客观事件、参与者列表和历史记录不表示每个人已经知晓。Story以全局作者视角保持因果连续，人物言行与叙事披露仍须符合各自知情范围，不自动泄露私人背景。完整状态仅供阅读，不扩大Variables/World命令权限；World仍遵守PROTECTED_SCENE与命令目录。',
  };
}
