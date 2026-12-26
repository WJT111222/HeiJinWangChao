import { GameTimeSchema } from '../../domain/common';
import type { TurnDraft } from '../../domain/drafts';
import { OpeningClockError, openingTimeFailureReasons, openingTimeZone, storyOpeningWindow, variablesChooseOpening } from '../../domain/openingTime';
import { openingOffsetIssue, type OpeningTimeIssue } from '../../domain/openingTimeDiagnostic';
import type { GameState } from '../../domain/state';
import { StoryValidationError } from '../../domain/storyDiagnostics';
import { discardedOpeningTimeReason, parseStoryGuide } from './storyGuide';
import { AiError } from '../ai/errors';
import { attachFailureDiagnostic, openingTimeDiagnosticSchema, type FailureDiagnostic } from '../ai/failureDiagnostic';

type ClockEvidence = { count?: number; source?: OpeningDiagnostic['clockSource']; first?: unknown; failedAt?: unknown };
type OpeningDiagnostic = NonNullable<FailureDiagnostic['openingTime']>;

function clockIssue(error: AiError, state: GameState, clocks: ClockEvidence): OpeningTimeIssue | undefined {
  const { domainRule, commandType, timeIssue } = error.details ?? {};
  if (timeIssue) return timeIssue;
  if (domainRule === 'opening_clock_conflict') return { timeRule: 'opening_clock_conflict' };
  if (domainRule === 'opening_time_unavailable') return { timeRule: 'opening_unknown' };
  if (commandType !== 'SetWorldClock') return;
  if (domainRule === 'clock_reversed') {
    const beforeStart = !state.openingTimePending && typeof clocks.first === 'string'
      && Date.parse(clocks.first) < Date.parse(state.worldClock);
    return { timeRule: beforeStart ? 'opening_start_conflict' : 'opening_reversed' };
  }
  if (domainRule === 'clock_time_zone') return { timeRule: 'opening_zone_unsupported' };
  if (domainRule === 'clock_offset') {
    if (!state.timeZone) return { timeRule: 'opening_legacy' };
    const at = GameTimeSchema.safeParse(clocks.failedAt);
    return at.success ? openingOffsetIssue(at.data, state.timeZone) : { timeRule: 'opening_offset' };
  }
}

// Only project verified metadata, never the clock text, supplied geography or rejected command.
export function openingDiagnostic(state: GameState, draft: TurnDraft, issue: OpeningTimeIssue,
  count: number | undefined, source?: OpeningDiagnostic['clockSource']): OpeningDiagnostic {
  let storyTimeAvailable: boolean | undefined;
  let zone: string | undefined;
  let zoneResolved = false;
  try {
    zone = openingTimeZone(state);
    zoneResolved = true;
  } catch (failure) {
    if (!(failure instanceof StoryValidationError)) throw failure;
  }
  if (state.openingTimePending && draft.story && zoneResolved) {
    try {
      storyOpeningWindow(draft.story.variableGuide, zone);
      storyTimeAvailable = true;
    } catch (failure) {
      if (!(failure instanceof StoryValidationError)) throw failure;
      storyTimeAvailable = false;
      // Both paths use the same resolved opening zone. Re-read only discarded
      // hints, never a truncated prefix, and never replace a concrete clock error.
      if (issue.timeRule === 'opening_missing' && count === 0 && draft.variables?.validation !== 'validated') {
        const rule = openingTimeFailureReasons.find(reason => reason === failure.diagnostic.storyRule);
        const { variableGuide, variableGuideRaw: raw, variableGuideRawTruncated } = draft.story;
        let reference: OpeningTimeIssue | undefined;
        if (failure instanceof OpeningClockError) reference = failure.issue;
        else if (rule && (rule !== 'opening_missing' || variableGuide.some(entry =>
          entry.group === 'time' && entry.subjectHint === 'time:opening'))) reference = { timeRule: rule };
        else if (!variableGuide.length && raw && !variableGuideRawTruncated) {
          try {
            const parsed = parseStoryGuide(raw, zone);
            const timeRule = discardedOpeningTimeReason(parsed);
            reference = parsed.timeIssue ?? (timeRule && { timeRule });
          } catch { /* Optional diagnostic reconstruction must preserve the original failure. */ }
        }
        if (reference) {
          issue = reference;
          source = 'story';
        }
      }
    }
  }
  const saved = openingTimeDiagnosticSchema.shape.savedTimeZone.safeParse(state.timeZone ?? zone);
  const { timeRule, expectedOffset, receivedOffset } = issue;
  const legacyStory = state.openingTimePending && draft.useVariableStage && !variablesChooseOpening(draft)
    && !storyTimeAvailable && draft.story && timeRule !== 'opening_unrecognized';
  const missingCandidate = variablesChooseOpening(draft) && timeRule === 'opening_missing'
    && (count || storyTimeAvailable || draft.variables?.validation === 'validated');
  return {
    pending: Boolean(state.openingTimePending), useVariableStage: draft.useVariableStage, useWorldStage: draft.useWorldStage,
    clockSource: source ?? (legacyStory ? 'story' : count ? 'variables' : storyTimeAvailable ? 'story' : 'none'),
    ...(count !== undefined && { clockCount: count }), reason: missingCandidate ? 'opening_candidate' : timeRule,
    ...(storyTimeAvailable !== undefined && { storyTimeAvailable }),
    ...(saved.data && { savedTimeZone: saved.data }),
    ...(expectedOffset && { expectedOffset }), ...(receivedOffset && { receivedOffset }),
  };
}

export function annotateOpeningFailure(error: unknown, state: GameState, draft: TurnDraft,
  clocks: ClockEvidence, issue?: OpeningTimeIssue) {
  if (draft.turnKind !== 'opening' || !(error instanceof AiError)) return error;
  const source = clocks.source ?? (issue ? 'variables' : undefined);
  issue ??= clockIssue(error, state, clocks);
  if (issue) attachFailureDiagnostic(error, { openingTime: openingDiagnostic(state, draft, issue, clocks.count, source) });
  return error;
}
