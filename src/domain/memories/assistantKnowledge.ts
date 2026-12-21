import type { Contribution } from '../../assistant/types';

const recall = 'src/domain/memories/recall.ts#recallJournal';
export default {
  knowledge: [{
    id: 'feature:recall', domain: 'memory', title: '历史剧情召回与分层记忆',
    aliases: ['历史正文', '长期记忆', '短期记忆', '中期记忆', '人物记忆', '剧情回顾'],
    summary: '召回结合人物、事件、任务和短中长期记忆的来源回合定位旧正文。最近窗口另取。摘要和对应的原文可能来自同一回合，人物记忆还要看归属。',
    sources: [recall, 'src/domain/memories/schema.ts#MemoryStateSchema'],
    related: ['page:memory', 'variable:/journal', 'variable:/memories'],
  }],
  capabilities: [{
    id: 'memory_recall', domain: 'memory', kind: 'read', description: '按线索定位历史正文和回合依据',
    sources: [recall], related: ['feature:recall'],
  }],
} satisfies Contribution;
