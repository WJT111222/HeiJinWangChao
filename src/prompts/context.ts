import { initialCompanionIds, isInitialCompanion } from '../domain/npc/initialCompanions';
import { waitingDecision } from '../domain/events/decisionEntries';
import { openingPopulation, scaleCountingRule } from '../domain/openingScale';
import { daysUntilBirthday } from '../domain/birthdays';
import { hasPhoneContact } from '../domain/npc/contacts';
import { EntityDependencyError } from '../domain/entityDependencyError';
import { partitionMomentActions } from '../domain/momentActions';
import { frozenChatContext, phoneContext } from './phoneContext';
import { projectStoredEntities } from '../domain/entityCandidate';
import { historyCatalogReason } from './historyCatalog';
import { hasSystemCapability } from '../domain/systemFlow/capabilities';
import { isProtagonistOnly } from '../domain/systemFlow/publicity';
import { isAdultWoman } from '../domain/systemFlow/autonomous';
import { systemFlags } from '../domain/systemFlow/rules';
import { isSystemCommandType } from '../domain/systemFlow/protocol';
import { storyEventIndex } from '../domain/events/narration';
import { stageResults } from '../domain/events/stages';
import { worldNpcAllowed, worldTaskNpcAllowed } from '../domain/npc/worldAccess';
import { eventInteractionCommands, pendingEventEntries, presentPendingDecisions } from '../domain/events/interactions';
import { nearbySchedule } from '../domain/events/nearby';
import { worldEventSchedule } from '../domain/events/schedule';
import { protagonistKnownEvent } from '../domain/events/knowledge';
import { openingTimeBase, openingTimeContext, openingTimeSelection } from '../domain/openingTime';
import { calendarClock, localCalendar, offsetOf, worldCalendarClock } from '../domain/localTime';
import { GameStateSchema } from '../domain/state';
import type { GameState } from '../domain/state';
import { TurnDraftSchema } from '../domain/drafts';
import type { TurnDraft } from '../domain/drafts';
import { authorizeLegacyNotificationRecovery } from '../domain/legacyNotificationRecovery';
import type { LegacyNotificationRecovery } from '../domain/events/legacyNotification';
import { fingerprint, type DomainCommand } from '../domain/commands';
import { projectTurnCandidates } from '../domain/turnProjection';
import { SettingsSchema } from '../ui/settings/model';
import type { Settings } from '../ui/settings/model';
import { companionProfiles } from '../services/local/companionProfile';
import type { CompanionProfile } from '../services/local/companionProfile';
import { commandCatalog } from '../services/validation/commandCatalog';
import { variableFailure } from '../services/validation/variableDiagnostics';
import { sceneTextCatalog, textVariableCatalog } from '../executors/variableText/catalog';
import { AiError } from '../services/ai/errors';
import type { AiStage } from '../services/ai/configuration';
import { planNpcSummary, npcSummaryInput } from '../domain/memories/npcMemory';
import { sharedContext, storyForSubsequentStages } from './sharedContext';
import type { MainWorldview } from '../domain/worldbook/mainWorldbook';
import { timePreflight, turnTimePolicy, historicalPerspective } from '../domain/timePreflight';
import { diaryTargets } from '../domain/pureLove/diaryRequest';
import { markVariableContextFailure, withVariableContext, type VariableContextLocation } from '../services/ai/variableContextDiagnostic';

export interface ComposeInput {
  worldview?: MainWorldview;
  oracleNote?: string;
  stage: AiStage | 'memory';
  mode: 'opening' | 'regular';
  state: GameState;
  settings: Settings;
  userInput: string;
  draft?: TurnDraft;
  legacyNotificationRecovery?: LegacyNotificationRecovery;
  domains?: string[];
  memoryTask?: string;
  npcId?: string;
  npcSummaryThreshold?: number;
  companionProfile?: CompanionProfile;
  /** Read-only actions retained on this timeline, keyed by journal turn. */
  historyActions?: Record<string,string>;
  orderOverrides?: Record<string, number>;
  orderPreferences?: Record<string, number>;
  cotAllowed?: boolean;
}
export function worldWeekday(worldClock: string, timeZone?: string) {
  return localCalendar(worldCalendarClock(worldClock, timeZone)).weekday;
}

/** Use the same stage snapshot for the clock, zone and offset, including a projected arrival. */
export function promptTime({ worldClock, timeZone }: { worldClock: string | null; timeZone?: string }) {
  // Preserve explicit ISO offsets on the wire. Legacy saves still derive the
  // weekday from their fixed calendar, just as V2 did before named zones.
  const clock = worldClock && calendarClock(worldClock, timeZone);
  return {
    worldClock: clock,
    worldWeekday: clock ? worldWeekday(clock, timeZone) : undefined,
    ...(timeZone && { timeZone, ...(clock && { utcOffset: offsetOf(clock) }) }),
  };
}
export function checkedInput(input: ComposeInput): ComposeInput {
  let location: VariableContextLocation = 'input.save';
  try {
    const state = GameStateSchema.parse(input.state);
    location = 'input.settings';
    const settings = SettingsSchema.parse(input.settings);
    location = 'input.binding';
    if (state.openingTimePending && input.mode !== 'opening') throw new Error();
    location = 'input.draft';
    const draft = input.draft ? TurnDraftSchema.parse(input.draft) : undefined;
    location = 'input.binding';
    if (
      draft &&
      (draft.saveId !== state.saveId ||
        draft.baseSaveRevision !== state.revision ||
        draft.turnKind !== input.mode)
    )
      throw new Error();
    if (
      (input.stage === 'entities' || input.stage === 'variables' || input.stage === 'world') &&
      (!draft?.story || draft.stageStatus.story !== 'ready')
    )
      throw new Error();
    if (
      (input.stage === 'entities' && !draft?.useEntityStage) ||
      (input.stage === 'variables' && !draft?.useVariableStage) ||
      (input.stage === 'world' && !draft?.useWorldStage)
    )
      throw new Error();
    const recovery = input.legacyNotificationRecovery;
    if (recovery) {
      if (input.stage !== 'story' || !draft) throw new Error();
      const { eventId, entryId, notificationOnly, finishReading } = recovery;
      if (fingerprint(authorizeLegacyNotificationRecovery(state,draft,{eventId,entryId,notificationOnly,finishReading}))
        !== fingerprint(recovery)) throw new Error();
    }
    location = 'input.clone';
    return { ...structuredClone(input), state, settings, draft };
  } catch (error) {
    const failure = new AiError('configuration');
    throw input.stage === 'variables' ? markVariableContextFailure(failure, location, error) : failure;
  }
}
function upcomingBirthdays(state: GameState) {
  if (state.openingTimePending) return [];
  const registered = new Set(state.contactNpcIds);
  const known = Object.values(state.npc).filter(person => !isProtagonistOnly(person) && (
    person.onScene || person.appearedInStory || person.lastInteractionAt !== undefined || isInitialCompanion(state, person.id)
    || registered.has(person.id) || hasPhoneContact(state, person.id)
  ));
  return [state.protagonist, ...known].flatMap(person => {
    if (!person.birthDate) return [];
    const days = daysUntilBirthday(person.birthDate, state.worldClock, state);
    return days >= 0 && days <= 7 ? [{
      id: person.id, name: person.name, month: person.birthDate.month, day: person.birthDate.day, days,
    }] : [];
  }).sort((a, b) => a.days - b.days);
}
export function contextFor(input: ComposeInput): Record<string, unknown> & { SAVE_STATE?: ReturnType<typeof sharedContext>['SAVE_STATE'] } {
  const { stage, settings, draft } = input;
  const { variableGuideRaw, variableGuideRawTruncated, variableGuideReferences, ...story } = draft?.story ?? {};
  const original = input.state;
  const worldEnabled = settings.runtime.useWorldStage && draft?.useWorldStage !== false;
  const allowHarem = original.relationshipMode !== 'pureLove';
  // Pure-love commands belong to the transaction only. Never replay them as model context.
  const visibleEntities = (commands: readonly DomainCommand[]) =>
    commands.filter(command => command.type !== 'ApplyPureLoveChanges' && (allowHarem || command.type !== 'ApplyHaremChanges'));
  const adventure = original.playMode?.kind === 'adventure' ? original.playMode : undefined;
  function cityContext(state: GameState, basis: 'formal' | 'structural' | 'preview' | 'effective') {
    if (!adventure || input.mode !== 'opening' || original.turnNumber !== 0) return {};
    return { CITY_WORLDVIEW: adventure.cityWorldview, ...(adventure.initialScale && Object.keys(adventure.initialScale).length ? {
      CITY_INITIAL_SCALE: { targets: adventure.initialScale, basis, current: openingPopulation(state),
        counting: scaleCountingRule, policy: '有数字的项目是玩家的首次建城目标，尽量满足。未指定项自主。结合原稿及 current 已有记录安排各段生成。' },
    } : {}) };
  }
  function cityPlan(stageBasis: 'structural' | 'effective' | 'preview') {
    const candidate = draft?.useEntityStage && draft.entities;
    if (!adventure || !candidate || !candidate.cityPlan) return {};
    return {
      CITY_PLAN_BASIS: { status: stageBasis, storyRevision: candidate.storyRevision,
        entityRevision: candidate.candidateRevision, authority: 'planning_only' },
      CITY_PLAN: candidate.cityPlan,
    };
  }
  const momentActions = withVariableContext(stage, 'context.turn', () =>
    settings.phone?.momentsEnabled !== false && draft?.userInput && draft.momentPending?.length
      && !historicalPerspective(original, draft) ? partitionMomentActions(original, draft.momentPending).eligible : []);
  const playerMoments = momentActions.length ? { PLAYER_MOMENTS: momentActions.map(row => {
    if (row.kind === 'publish') return row;
    const target = original.phone.moments?.find(post => post.id === row.momentId);
    return target ? { ...row, author: target.author, originalText: target.text } : row;
  }) } : {};
  const frozenChat = draft?.phoneFreeze ? draft.phonePending : undefined;
  const candidateStage = stage === 'variables' || stage === 'world';
  const selected = candidateStage && original.openingTimePending && draft
    ? withVariableContext(stage, 'context.turn', () => openingTimeSelection(original, draft, stage === 'variables' ? [] : undefined)) : undefined;
  const state = selected && draft ? withVariableContext(stage, 'context.turn', () => openingTimeBase(original, draft)) : original;
  const opening = stage === 'story' ? openingTimeContext(original, input.userInput)
    : candidateStage && original.openingTimePending && draft ? selected ? { status: 'candidate', ...selected } : { status: 'pending' } : undefined;
  if (stage === 'story') {
    const events = Object.values(state.events).flatMap((event) => {
      const known = protagonistKnownEvent(event);
      return known ? [known] : [];
    });
    const companions = input.mode === 'opening' ? companionProfiles(state, input.companionProfile) : [];
    const preflight = input.mode === 'regular' ? timePreflight(state, input.userInput) : undefined;
    const birthdays = upcomingBirthdays(state);
    const shared = sharedContext(state, settings.memory.immediateWindowSize, input.userInput, input.mode === 'regular',
      { stage, playerInput: input.userInput, worldEnabled });
    return {
      ...shared,
      ...phoneContext(state, 'story', input.userInput, frozenChat),
      ...frozenChatContext(state,draft,'story'),
      ...playerMoments,
      ...(birthdays.length ? { UPCOMING_BIRTHDAYS: { people: birthdays,
        usage: '参考当前游戏日历，可按剧情自然提及生日。' } } : {}),
      CREATION_PROFILE:
        input.mode === 'opening'
          ? {
              protagonist: shared.SAVE_STATE.protagonist,
              ...(companions.length > 1 ? {
                companions,
                companionContext: '按每份资料的 npcId 与 identityKey 分别承接姓名、经历和关系。根据玩家设定与剧情安排各自是否在本幕出场。',
              } : { companion: companions[0] }),
            }
          : undefined,
      SCENE_NPC_IDS: Object.values(state.npc).filter((npc) => npc.onScene).map(npc=>npc.id),
      KNOWN_EVENTS: events,
      EVENT_NARRATION_INDEX:storyEventIndex(state),
      EVENT_ENTRIES: pendingEventEntries(state),
      EVENT_PARTICIPATION: Object.values(state.events).flatMap(event=>event.protagonistEntry?.status==='presented' && !['resolved','cancelled'].includes(event.status)
        ? [{eventId:event.id,entryId:event.protagonistEntry.id,status:'presented',...(event.entryIntent ? {entryIntent:event.entryIntent} : {})}] : []),
      ...(input.legacyNotificationRecovery ? {
        LEGACY_NOTIFICATION_RECOVERY: {
          eventId:input.legacyNotificationRecovery.eventId, entryId:input.legacyNotificationRecovery.entryId,
          playerAction:'玩家确认此入场仅是无需决定的通知，并选择在本幕读完或听完这条通知，仅收悉。',
          previousStory:storyForSubsequentStages(draft!.story!),
          rule:'重做当前未结算正文，保留已绑定行动与旧选定正文已成立的事实，原样保留其他事件的结构化裁定。明确写出实际读完或听完这条已呈现通知的过程。确实收悉时，只给指定旧入场补交 group=event、eventInteraction.action=acknowledged 及实际 textEvidence。仅呈现或开始播放不够。如果内容实际仍要求批准、选择、回应或参与，即使玩家将它选为纯通知，也不要提交收悉回执。此授权不分类其他事件，不接受、批准、拒绝或执行任何待决事项。不要改变时钟约束或凭空补充未收到的内容。',
        },
      } : {}),
      PLAYER_ACTION: input.userInput,
      OPENING_TIME: opening,
      TURN_TIME_POLICY: turnTimePolicy,
      TIME_PREFLIGHT: preflight ? {
        ...preflight,
        candidates: preflight.candidates.map((candidate) => ({ ...candidate, weekday: worldWeekday(candidate.at, state.timeZone) })),
        calendar: { fromWeekday: worldWeekday(state.worldClock, state.timeZone),
          targetWeekday: preflight.targetAt ? worldWeekday(preflight.targetAt, state.timeZone) : undefined,
          earliestWeekday: preflight.endWindow ? worldWeekday(preflight.endWindow.from, state.timeZone) : undefined,
          latestWeekday: preflight.endWindow ? worldWeekday(preflight.endWindow.to, state.timeZone) : undefined },
        basis: { saveId: state.saveId, revision: state.revision, turnId: draft?.turnId,
          draftRevision: draft?.draftRevision, storyRevision: draft?.storyRevision,
          worldClock: state.worldClock, locationId: state.protagonist.locationId },
      } : undefined,
    };
  }
  if (stage === 'variables' || stage === 'entities') {
    const entities = stage === 'variables' && draft?.entities
      ? withVariableContext(stage, 'context.entities', () => projectStoredEntities(state, draft)) : state;
    return {
      ...cityContext(entities, stage === 'entities' ? 'formal' : 'structural'),
      ...(stage === 'variables' && hasSystemCapability(state.system?.templateId, 'adultWomenOnlyTasks') && !historicalPerspective(state, draft!)
        && systemFlags(state.system, original.worldClock).canIssue ? {
        SYSTEM_TASK_TARGET_IDS: Object.values(entities.npc).filter(isAdultWoman).map(npc => npc.id),
      } : {}),
      ...(stage === 'variables' ? cityPlan('structural') : {}),
      ...(adventure && stage === 'entities' && input.mode === 'regular' ? {
        CITY_TIME_BASIS: { from:state.worldClock, requested:timePreflight(state,draft!.userInput).targetAt,
          policy:'结合已选正文的实际停止点做条件规划。申请时间只是意向，最终窗口由现场候选确定。' },
      } : {}),
      TURN_CONTEXT: {
        turnId: draft!.turnId,
        turnKind: draft!.turnKind,
        baseSaveRevision: draft!.baseSaveRevision,
        storyRevision: draft!.storyRevision,
        executionRevision: draft!.executionRevision,
        requestRevision: draft!.stageRequestRevisions[stage],
      },
      OPENING_TIME: opening,
      TURN_TIME_POLICY: turnTimePolicy,
      HISTORICAL_PERSPECTIVE: historicalPerspective(state, draft!),
      PLAYER_ACTION: draft!.userInput,
      ...frozenChatContext(state,draft,stage),
      ...playerMoments,
      ...(stage === 'entities' ? phoneContext(state, 'entities', draft!.userInput + '\n' + draft!.story!.narrative,frozenChat) : {}),
      SELECTED_VARIABLE_DOMAINS: input.domains ?? [],
      ...withVariableContext(stage, 'context.shared', () => sharedContext(selected ? { ...entities, worldClock: selected.endAt } : entities,
        settings.memory.immediateWindowSize, draft!.userInput, input.mode === 'regular', {
          stage, worldEnabled, playerInput: draft!.userInput, storyText: draft!.story!.narrative, variableGuide: draft!.story!.variableGuide,
        })),
      STORY_RESULT: story,
      ...(variableGuideRaw !== undefined ? { VARIABLE_GUIDE_NOTES: variableGuideRaw,
        ...(variableGuideRawTruncated ? { VARIABLE_GUIDE_NOTES_TRUNCATED: true } : {}) } : {}),
      VARIABLE_GUIDE: draft!.story!.variableGuide,
      ...(variableGuideReferences ? { VARIABLE_GUIDE_REFERENCES: variableGuideReferences } : {}),
      TEXT_COMMAND_CATALOG: stage === 'entities' ? textVariableCatalog(input.mode, 'entities', original.relationshipMode)
        : sceneTextCatalog(input.mode, original.relationshipMode),
      ...(stage === 'variables' && draft!.entities ? { ENTITY_CANDIDATE: visibleEntities(draft!.entities.result.commands) } : {}),
      NPC_IMPORTANCE: Object.values(state.npc).map(npc=>({npcId:npc.id,identityKey:npc.identityKey,kind:npc.kind,playerPreference:npc.importancePreference??'automatic',profilePending:npc.kind==='special'&&Boolean(npc.profilePending),canRestoreProfile:Boolean(state.dormantNpcProfiles?.[npc.id])})),
    };
  }
  if (stage === 'world') {
    if (original.openingTimePending && !selected)
      throw new AiError('time_data', undefined, { storyRule: 'opening_missing', fieldPath: 'worldClock' });
    const variablePending = Boolean(draft?.useVariableStage && draft.variables?.validation !== 'validated');
    const scene = variablePending ? undefined : draft!.variables;
    // World reads the projected world effects (money, items, etc.) but not the protagonist's private system commands.
    const report = scene?.result.settlement;
    const worldVariables = scene && (state.system || report?.skipped.some(update => update.detail)) ? {
      ...scene, result: { ...scene.result,
        ...(state.system ? { commands: scene.result.commands.filter(c => !isSystemCommandType(c.type)) } : {}),
        ...(report ? { settlement: {
          ...report, skipped: report.skipped.map(({ group, groupIndex, commandIndex, category, field, reason }) =>
            ({ group, groupIndex, commandIndex, category, ...(field ? { field } : {}), reason })),
        } } : {}),
      },
    } : scene;
    let projection: ReturnType<typeof projectTurnCandidates> | undefined;
    if (!variablePending || original.openingTimePending) {
      try {
        projection = projectTurnCandidates(original, draft!);
      } catch (error) {
        if (error instanceof EntityDependencyError) throw variableFailure(error, 'simulation');
        throw new AiError('invalid_output');
      }
    }
    const temporary = projection?.state ?? state;
    const entityCommands = projection?.entities?.commands;
    const worldEntityCommands = hasSystemCapability(temporary.system?.templateId, 'privateCompanion') && entityCommands
      ? entityCommands.filter(command => !('npcId' in command && isProtagonistOnly(temporary.npc[command.npcId])))
      : entityCommands;
    const historical = historicalPerspective(state, draft!);
    const targets = worldEnabled && !historical ? diaryTargets(temporary, draft!.turnId) : [];
    const scheduleEvents = { ...temporary.events };
    if (variablePending && !projection && !historical && draft!.story) {
      const story = presentPendingDecisions(state, draft!.story);
      for (const receipt of eventInteractionCommands(state, { ...draft!, story }, state.events, true))
        if (receipt.type === 'SaveEvent') scheduleEvents[receipt.event.id] = receipt.event;
    }
    const worldEvents = Object.fromEntries(Object.entries(temporary.events).filter(([id]) => !waitingDecision(scheduleEvents[id])));
    const moments = settings.phone?.momentsEnabled !== false && !historical;
    const shared = sharedContext({ ...temporary, events: worldEvents, revision: original.revision }, settings.memory.immediateWindowSize, draft!.userInput, input.mode === 'regular', {
      stage: 'world', worldEnabled, playerInput: draft!.userInput, storyText: draft!.story!.narrative, variableGuide: storyForSubsequentStages(draft!.story!).variableGuide,
      validatedVariables: worldVariables?.result, from: state.worldClock,
    });
    return {
      ...cityContext(temporary, variablePending ? 'preview' : 'effective'),
      ...cityPlan(variablePending ? 'preview' : 'effective'),
      TURN_CONTEXT: {
        turnId: draft!.turnId,
        turnKind: draft!.turnKind,
        baseSaveRevision: state.revision,
        storyRevision: draft!.storyRevision,
        executionRevision: draft!.executionRevision,
        requestRevision: draft!.stageRequestRevisions.world,
        basedOnVariableRevision: draft!.variables?.candidateRevision,
      },
      OPENING_TIME: opening,
      TURN_TIME_POLICY: turnTimePolicy,
      HISTORICAL_PERSPECTIVE: historicalPerspective(state, draft!),
      ...(draft!.turnKind === 'regular' && !historicalPerspective(state,draft!) ? {
        ...phoneContext(temporary, 'world', draft!.story!.narrative), ...frozenChatContext(temporary,draft,'world'),
      } : {}),
      BASE_SAVE_REVISION: state.revision,
      worldClock: temporary.worldClock,
      TIME_WINDOW: { from: state.worldClock, to: temporary.worldClock },
      EVENT_SCHEDULE: historicalPerspective(state,draft!) ? {readOnly:true,policy:'纯过去视角只读，不处理当前世界到期事件；原排程保留到正常世界回合。'} : { ...worldEventSchedule(state, { ...temporary, events: scheduleEvents }), nearby: nearbySchedule(temporary) },
      variablePending,
      PLAYER_ACTION: draft!.userInput,
      STORY_RESULT: { ...storyForSubsequentStages(draft!.story!), eventInteractions: draft!.story!.variableGuide.filter(guide=>guide.eventInteraction), eventNarrations: draft!.story!.variableGuide.filter(guide=>guide.eventNarration) },
      ENTITY_CANDIDATE: draft!.entities && worldEntityCommands && visibleEntities(worldEntityCommands),
      VARIABLE_RESULT: worldVariables,
      // 投影提供候选内容，不产生新的正式版本；模型的expectedRevision仍须使用正式基线。
      ...shared,
      ...(targets.length ? { DIARY_TARGETS: targets } : {}),
      PROTAGONIST_PROFILE: shared.SAVE_STATE.protagonist,
      PROTECTED_SCENE: {
        protagonistId: state.protagonist.id,
        initialCompanionId: state.initialCompanionId,
        ...(!state.initialCompanionId && state.initialCompanionProfiles ? { initialCompanionIds: initialCompanionIds(state) } : {}),
        sceneNpcIds: [
          ...new Set([
            ...(draft!.entities?.contactedNpcIds ?? []).filter(id => !projection?.entities?.removedIds.has(id)),
            ...Object.values(temporary.npc)
              .filter((npc) => !worldNpcAllowed(temporary, draft!, npc.id, original))
              .map((npc) => npc.id),
          ]),
        ],
      },
      NPC_LIFECYCLE: { contactNpcIds: temporary.contactNpcIds, initialCompanionId: temporary.initialCompanionId,
        ...(!temporary.initialCompanionId && temporary.initialCompanionProfiles ? { initialCompanionIds: initialCompanionIds(temporary) } : {}),
        policy: '所有已正式建档的NPC永久保留完整人物、记忆和关系，离场、死亡或失联不是删除。phoneContact是联系人状态，contactNpcIds是登记索引。' },
      EVENT_STAGE_RESULTS:Object.fromEntries([...Object.values(temporary.events),...Object.values(temporary.retiredEvents)]
        .filter(e=>e.eventKind==='main').map(e=>[e.id,stageResults(temporary,e.id)])),
      OFFSCREEN_STATE: {
        npcIds: Object.values(temporary.npc).filter(
          (npc) => worldNpcAllowed(temporary, draft!, npc.id, original),
        ).map(npc=>npc.id),
        taskNpcIds: Object.values(temporary.npc).filter(npc => worldTaskNpcAllowed(temporary, draft!, npc.id)).map(npc => npc.id),
        ...(adventure ? {
          source: 'SAVE_STATE 的对应表提供可用详情；此处只列出场外可处理对象。',
          organizationIds: Object.keys(temporary.organizations),
          taskIds: Object.values(temporary.tasks).filter(task => task.actorRef?.kind === 'organization' ||
            (task.actorRef?.kind === 'npc' && worldTaskNpcAllowed(temporary,draft!,task.actorRef.id))).map(task => task.id),
        } : {
        organizations: temporary.organizations,
        tasks: Object.values(temporary.tasks).filter(
          (task) =>
            (task.actorRef?.kind === 'organization' ||
            (task.actorRef?.kind === 'npc' &&
              worldTaskNpcAllowed(temporary, draft!, task.actorRef.id))),
        ),
        events: worldEvents,
        history: temporary.timeline,
        retiredEvents: Object.fromEntries(Object.entries(temporary.retiredEvents).filter(([,record])=>record.detail)),
        locations: temporary.locations,
        }),
      },
      ...playerMoments,
      ...(moments ? {
        PHONE_MOMENTS: {
          publishers: Object.values(temporary.npc).filter(npc => !isProtagonistOnly(npc) && npc.phoneContact?.status === 'known').map(npc => npc.id),
          recent: [...(temporary.phone.moments ?? [])].reverse().sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
            .slice(0, 12).map(({ npcComments, ...post }) => ({ ...post, npcComments: npcComments.slice(-3) })),
        },
      } : {}),
      COMMAND_CATALOG: commandCatalog('world', Boolean(historyCatalogReason(state, draft!)), draft!.turnKind === 'regular' && !historical, moments, allowHarem),
    };
  }
  if (input.memoryTask === 'memory.npc_summarize') {
    const npc = input.npcId ? state.npc[input.npcId] : undefined;
    if (!npc || input.npcSummaryThreshold !== settings.memory.summaries.npc.threshold)
      throw new AiError('placeholder');
    const batch = planNpcSummary(state, npc.id, { config: settings.memory.summaries.npc });
    return { MEMORY_TASK: batch ? npcSummaryInput(batch) : { task: 'memory.npc_summarize', npcId: npc.id, groups: [] } };
  }
  return {
    MEMORY_CONTEXT: state.memories,
    journal: state.journal.map((entry) => ({
      turnId: entry.turnId,
      narrative: entry.story.narrative,
    })),
  };
}
export { contextMessage } from './contextMessage';
