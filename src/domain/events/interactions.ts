import { storyEventNarrations } from './narration';
import { requireStoryData } from '../storyDiagnostics';
import { fingerprint } from '../commands';
import { requireData } from '../common';
import { decisionPresentationEvidence, waitingDecision, withoutCurrentDecisionGuides } from './decisionEntries';
import { historicalPerspective, isHistoricalPerspectiveGuide } from '../timePreflight';
import { terminalEvent } from './lifecycle';
import { existingLegacyRecovery, legacyPresentedEntry } from './legacyNotification';
import type { LegacyNotificationRecovery } from './legacyNotification';
import type { GameState } from '../state';
import type { TurnDraft } from '../drafts';
import type { DomainCommand } from '../commands';
type Story = NonNullable<TurnDraft['story']>;

/** Minimal external encounter data only. Pending is not protagonist knowledge. */
export function pendingEventEntries(state: GameState) {
  return Object.values(state.events).flatMap(event => {
    const entry = event.protagonistEntry;
    return entry?.status === 'pending' ? [{eventId:event.id,entryId:entry.id,queuedAt:entry.queuedAt,
      channel:entry.channel,cue:entry.cue,...(event.entryIntent ? {entryIntent:event.entryIntent} : {}),...(entry.locationId ? {locationId:entry.locationId} : {})}] : [];
  }).sort((a,b)=>Date.parse(a.queuedAt)-Date.parse(b.queuedAt)||a.eventId.localeCompare(b.eventId));
}
export function validateStoryEventInteractions(state: GameState, story: Story, recovery?: LegacyNotificationRecovery) {
  storyEventNarrations(state,story);
  const pastOnly = story.variableGuide.some(isHistoricalPerspectiveGuide);
  const selected = pastOnly ? withoutCurrentDecisionGuides(state, story) : story;
  const interactions = selected.variableGuide.filter(guide=>guide.eventInteraction !== undefined);
  const seen = new Set<string>();
  for(const guide of interactions) {
    const guideIndex = story.variableGuide.indexOf(guide);
    const fieldPath = `variableGuide.${guideIndex}.eventInteraction`;
    const receipt=guide.eventInteraction!,event=state.events[receipt.eventId],entry=event?.protagonistEntry;
    requireStoryData(guide.group==='event' && !seen.has(receipt.eventId) && entry && entry.id===receipt.entryId,
      'EVENT_ENTRY','事件承接回执不存在、重复或已过期', {
        storyRule: guide.group !== 'event' ? 'receipt_group' : seen.has(receipt.eventId) ? 'receipt_duplicate' : 'receipt_reference', guideIndex, fieldPath });
    requireStoryData(!terminalEvent(event) && (entry.status==='pending' || entry.status==='presented'),'EVENT_ENTRY','已关闭的入场不能再次处理', { storyRule: 'receipt_closed', guideIndex, fieldPath });
    requireStoryData(!(entry.status==='presented' && receipt.action==='presented'),'EVENT_ENTRY','已呈现入场不能重播', { storyRule: 'receipt_repeated', guideIndex, fieldPath });
    if (receipt.action === 'acknowledged') {
      const selectedLegacy = recovery && recovery.saveId === state.saveId && recovery.baseSaveRevision === state.revision
        && recovery.eventId === receipt.eventId && recovery.entryId === receipt.entryId && legacyPresentedEntry(state,recovery);
      requireStoryData((event.entryIntent === 'notification' || selectedLegacy) && !pastOnly, 'EVENT_ENTRY', '只能收悉本幕的纯通知',
        { storyRule: 'receipt_notification', guideIndex, fieldPath: `${fieldPath}.action` });
    }
    requireStoryData(guide.textEvidence?.trim(),'EVENT_ENTRY','承接回执说明不能为空', { storyRule: 'receipt_evidence_empty', guideIndex, fieldPath: `variableGuide.${guideIndex}.textEvidence` });
    seen.add(receipt.eventId);
  }
  return interactions;
}
// Literature and native Story share the same fallback. Only the original public cue is shown.
export function presentPendingDecisions(state: GameState, story: Story): Story {
  const missing = pendingEventEntries(state).flatMap(entry => {
    if (entry.entryIntent !== 'decision') return [];
    const existing = story.variableGuide.find(guide => guide.eventInteraction?.eventId === entry.eventId);
    if (existing?.eventInteraction?.action === 'presented') return [];
    const notice = `【抉择 · ${entry.channel}】${entry.cue}`;
    return [{ group: 'event' as const, subjectHint: `event:${entry.eventId}`, observedFact: notice, textEvidence: notice,
      eventInteraction: { eventId: entry.eventId, entryId: entry.entryId, action: 'presented' as const } }];
  });
  if (!missing.length) return story;
  const replaced = new Set(missing.map(guide => guide.eventInteraction.eventId));
  return { ...story, narrative: [...missing.map(guide => guide.observedFact), story.narrative].join('\n\n'),
    variableGuide: [...story.variableGuide.filter(guide => !guide.eventInteraction || !replaced.has(guide.eventInteraction.eventId)), ...missing] };
}

/** Computed from the formal baseline and selected Story, never writes storage. */
export function eventInteractionCommands(state: GameState, draft: TurnDraft, events: Readonly<GameState['events']>, decisionOnly = false): DomainCommand[] {
  if (!draft.story || (decisionOnly && !Object.values(state.events).some(event => event.entryIntent === 'decision'))) return [];
  const recovery = existingLegacyRecovery(state,draft);
  const selected = historicalPerspective(state, draft) ? withoutCurrentDecisionGuides(state, draft.story) : draft.story;
  const guides = [...validateStoryEventInteractions(state,selected,recovery)];
  for (const guide of selected.variableGuide) {
    const narration = guide.eventNarration;
    const entry = narration?.mode === 'enter' && waitingDecision(state.events[narration.eventId]);
    if (entry && narration && !guides.some(other => other.eventInteraction?.eventId === narration.eventId)) {
      guides.push({ ...guide, textEvidence: `主角已进入互动。${guide.textEvidence ?? ''}`.slice(0,8000),
        eventInteraction: { eventId: narration.eventId, entryId: entry.id, action: 'invalidated' } });
    }
  }
  return guides.flatMap((guide,index)=>{
    const receipt=guide.eventInteraction!,event=events[receipt.eventId],original=state.events[receipt.eventId];
    if (decisionOnly && original.entryIntent !== 'decision') return [];
    requireData(event?.protagonistEntry?.id===receipt.entryId,'EVENT_ENTRY','候选不能删除或替换待处理入场');
    requireData(fingerprint(event.protagonistEntry)===fingerprint(original.protagonistEntry)
      && fingerprint(event.protagonistKnowledge)===fingerprint(original.protagonistKnowledge),
      'SCENE_PERMISSION','模型不能改写程序维护的入场或知情快照');
    const evidence = guide.textEvidence!;
    const decisionEvidence = receipt.action === 'presented' ? decisionPresentationEvidence(evidence)
      : receipt.action === 'invalidated' ? `本幕回执：${evidence}`.slice(0,8000) : evidence;
    return [{type:'SaveEvent',commandId:`story-entry:${draft.storyRevision}:${index}`,evidence:'所选正文的事件处理回执',
      event:{...event,sourceTurnIds:[...new Set([...event.sourceTurnIds,draft.turnId])],
        protagonistKnowledge:{worldUpdateTurnId:draft.turnId,title:guide.textEvidence!,notice:guide.textEvidence,knowledgeKind:'reported'},
        protagonistEntry:{...event.protagonistEntry,status:receipt.action,handledTurnId:draft.turnId,textEvidence:event.entryIntent === 'decision' ? decisionEvidence : evidence,
          ...(receipt.action === 'acknowledged' && receipt.eventId === recovery?.eventId
            ? {recoverySource:'player-confirmed-legacy-notification' as const} : {})}}}];
  });
}
