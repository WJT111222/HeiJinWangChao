import type { DomainCommand } from '../commands';
import type { GameState } from '../state';

export const pureLoveDependentIsolationReason = '伴侣关系未确立，依赖操作已隔离';

// Only remove the relationship field paired with a rejected transition.
// Keep required creation data. Affinity updates still require a description,
// so retain the last valid one for this specific person.
export function withoutRelationshipWrites(state: GameState, commands: DomainCommand[], links: ReadonlyMap<string, string>,
  rejected: { reason: string; reference?: string }[]) {
  if (!links.size) return commands;
  const descriptions = new Map<string, string>();
  const retained: DomainCommand[] = [];
  for (const command of commands) {
    if (command.type === 'CreateNpc') descriptions.set(command.npc.id, command.npc.relationshipText);
    if (command.type === 'UpdateNpc' && command.changes.relationshipText !== undefined) {
      const { npcId } = command;
      if (links.get(command.commandId) === npcId) {
        rejected.push({ reason: pureLoveDependentIsolationReason, reference: npcId });
        const fields = { ...command.changes };
        delete fields.relationshipText;
        if (command.affinityChange) fields.relationshipText = descriptions.get(npcId) ?? state.npc[npcId]?.relationshipText;
        if (Object.keys(fields).length || command.activeGoals !== undefined) retained.push({ ...command, changes: fields });
        continue;
      }
      descriptions.set(npcId, command.changes.relationshipText);
    }
    retained.push(command);
  }
  return retained;
}
