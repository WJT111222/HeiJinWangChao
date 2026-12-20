import type { Capability, Contribution } from '../types';

const read = (id: string, description: string): Capability => ({
  id, description, kind: 'read', domain: 'worldbook',
  sources: ['src/assistant/worldbookTools.ts#worldbookTools', 'src/services/storage/worldbookLibrary.ts#WorldbookLibrary'],
  conditions: ['书架及设置为本机全局配置。启用或满足条件不能证明某回合实际触发、发送或已发生。'],
});

export const list = read('worldbook_list',
  '查当前主槽、官方原文与覆盖状态、玩家书和扫描设置。传玩家书 bookId 列仍保留的版本。query 按书名或 ID 搜索。按 nextOffset 翻页。');
export const readBook = read('worldbook_read',
  '按 bookId 查世界书。source 为 official 查官方原文，override 查玩家覆盖，library 查玩家书。玩家书默认最新版，可指定 versionId。query 按条目 ID、标题、关键词或正文查目录，指定 entryId 读正文及触发配置。目录按项、正文按字符用 nextOffset 续读，关键词按 nextKeyOffset 续读。仅提供配置，不能证明实际触发。');

export default { capabilities: [list, readBook] } satisfies Contribution;
