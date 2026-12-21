import type { Capability } from './types';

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
export default { capabilities: [search, detail, discover, conversations] };
