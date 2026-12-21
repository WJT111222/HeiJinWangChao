import type { Capability, Contribution } from '../types';

const read = (id: string, description: string): Capability => ({
  id, description, kind: 'read', domain: 'worldbook',
  sources: ['src/assistant/worldbookTools.ts#worldbookTools', 'src/services/storage/worldbookLibrary.ts#WorldbookLibrary'],
  conditions: ['书架为本机全局配置。在游戏内另报本档绑定版本和可核实的冻结来源。启用或满足条件不能证明实际触发或发送。'],
});

export const list = read('worldbook_list',
  '查当前主槽、官方原文与覆盖状态、玩家书和扫描设置。传玩家书 bookId 列仍保留的版本。query 按书名或 ID 搜索。按 nextOffset 翻页。');
export const readBook = read('worldbook_read',
  '按 bookId 查世界书。source 为 official 查官方原文，override 查玩家覆盖，library 查玩家书。官方书默认使用本档绑定，可明确指定 edition=v2 或 v3。玩家书默认最新版，可指定 versionId。query 按条目查目录，entryId 读正文及触发配置。按 nextOffset 续读。');

export default { capabilities: [list, readBook], knowledge: [
  {
    id: 'feature:worldbookEditions', domain: 'worldbook', title: '中国篇 V2.0、全球篇 V3.0 与主世界书槽位',
    aliases: ['总世界书版本', '四本总世界书', '玩家替换主书', '世界书版本切换'],
    summary: '两个槽位键保持稳定。实际官方原文由存档实例的绑定版本选出，并可能被玩家覆盖或替换。首页书架是全局配置，不能当成最近存档的选择。查询不会初始化或升级书库。',
    sources: ['src/domain/worldbook/mainWorldbook.ts#officialResources', 'src/services/storage/saveRepository.ts#readOfficialEdition', 'src/assistant/worldbookTools.ts#worldbookTools'],
  },
  {
    id: 'feature:frozenWorldbookRecovery', domain: 'workflow', title: '世界书切换、冻结来源与失败恢复',
    aliases: ['冻结世界书', '续写世界书', '恢复用旧版', 'worldbook.unbound', '切换后重试'],
    summary: '玩家切换版本后，新正文用当前书；已绑定的草稿及失败恢复沿用原捕获来源。当前设置与冻结来源应分开查询。冻结快照缺失时核对原诊断。只有明确重写才使用现有从头生成入口建立新来源。',
    sources: ['src/services/storage/saveRepository.ts#prepareWorldview', 'src/services/worldbook/mainWorldview.ts#restoreWorldview', 'src/assistant/worldbookTools.ts#worldbookTools'],
  },
] } satisfies Contribution;
