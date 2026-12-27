import { adventureReplacements } from '../../prompts/adventureText';
import stages from '../../../scripts/prompt-fragments/stages/modes.json';

// Keep the original A01–A15 order for #471, including equal overrides of both planning modules.
export const planningContracts = [
  { modules: ['planning.opening'],
    from: '梳理正文中真正发生的时间、地点、人物、事件、资产和关系变化', to: '从城市格局和人物处境选择本幕可感知的交汇，再梳理实际发生的时间、地点、人物、事件、资产和关系变化' },
  { modules: ['planning.regular'],
    from: '哪些只能作为待后续世界阶段处理的场外可能性', to: '哪些已有的客观变化仍在主角视野外，哪些独立发展应在实体规划和场外执行阶段按实际经过的时间落实' },
];

function stageRule(id: keyof typeof stages, ...modules: string[]) {
  return { modules, from: stages[id].exploration, to: stages[id].adventure };
}

// Preserve the audit order and the grouping of equal overrides in the native HTTP archive.
export const adventureTextContracts = [
  ...planningContracts,
  stageRule('A03', 'stages.opening.entities', 'stages.regular.entities'),
  stageRule('A04', 'stages.opening.entities'),
  ...adventureReplacements.slice(0, 2),
  stageRule('A07', 'stages.opening.world'),
  stageRule('A08', 'stages.opening.world'),
  stageRule('A09', 'stages.opening.world'),
  ...adventureReplacements.slice(2),
];
