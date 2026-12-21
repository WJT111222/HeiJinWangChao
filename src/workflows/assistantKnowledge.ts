import type { Contribution } from '../assistant/types';

const coordinator = 'src/workflows/turnCoordinator.ts#TurnCoordinator';
export const resume = {
  id: 'workflow_resume', domain: 'workflow', kind: 'action',
  description: '恢复工作流，可能产生费用。省略 stage 可沿已绑定行动和冻结世界书继续断点或未完成阶段并尝试结算。补算单阶段只保存候选。仅当玩家明确要求从头重写正文时传 stage=story 和 regenerate=true，从当前世界书版本建立新请求依据，不结算。',
  conditions: ['存在可继续的草稿'], sources: [coordinator, 'src/ui/game/GameScreen.tsx#GameScreen'], related: ['feature:resumeWorld'],
} as const;

export default {
  knowledge: [{
    id: 'feature:resumeWorld', domain: 'workflow', title: '场外与网络失败后继续未完成阶段',
    aliases: ['补算', '场外重试', '工作流恢复', '仅重试场外与网络'],
    conditions: ['回合尚未结算', '前置候选仍可用', '场外与网络阶段启用'],
    summary: '从“继续未完成阶段”恢复。协调器按草稿与阶段设置重新计算所需阶段。仅缺场外与网络时保留已通过的前置结果，重新请求可能产生费用。',
    sources: ['src/ui/game/GameScreen.tsx#worldRetryHint', coordinator],
    related: ['page:stages', 'page:timing', 'route:world'],
  }],
  capabilities: [{
    id: 'workflow_status', domain: 'workflow', kind: 'read', description: '查询当前工作流、未结算候选与已有恢复入口。按需传 storyOffset 或 inputOffset 读取已选草稿正文或已保存输入。按 stage 和 commandNumber（从 1 起）核对候选命令，commandOffset 续读。偏移从 0 起，按 nextOffset 翻页。',
    sources: ['src/services/storage/saveRepository.ts#loadWorkflowInspection'],
  }, resume],
} satisfies Contribution;
