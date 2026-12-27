import planning from '../../../scripts/prompt-fragments/planning/modes.json';
import shared from '../../../scripts/prompt-fragments/shared/modes.json';
import stages from '../../../scripts/prompt-fragments/stages/modes.json';
import variables from '../../../scripts/prompt-fragments/variables/modes.json';

const modes = { ...planning, ...stages, ...variables, ...shared };
function modeRule(id: keyof typeof modes, ...modules: string[]) {
  return { modules, from: modes[id].exploration, to: modes[id].adventure };
}

// Preserve the audit order and the grouping of equal overrides in the native HTTP archive.
export const adventureTextContracts = [
  modeRule('A01', 'planning.opening'),
  modeRule('A02', 'planning.regular'),
  modeRule('A03', 'stages.opening.entities', 'stages.regular.entities'),
  modeRule('A04', 'stages.opening.entities'),
  modeRule('A05', 'shared.04_state_authority'),
  modeRule('A06', 'shared.entity_output'),
  modeRule('A07', 'stages.opening.world'),
  modeRule('A08', 'stages.opening.world'),
  modeRule('A09', 'stages.opening.world'),
  modeRule('A10', 'variableGroups.org_gang.init',
    'variableGroups.org_government.init',
    'variableGroups.org_civil.init',
    'variableGroups.org_business.init'),
  modeRule('A11', 'variableGroups.npc_ordinary.init',
    'variableGroups.npc_special.init',
    'variableGroups.items.init'),
  modeRule('A12', 'variableGroups.protagonist.update',
    'variableGroups.npc_ordinary.update',
    'variableGroups.npc_special.update',
    'variableGroups.items.update',
    'variableGroups.economy.update'),
  modeRule('A13', 'shared.01_agency'),
  modeRule('A14', 'shared.entity_output'),
  modeRule('A15', 'shared.04_state_authority'),
];
