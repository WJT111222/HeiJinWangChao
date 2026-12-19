import type { Contribution } from '../assistant/types';

const coordinator = 'src/workflows/turnCoordinator.ts#TurnCoordinator';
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
    id: 'workflow_status', domain: 'workflow', kind: 'read', description: '查询当前候选、未通过记录与结算详情',
    sources: ['src/services/storage/saveRepository.ts#loadWorkflowInspection'],
  }, {
    id: 'workflow_resume', domain: 'workflow', kind: 'action', description: '继续未完成阶段，可能产生模型费用',
    conditions: ['存在可继续的草稿'], sources: [coordinator], related: ['feature:resumeWorld'],
  }],
} satisfies Contribution;
