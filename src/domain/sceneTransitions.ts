import { hasSystemCapability } from './systemFlow/capabilities';
import { isProtagonistOnly } from './systemFlow/publicity';
import type { DomainCommand } from './commands';
import type { GameState } from './state';
import { DataError } from './common';

export class SceneLocationError extends DataError {
  constructor(readonly npcId: string) {
    super('SCENE_LOCATION', `在场 NPC（${npcId}）必须有明确地点`);
  }
}

export function followProtagonist(state: GameState) {
  if (!hasSystemCapability(state.system?.templateId, 'privateCompanion')) return;
  for (const person of Object.values(state.npc)) {
    if (isProtagonistOnly(person)) {
      person.locationId = state.protagonist.locationId;
      person.onScene = true;
    }
  }
}

export function sceneProtagonistLocation(state: GameState, commands: readonly DomainCommand[]) {
  return commands.reduce((location, command) => command.type === 'UpdateProtagonist'
    ? command.changes.locationId ?? location : location, state.protagonist.locationId);
}

// 只维护“主角现场”的成员关系，不推断人物移动、行动或认知。
export function maintainSceneTransition(
  before: GameState,
  after: GameState,
  commands: readonly DomainCommand[],
) {
  followProtagonist(after);
  if (after.protagonist.locationId !== before.protagonist.locationId) {
    for (const old of Object.values(before.npc).filter(person => person.onScene)) {
      const person = after.npc[old.id];
      if (!person || isProtagonistOnly(person)) continue;
      const updates = commands.filter((command): command is Extract<DomainCommand, {type: 'UpdateNpc'}> => command.type === 'UpdateNpc' && command.npcId === old.id);
      const explicitlyPresent = updates.some(command => command.changes.onScene === true);
      const movedAlong = person.locationId === after.protagonist.locationId
        && updates.some(command => command.changes.locationId === after.protagonist.locationId);
      if (!explicitlyPresent && !movedAlong) person.onScene = false;
    }
  }
  // 明确入场仍须具有最终合法地点；同批先后顺序不影响结果。
  for (const command of commands) if (command.type === 'UpdateNpc'
    && (command.changes.onScene === true || command.changes.locationId === null)) {
    const person = after.npc[command.npcId];
    if (!person) continue; // 人物引用由正式状态校验保证。
    if (person.onScene && !person.locationId) throw new SceneLocationError(command.npcId);
  }
}
