import { terminalEvent } from './lifecycle';
import type { WorldEvent } from './schema';
import type { GameState } from '../state';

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
  return { presentedTurnId, waitedTurns: index < 0 ? 0 : state.journal.length - index };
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

/** Only called when writing the next formal turn. Drafts and retries never count as waits. */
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
