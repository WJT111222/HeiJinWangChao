import { isInternationalCityId, TimeZoneIdSchema } from './cities/international';
import { requireData } from './common';
import { startStageAttempt, TurnDraftSchema, type TurnDraft } from './drafts';
import { isSupportedTimeZone } from './localTime';
import { pendingOpeningClock } from './openingTime';
import type { GameState } from './state';
import { sameTimeZone } from './timeZoneLinks';

export function canEditOpeningTimeZone(state: GameState, draft?: TurnDraft) {
  const profile = state.openingCityProfile;
  // Older pending openings need not have the separate one-time asset grant. Never recreate it.
  return state.openingTimePending === true && state.worldClock === pendingOpeningClock
    && state.turnNumber === 0 && state.revision === 0 && !state.journal.length && !state.appliedCommands.length
    && !!profile && 'geography' in profile && !!state.openingCityId
    && isInternationalCityId(state.openingCityId, profile.geography.source)
    && (!draft || (draft.turnKind === 'opening' && draft.saveId === state.saveId && draft.baseSaveRevision === state.revision));
}

function openingPlaces(state: GameState) {
  return [state.openingCityId, state.protagonist.locationId].flatMap(id => id && state.locations[id]?.timeZone ? [state.locations[id]] : []);
}

export function openingTimeZoneEditKind(state: GameState, timeZone: string) {
  const profile = state.openingCityProfile;
  if (!profile || !('geography' in profile)) return 'none';
  // The legacy snapshot alone is authoritative. Present fields must still agree literally
  // for openingTimeZone and GameStateSchema, even when they identify the same IANA zone.
  const stored = new Set([profile.geography.timeZone, ...openingPlaces(state).map(place => place.timeZone)]);
  if (state.timeZone !== undefined) stored.add(state.timeZone);
  for (const zone of stored) if (!zone || !sameTimeZone(zone, timeZone)) return 'change';
  return stored.size === 1 ? 'none' : 'repair';
}

export function requireOpeningZone(timeZone: string) {
  requireData(TimeZoneIdSchema.safeParse(timeZone).success && isSupportedTimeZone(timeZone),
    'TIME_ZONE', '请选择当前浏览器支持的有效时区。');
}

// Operate on the fresh transaction copy only. No time, currency or opening grant is initialized here.
export function editOpeningTimeZone(state: GameState, draft: TurnDraft | undefined, timeZone: string) {
  const profile = state.openingCityProfile;
  requireData(canEditOpeningTimeZone(state, draft) && profile && 'geography' in profile,
    'OPENING_TIME', '只有尚未确定时间的国际开局可以修改时区。');
  const kind = openingTimeZoneEditKind(state, timeZone);
  if (kind === 'none') return kind;
  const target = kind === 'repair' ? state.timeZone ?? profile.geography.timeZone! : timeZone;
  state.timeZone = profile.geography.timeZone = target;
  for (const place of openingPlaces(state)) place.timeZone = target;
  return kind;
}

export function resetOpeningScene(draft: TurnDraft) {
  // Structural entity candidates are checked against the new scene clock during projection.
  // A disabled Variables cache must not reappear if that stage is later enabled.
  const next = structuredClone(draft);
  if (next.inactiveCandidates) {
    delete next.inactiveCandidates.variables;
    delete next.inactiveCandidates.world;
    if (!next.inactiveCandidates.entities) delete next.inactiveCandidates;
  }
  if (next.story && next.stageStatus.story === 'ready' && (next.useVariableStage || next.useWorldStage))
    return startStageAttempt(next, [next.useVariableStage ? 'variables' : 'world']);
  return TurnDraftSchema.parse({ ...next, draftRevision: next.draftRevision + 1 });
}
