import type { Capability, Contribution } from './types';

const read = (id: string, description: string): Capability => ({
  id, description, kind: 'read', domain: 'knowledge', sources: ['src/assistant/knowledgeTools.ts#knowledgeTools'],
});

export const search = read('knowledge_search', '按中文问题、功能名、别名、错误码、变量路径或 ID 搜索官方目录。可传 domain、offset、limit、includeHistorical。');
export const detail = read('knowledge_read', '按完整 id 读取定义、适用条件和关联项。读提示词原文传 includeText=true，offset 为字符起点，按 nextOffset 续读。');
export const discover = read('tools_list', '查询当前可调用工具及按领域登记的其他能力。仅 available 中的工具可用。');
export const conversations: Capability = {
  ...read('conversation_search', '只查本次会话已完成的问答。query 搜索，按 id 和字符 offset 取原文与来源。讨论不代表正式剧情。'),
  domain: 'conversation', sources: ['src/assistant/conversation.ts#conversationTool'],
};
export const feedback: Capability = {
  id: 'feedback_submit', domain: 'feedback', kind: 'action',
  description: '仅在玩家明确要求反馈时，提交本次委托选定的匿名错误报告。无参数，先展示 15 秒提醒，默认附带对应故障的脱敏模型原文，玩家可取消附件或整次提交。只引用回执中实际返回的反馈编号，未确认送达时不要宣称成功。',
  sources: ['src/assistant/feedback.ts#feedbackTool', 'src/services/feedback/incidents.ts#submitIncidents'],
};
export default {
  capabilities: [search, detail, discover, conversations, feedback],
  knowledge: [{
    id: 'feature:faultAssistance', domain: 'feedback', title: '智能助手 · 故障协助',
    aliases: ['主动故障提醒', '自动错误上报', 'AI 深度故障分析', '委托提交反馈', '上报报错'],
    summary: '智能助手 → API 设置 → 故障协助。主动故障提醒默认开启。自动错误上报和 AI 深度故障分析分别开关，默认关闭。自动上报无需模型，深度分析会请求助手模型。' +
      '也可以直接委托助手反馈本页最近的错误。委托反馈默认附带对应故障的脱敏模型原文，可能含剧情和角色信息，不附公开思考。' +
      '发送前提醒 15 秒，输入时暂停。说“不带正文”只发诊断，说“取消反馈”整次不发。已经发送的不能撤回，请以实际反馈编号为准。' +
      '新版自动上报附带脱敏模型原文，无倒计时。旧授权未确认新范围前仍只发技术信息。',
    sources: ['src/services/feedback/automatic.ts#readDiagnosticSettings', 'src/assistant/feedback.ts#runLocalFeedback'],
  }],
} satisfies Contribution;
