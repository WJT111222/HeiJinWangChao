import type { Contribution } from '../types';

export const journal = {
  id: 'journal_read', kind: 'read', domain: 'memory',
  description: '按 turnId 或从 1 起算的 turnNumber 读已结算正文、摘要或留存的玩家输入。按 nextOffset 续读原文。',
  sources: ['src/domain/state.ts#SaveShape', 'src/services/storage/saveRepository.ts#recentStoryActions'],
  related: ['feature:recall'],
} as const;
export const shared = {
  id: 'shared_experiences', kind: 'read', domain: 'relationships',
  description: '查询纯爱伴侣当前及历任关系段的共同经历、关系变迁、信物、约定和共同计划，含修正来源。日记另查。',
  sources: ['src/domain/pureLove/schema.ts#PureLoveSchema'], related: ['feature:relationships'],
} as const;
export default { capabilities: [journal, shared] } satisfies Contribution;
