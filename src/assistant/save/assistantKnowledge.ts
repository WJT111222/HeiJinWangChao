import type { Capability, Contribution } from '../types';

const read = (id: string, description: string): Capability => ({
  id, description, kind: 'read', domain: 'save',
  sources: ['src/assistant/saveTools.ts#saveTools', 'src/domain/state.ts#GameStateFieldsSchema'],
  conditions: ['已进入存档。全局视角，不代表主角或 NPC 知情。归档日记另查。'],
});

export const querySave = read('save_query',
  '只读正式存档。省略 path 列根目录，传 JSON Pointer 如 /economy/balances/CNY/cash 逐层读取。对象按条目、文本按字符用 offset、limit、nextOffset 续读。金额为最小单位。knowledgeQuery 可查官方定义。');
export const findSave = read('save_find',
  '按姓名、别名、ID、字段、文本或目录 ID（如 variable:/npc/*/name）定位正式存档。可用 domain 限定根字段、变量分区或路径。用对象 ID 再查关联及 ownerPath（referencesOnly=true 只看显式引用），再用 save_query 查详情。同名、同 ID 不一定是同一实体。按 nextOffset 翻页。');

export default { capabilities: [querySave, findSave] } satisfies Contribution;
