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

// A05/A06 and A13–A15 still apply to their original modules only.
type TextContract = { modules: string[]; from: string; to: string };
export const adventureReplacements: TextContract[] = [
  { modules: ['shared.04_state_authority'],
    from: '只提出被正文证据支持的状态变更提案', to: '根据现场事实以及客观世界因果和已有候选提出本段权属内的状态变更' },
  { modules: ['shared.entity_output'],
    from: '仅当Story或正式设定已经明确姓名，且有合理后续接触、持续关系或事件追踪价值时才建档', to: '为正文具名角色、蓝图及客观世界发展所需的具名核心人物建档' },
  { modules: ['shared.01_agency'],
    from: '任何变化应能追溯到玩家输入、正文已确立事件或上一轮已存在的状态', to: '现场变化追溯到正文和玩家授权；场外变化遵守客观设定、已有状态、有效实体及实际时间窗口' },
  { modules: ['shared.entity_output'],
    from: '人物后来获得姓名和持续关系才建档', to: '一次性路人后来具名且需要持续追踪时再建档；客观城市的具名核心人物可独立建档' },
  { modules: ['shared.04_state_authority'],
    from: '如果变量管理关闭，不能对主角余额、位置、装备、NPC现场状态或当前世界时钟产生正式变更；如动态世界仍开启但依赖缺失变量，输出仅供待校验预览，不能自动认定为有效世界结果。', to: '各阶段只写本段授权的变化。现场阶段关闭时使用正式时钟，不推算额外经过时间；现场阶段已开启而候选尚未就绪时，场外回复仅作预览。' },
];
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

  let result = source;
  for (const contract of adventureReplacements) {
    if (!contract.modules.includes(id)) continue;
    result = result.replace(contract.from, contract.to);
  }
  return result;
}
