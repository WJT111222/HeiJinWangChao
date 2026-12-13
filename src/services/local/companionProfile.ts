import type { GameState } from '../../domain/state';
import { requireData } from '../../domain/common';
import { CompanionProfileSchema, captureCompanionProfile, isInitialCompanion } from '../../domain/npc/initialCompanions';
import type { CompanionProfile } from '../../domain/npc/initialCompanions';
import { readDocument, writeDocument } from './documents';

export type { CompanionProfile } from '../../domain/npc/initialCompanions';
export const companionProfileKey = (saveId: string) => `heijin.companion-profile.v1:${saveId}`;
export function matchesCompanion(state: GameState, profile: CompanionProfile) {
  return (
    profile.saveId === state.saveId &&
    isInitialCompanion(state, profile.npcId) &&
    state.npc[profile.npcId]?.identityKey === profile.identityKey
  );
}
export function initialCompanionProfile(state: GameState): CompanionProfile | undefined {
  // 仅从尚未发生任何提交的 M2 创角快照回填旧存档，不能从后续内部状态重建。
  const person = state.initialCompanionId ? state.npc[state.initialCompanionId] : undefined;
  if (
    !person ||
    person.kind !== 'special' ||
    person.identityKey !== `${state.saveId}:initial-companion` ||
    state.revision !== 0 ||
    (state.npcManagementRevision ?? 0) !== 0 ||
    state.turnNumber !== 0 ||
    state.journal.length ||
    state.appliedCommands.length
  )
    return undefined;
  return CompanionProfileSchema.parse(captureCompanionProfile(state.saveId, person));
}

export function companionProfiles(state: GameState, legacy?: CompanionProfile): CompanionProfile[] {
  if (state.initialCompanionProfiles) return Object.values(state.initialCompanionProfiles);
  const profile = legacy ?? initialCompanionProfile(state);
  return profile && matchesCompanion(state, profile) ? [profile] : [];
}

export function loadCompanionProfile(
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  state: GameState,
) {
  if (state.initialCompanionProfiles || !state.initialCompanionId) return undefined;
  const key = companionProfileKey(state.saveId);
  const saved = readDocument(storage, key, CompanionProfileSchema);
  if (saved) {
    requireData(matchesCompanion(state, saved), 'COMPANION_PROFILE', '同伴创角档案与存档不匹配');
    return saved;
  }
  const initial = initialCompanionProfile(state);
  if (initial) writeDocument(storage, key, CompanionProfileSchema, initial);
  return initial;
}
