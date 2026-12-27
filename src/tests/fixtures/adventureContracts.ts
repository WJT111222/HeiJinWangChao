import { adventureReplacements } from '../../prompts/adventureText';
import stages from '../../../scripts/prompt-fragments/stages/modes.json';
import variables from '../../../scripts/prompt-fragments/variables/modes.json';

// Keep the original A01–A15 order for #471, including equal overrides of both planning modules.
export const planningContracts = [
  { modules: ['planning.opening'],
    from: '梳理正文中真正发生的时间、地点、人物、事件、资产和关系变化', to: '从城市格局和人物处境选择本幕可感知的交汇，再梳理实际发生的时间、地点、人物、事件、资产和关系变化' },
  { modules: ['planning.regular'],
    from: '哪些只能作为待后续世界阶段处理的场外可能性', to: '哪些已有的客观变化仍在主角视野外，哪些独立发展应在实体规划和场外执行阶段按实际经过的时间落实' },
];

const modes = { ...stages, ...variables };
function modeRule(id: keyof typeof modes, ...modules: string[]) {
  return { modules, from: modes[id].exploration, to: modes[id].adventure };
}

// Preserve the audit order and the grouping of equal overrides in the native HTTP archive.
export const adventureTextContracts = [
  ...planningContracts,
  modeRule('A03', 'stages.opening.entities', 'stages.regular.entities'),
  modeRule('A04', 'stages.opening.entities'),
  ...adventureReplacements.slice(0, 2),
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
  ...adventureReplacements.slice(2),
];
