// 仅替换与客观建档冲突的范围条款；同一资源内的命令格式、引用与时间约束继续复用。
export function adventureText(id: string, source: string): string {
  if (id === 'planning.opening') return source.replace('梳理正文中真正发生的时间、地点、人物、事件、资产和关系变化',
    '从城市格局和人物处境选择本幕可感知的交汇，再梳理实际发生的时间、地点、人物、事件、资产和关系变化');
  if (id === 'planning.regular') return source.replace('哪些只能作为待后续世界阶段处理的场外可能性',
    '哪些已有的客观变化仍在主角视野外，哪些独立发展应在实体规划和场外执行阶段按实际经过的时间落实');
  if (id.endsWith('.entities') && id.startsWith('stages.')) return source
    .replace('只处理本回合接触过的人。','实际接触者与客观场外建档分别登记。')
    .replace('开局建立本幕出场的同伴、人物和地点。','开局登记蓝图中的人物、组织与地点，保留初始同伴。');
  if (id === 'shared.04_state_authority') return source.replace('只提出被正文证据支持的状态变更提案','根据现场事实以及客观世界因果和已有候选提出本段权属内的状态变更');
  if (id === 'shared.entity_output') return source.replace('仅当Story或正式设定已经明确姓名，且有合理后续接触、持续关系或事件追踪价值时才建档','为正文具名角色、蓝图及客观世界发展所需的具名核心人物建档');
  if (id === 'stages.opening.world') return source
    .replace('为正文中已经形成的矛盾建立有限且可信的场外背景','依据城市蓝图和有效候选建立可持续的客观世界')
    .replace('对参与开局关键事件、但目前不在主角现场的人物与组织，建立最少必要的后台任务','对有独立目标和可行条件的场外人物与组织，建立能够实际推进的后台任务')
    .replace('开局仅初始化相关必要事件','开局初始化具备城市因果的事件');
  if (id.startsWith('variableGroups.')) return source
    .replace('开局只建立本幕确有需要的组织。','依据城市客观格局和已有记录建立有实际作用的组织。')
    .replace('只在开局所选现场建立必要记录','依据城市蓝图、实体权属与现场事实建立记录')
    .replace('只记录本回合现场变化，首次出现的重要NPC仍可新建','现场变化与有依据的客观新人物分别记录');
  return source;
}
