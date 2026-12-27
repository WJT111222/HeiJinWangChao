import openingPlanning from './adventurePlanning/opening.md?raw';
import regularPlanning from './adventurePlanning/regular.md?raw';
import openingEntities from './adventureStages/opening/entities.md?raw';
import regularEntities from './adventureStages/regular/entities.md?raw';
import openingWorld from './adventureStages/opening/world.md?raw';
import orgGangInit from './adventureVariables/org_gang/init.md?raw';
import orgGovernmentInit from './adventureVariables/org_government/init.md?raw';
import orgCivilInit from './adventureVariables/org_civil/init.md?raw';
import orgBusinessInit from './adventureVariables/org_business/init.md?raw';
import npcOrdinaryInit from './adventureVariables/npc_ordinary/init.md?raw';
import npcSpecialInit from './adventureVariables/npc_special/init.md?raw';
import itemsInit from './adventureVariables/items/init.md?raw';
import protagonistUpdate from './adventureVariables/protagonist/update.md?raw';
import npcOrdinaryUpdate from './adventureVariables/npc_ordinary/update.md?raw';
import npcSpecialUpdate from './adventureVariables/npc_special/update.md?raw';
import itemsUpdate from './adventureVariables/items/update.md?raw';
import economyUpdate from './adventureVariables/economy/update.md?raw';
import agency from './adventureShared/01_agency.md?raw';
import stateAuthority from './adventureShared/04_state_authority.md?raw';
import entityOutput from './adventureShared/entity_output.md?raw';

export function adventureText(id: string, source: string): string {
  // Both callers already resolved literary exclusions and player overrides.
  if (id === 'planning.opening') return openingPlanning;
  if (id === 'planning.regular') return regularPlanning;
  if (id === 'stages.opening.entities') return openingEntities;
  if (id === 'stages.regular.entities') return regularEntities;
  if (id === 'stages.opening.world') return openingWorld;
  if (id === 'variableGroups.org_gang.init') return orgGangInit;
  if (id === 'variableGroups.org_government.init') return orgGovernmentInit;
  if (id === 'variableGroups.org_civil.init') return orgCivilInit;
  if (id === 'variableGroups.org_business.init') return orgBusinessInit;
  if (id === 'variableGroups.npc_ordinary.init') return npcOrdinaryInit;
  if (id === 'variableGroups.npc_special.init') return npcSpecialInit;
  if (id === 'variableGroups.items.init') return itemsInit;
  if (id === 'variableGroups.protagonist.update') return protagonistUpdate;
  if (id === 'variableGroups.npc_ordinary.update') return npcOrdinaryUpdate;
  if (id === 'variableGroups.npc_special.update') return npcSpecialUpdate;
  if (id === 'variableGroups.items.update') return itemsUpdate;
  if (id === 'variableGroups.economy.update') return economyUpdate;
  if (id === 'shared.01_agency') return agency;
  if (id === 'shared.04_state_authority') return stateAuthority;
  if (id === 'shared.entity_output') return entityOutput;
  return source;
}
