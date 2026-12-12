import { terminalEvent } from './lifecycle';
import { isHistoricalPerspectiveGuide } from '../timePreflight';
import type { WorldEvent } from './schema';
import type { GameState } from '../state';
import type { TurnDraft } from '../drafts';

type Story = NonNullable<TurnDraft['story']>;

export function withoutCurrentDecisionGuides(state: GameState, story: Story): Story {
  const variableGuide = story.variableGuide.filter(guide => {
    const ids = [guide.eventInteraction?.eventId, guide.eventNarration?.eventId];
    return !ids.some(id => id && state.events[id]?.entryIntent === 'decision');
  });
  return variableGuide.length === story.variableGuide.length ? story : { ...story, variableGuide };
}

export const decisionEntryWaitTurns = 3;
const waitingPrefix = '等待主角回应\n';
const unansweredPrefix = '主角未回应，等待回合已用尽。\n呈现回合：';

export function waitingDecision(event: WorldEvent | undefined) {
  return event?.entryIntent === 'decision' && !terminalEvent(event)
    && event.protagonistEntry?.status === 'presented' ? event.protagonistEntry : undefined;
}

export function decisionPresentationEvidence(evidence: string) {
  return (waitingPrefix + evidence).slice(0, 8000);
}

export function unansweredDecision(event: WorldEvent | undefined) {
  const entry = event?.protagonistEntry;
  return event?.entryIntent === 'decision' && entry?.status === 'invalidated'
    && entry.textEvidence?.startsWith(unansweredPrefix)
    ? entry.textEvidence.slice(unansweredPrefix.length) : undefined;
}

export function pendingDecisionConsequence(event: WorldEvent | undefined) {
  const entry = event?.protagonistEntry;
  return entry && event?.sourceTurnIds.at(-1) === entry.handledTurnId ? unansweredDecision(event) : undefined;
}

function decisionWait(state: GameState, event: WorldEvent) {
  const entry = waitingDecision(event);
  if (!entry) return;
  const presentedTurnId = entry.textEvidence?.startsWith(waitingPrefix) ? entry.handledTurnId : undefined;
  const index = presentedTurnId ? state.journal.findIndex(turn => turn.turnId === presentedTurnId) : -1;
  // Journal stories already contain the validated retrospective marker. Their original
  // action and NPC profile may no longer be available when counting earlier turns.
  const waitedTurns = index < 0 ? 0 : state.journal.slice(index)
    .filter(turn => !turn.story.variableGuide.some(isHistoricalPerspectiveGuide)).length;
  return { presentedTurnId, waitedTurns };
}

export function decisionEntrySchedule(state: GameState) {
  const waiting = [];
  const unanswered = [];
  for (const event of Object.values(state.events)) {
    const wait = decisionWait(state, event);
    if (wait) waiting.push({ eventId: event.id, ...wait });
    const presentedTurnId = pendingDecisionConsequence(event);
    if (!presentedTurnId || terminalEvent(event)) continue;
    unanswered.push({ eventId: event.id, presentedTurnId, waitedTurns: decisionEntryWaitTurns });
  }
  return { waiting, unanswered };
}

/** Only called when committing a turn that advances the current story, including zero elapsed time. */
export function settleDecisionEntries(state: GameState, turnId: string) {
  for (const event of Object.values(state.events)) {
    const entry = waitingDecision(event);
    if (!entry) continue;
    const wait = decisionWait(state, event)!;
    const presentedTurnId = wait.presentedTurnId ?? turnId;
    if (wait.waitedTurns + 1 >= decisionEntryWaitTurns) {
      event.protagonistEntry = { ...entry, status: 'invalidated', handledTurnId: turnId,
        textEvidence: unansweredPrefix + presentedTurnId };
    } else if (!wait.presentedTurnId) {
      // A presented entry from an older save gets a fresh window on its first settled turn.
      event.protagonistEntry = { ...entry, handledTurnId: turnId,
        textEvidence: decisionPresentationEvidence(entry.textEvidence ?? entry.cue) };
    } else continue;
    event.sourceTurnIds = [...event.sourceTurnIds.filter(id => id !== turnId), turnId];
  }
}
