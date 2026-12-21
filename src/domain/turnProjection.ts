import { assertRelationshipCommands } from './pureLove/validation';
import { effectiveDollDraft } from './systemFlow/dollCommands';
import { settleSystemSources } from './systemFlow/autonomous';
import { applyMomentActions } from './momentActions';
import { chatBase } from './phone';
import { assertWorldEntityDependencies, effectiveEntityCandidate, markStoryPeople, sceneAndEntityCommands } from './entityCandidate';
import { storySceneAuthority, validateNarrationClock } from './events/narration';
import { effectiveTurnClock, historicalPerspective, validateTimeCommands } from './timePreflight';
import { eventInteractionCommands, presentPendingDecisions } from './events/interactions';
import { openingTimeBase, openingTimeSelection, variablesChooseOpening } from './openingTime';
import { applySystemDelivery, commitCommands } from './commands';
import { settleSystemTasks } from './systemFlow/rules';
import { systemTaskVisits } from './systemFlow/visits';
import { effectiveSystemSceneDraft } from './systemFlow/sceneCandidate';
import type { DomainCommand } from './commands';
import type { TurnDraft } from './drafts';
import type { GameState } from './state';
import { requireData } from './common';
import { confirmedClock } from './travelTime';
import { playerFactionCommands } from './playerFaction';

// 新正文沿用 Variables 命令；旧草稿及纯小说开局从已验证的结构化时间生成兼容命令。
// 旧草稿的等值SetWorldClock兼容为同一程序命令；不同值是数据冲突，不能静默丢弃。
export function variableCommandsForTurn(state: GameState, draft: TurnDraft, commands: readonly DomainCommand[]): DomainCommand[] {
  requireData(draft.turnKind !== 'opening' || !commands.some(c => c.type === 'SetWorldClock' && c.arrival),
    'TRAVEL_LOCATION', '开局时间依据开局城市确认，不接受普通回合的抵达命令。');
  if (variablesChooseOpening(draft)) return [...commands];
  const selected = openingTimeSelection(state, draft);
  if (!selected) return [...commands];
  requireData(commands.filter((c) => c.type === 'SetWorldClock').every((c) => Date.parse(c.worldClock) === Date.parse(selected.endAt)),
    'OPENING_TIME', '变量时钟与Story开局候选冲突');
  const command: DomainCommand = { type: 'SetWorldClock', commandId: `opening-clock:${draft.storyRevision}`,
    worldClock: selected.endAt, evidence: 'Story结构化开局时间' };
  return [command, ...commands.filter((c) => c.type !== 'SetWorldClock')];
}
// Compose before simulation: a scene transition and its Story receipt are one SaveEvent,
// so no terminal/pending intermediate state is ever executed. Model candidates remain unchanged.
export function prepareVariableProjection(state: GameState, draft: TurnDraft, commands: readonly DomainCommand[]) {
  requireData(draft.turnKind === 'opening' || commands.every(c => c.type !== 'InitializeOpeningState'),
    'OPENING_INITIALIZATION', '普通回合不能初始化原有生活状态');
  requireData(!commands.some(c => c.type === 'ApplyPureLoveChanges' || c.type === 'ApplyPureLoveBackground'), 'STAGE_PERMISSION', '现场阶段不能写入纯爱档案');
  const clock = effectiveTurnClock(state, draft, commands);
  const entities = effectiveEntityCandidate(state, draft, commands, clock.endAt);
  commands = sceneAndEntityCommands(draft, commands, entities);
  validateTimeCommands(state,draft,commands);
  let variables = variableCommandsForTurn(state, draft, commands);
  // A confirmed arrival already carries the required pause instant (checked above).
  // Replacing it with a bare clock would discard its place and offset.
  if (clock.pause && !variables.some(c => c.type === 'SetWorldClock' && c.arrival)) {
    for (const command of variables)
      if (command.type === 'SetWorldClock') confirmedClock(state, command.worldClock);
    variables=[{type:'SetWorldClock',commandId:`story-pause-clock:${draft.storyRevision}`,worldClock:clock.endAt,evidence:'所选Story结构化实际停止时间'},
      ...variables.filter(c=>c.type!=='SetWorldClock')];
  }
  const events = { ...state.events };
  const lastWrite = new Map<string, number>();
  variables.forEach((command,index)=>{
    if(command.type==='SaveEvent') { events[command.event.id]=command.event; lastWrite.set(command.event.id,index); }
  });
  const receipts=eventInteractionCommands(state,draft,events);
  const receiptEvents=new Map(receipts.flatMap(command=>command.type==='SaveEvent'?[[command.event.id,command.event] as const]:[]));
  const acknowledged = new Set([...receiptEvents.values()].filter(event => event.protagonistEntry?.status === 'acknowledged'));
  const merged=variables.map((command,index)=>{
    if(command.type!=='SaveEvent' || lastWrite.get(command.event.id)!==index)return command;
    const event=receiptEvents.get(command.event.id);
    return event ? {...command,event} : command;
  });
  const prepared = [...merged,
    ...receipts.filter(command=>command.type==='SaveEvent' && !lastWrite.has(command.event.id))];
  // Only commands derived by eventInteractionCommands from the selected Story receive this
  // in-memory permission. Candidate JSON cannot create it, and it is never persisted.
  return { entities, commands: prepared,
    completeScene: (effective: Readonly<GameState>) => playerFactionCommands(effective, state, draft, prepared),
    acknowledgedReceipts: new Set(prepared.flatMap(command =>
    command.type === 'SaveEvent' && acknowledged.has(command.event) ? [command.commandId] : [])) };
}
export function preparedVariableCommands(state: GameState, draft: TurnDraft, commands: readonly DomainCommand[]) {
  return prepareVariableProjection(state, draft, commands).commands;
}
// 每份内存投影都从同一正式基线开始。不能把模拟产生的 revision 当作新正式版本。
export function projectTurn(state: GameState, draft: TurnDraft, worldCommands: readonly DomainCommand[] = []) {
  return projectTurnCandidates(state, draft, worldCommands).state;
}

export function projectTurnCandidates(state: GameState, draft: TurnDraft, worldCommands: readonly DomainCommand[] = []) {
  // Older selected drafts may predate forced presentation. The same selected
  // Story is used by the formal commit, which also records the displayed cue.
  const historical = historicalPerspective(state, draft);
  if (draft.story && !historical) {
    const story = presentPendingDecisions(state, draft.story);
    if (story !== draft.story) draft = { ...draft, story };
  }
  assertRelationshipCommands(state, draft);
  requireData(!worldCommands.some(c => c.type === 'ApplyPureLoveBackground') || draft.useWorldStage && !historical,
    'STAGE_PERMISSION', '伴侣动态只能由启用的当前场外阶段更新');
  draft = effectiveSystemSceneDraft(state, effectiveDollDraft(state, draft));
  const validated = draft.variables?.validation === 'validated';
  const variables = draft.variables?.validation === 'validated' ? draft.variables.result.commands : [];
  const prepared = validated || draft.entities ? prepareVariableProjection(state,draft,variables)
    : { commands:[...variableCommandsForTurn(state,draft,variables), ...eventInteractionCommands(state,draft,state.events,true)], acknowledgedReceipts:undefined, entities:undefined,
      completeScene: (effective: Readonly<GameState>) => playerFactionCommands(effective, state, draft, variables) };
  if (prepared.entities) assertWorldEntityDependencies(prepared.entities, worldCommands, state.tasks);
  const chat = chatBase(openingTimeBase(state, draft), draft.phoneFreeze ? draft.phonePending ?? [] : [], draft.turnId);
  const baseline = draft.momentPending?.length && draft.userInput && !historical
    ? applyMomentActions(chat, draft.momentPending) : chat;
  let systemTaskIssues: ReturnType<typeof settleSystemTasks> = [];
  const settleAfterScene = baseline.system && !historical ? (scene: GameState) => {
    settleSystemSources(scene, baseline, draft.turnId, prepared.commands);
    if (scene.system?.tasks.some(task => task.status === 'active')) {
      const visits = systemTaskVisits(baseline, scene, prepared.commands);
      systemTaskIssues = settleSystemTasks(scene, draft.turnId, applySystemDelivery, visits);
    }
  } : undefined;
  const projected = commitCommands(baseline, draft.turnId, state.revision,
    prepared.commands, state.updatedAt, validated ? storySceneAuthority(state,draft,variables) : undefined,
    prepared.acknowledgedReceipts, worldCommands, { entityCommands: prepared.entities?.commands, complete: prepared.completeScene, after: settleAfterScene });
  if (draft.entities && prepared.entities && !historical) markStoryPeople(projected, draft.entities.contactedNpcIds.filter(id => !prepared.entities?.removedIds.has(id)), prepared.entities.commands);
  if(validated) validateNarrationClock(state,draft,projected.worldClock);
  return { state:projected, entities:prepared.entities, systemTaskIssues };
}
