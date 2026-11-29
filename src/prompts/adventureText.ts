// Each contract names the resources in which its source passage must occur exactly once.
// CI also checks the registered source resources; exploration never calls this transformation.
type TextContract = { modules: string[]; from: string; to: string };
export const adventureTextContracts: TextContract[] = [
  { modules: ['planning.opening'],
    from: '梳理正文中真正发生的时间、地点、人物、事件、资产和关系变化', to: '从城市格局和人物处境选择本幕可感知的交汇，再梳理实际发生的时间、地点、人物、事件、资产和关系变化' },
  { modules: ['planning.regular'],
    from: '哪些只能作为待后续世界阶段处理的场外可能性', to: '哪些已有的客观变化仍在主角视野外，哪些独立发展应在实体规划和场外执行阶段按实际经过的时间落实' },
  { modules: ['stages.opening.entities', 'stages.regular.entities'],
    from: '只处理本回合接触过的人。', to: '实际接触者与客观场外建档分别登记。' },
  { modules: ['stages.opening.entities'],
    from: '开局建立本幕出场的同伴、人物和地点。', to: '开局登记蓝图中的人物、组织与地点，保留初始同伴。' },
  { modules: ['shared.04_state_authority'],
    from: '只提出被正文证据支持的状态变更提案', to: '根据现场事实以及客观世界因果和已有候选提出本段权属内的状态变更' },
  { modules: ['shared.entity_output'],
    from: '仅当Story或正式设定已经明确姓名，且有合理后续接触、持续关系或事件追踪价值时才建档', to: '为正文具名角色、蓝图及客观世界发展所需的具名核心人物建档' },
  { modules: ['stages.opening.world'],
    from: '为正文中已经形成的矛盾建立有限且可信的场外背景', to: '依据城市蓝图和有效候选建立可持续的客观世界' },
  { modules: ['stages.opening.world'],
    from: '对参与开局关键事件、但目前不在主角现场的人物与组织，建立最少必要的后台任务', to: '对有独立目标和可行条件的场外人物与组织，建立能够实际推进的后台任务' },
  { modules: ['stages.opening.world'],
    from: '开局仅初始化相关必要事件', to: '开局初始化具备城市因果的事件' },
  { modules: ['variableGroups.org_gang.init', 'variableGroups.org_government.init', 'variableGroups.org_civil.init', 'variableGroups.org_business.init'],
    from: '开局只建立本幕确有需要的组织。', to: '依据城市客观格局和已有记录建立有实际作用的组织。' },
  { modules: ['variableGroups.npc_ordinary.init', 'variableGroups.npc_special.init', 'variableGroups.items.init'],
    from: '只在开局所选现场建立必要记录', to: '依据城市蓝图、实体权属与现场事实建立记录' },
  { modules: ['variableGroups.protagonist.update', 'variableGroups.npc_ordinary.update', 'variableGroups.npc_special.update', 'variableGroups.items.update', 'variableGroups.economy.update'],
    from: '只记录本回合现场变化，首次出现的重要NPC仍可新建', to: '现场变化与有依据的客观新人物分别记录' },
  { modules: ['shared.01_agency'],
    from: '任何变化应能追溯到玩家输入、正文已确立事件或上一轮已存在的状态', to: '现场变化追溯到正文和玩家授权；场外变化遵守客观设定、已有状态、有效实体及实际时间窗口' },
  { modules: ['shared.entity_output'],
    from: '人物后来获得姓名和持续关系才建档', to: '一次性路人后来具名且需要持续追踪时再建档；客观城市的具名核心人物可独立建档' },
  { modules: ['stages.opening.world'],
    from: '没有事项且无必需到期处理时返回空数组', to: '当已接受的城市框架齐备、没有新事项且无必需到期处理时可返回空数组' },
  { modules: ['shared.04_state_authority'],
    from: '如果变量管理关闭，不能对主角余额、位置、装备、NPC现场状态或当前世界时钟产生正式变更；如动态世界仍开启但依赖缺失变量，输出仅供待校验预览，不能自动认定为有效世界结果。', to: '各阶段只写本段授权的变化。现场阶段关闭时使用正式时钟，不推算额外经过时间；现场阶段已开启而候选尚未就绪时，场外回复仅作预览。' },
];
export function adventureText(id: string, source: string): string {
  let result = source;
  for (const contract of adventureTextContracts) {
    if (!contract.modules.includes(id)) continue;
    const index = result.indexOf(contract.from);
    if (index < 0 || result.indexOf(contract.from, index + contract.from.length) >= 0)
      throw new Error('冒险提示词资源与已登记条款不一致：' + id);
    result = result.replace(contract.from, contract.to);
  }
  return result;
}
