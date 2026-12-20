import type { Capability, Contribution } from '../types';

const read = (id: string, description: string): Capability => ({
  id, description, kind: 'read', domain: 'save',
  sources: ['src/assistant/saveTools.ts#saveTools', 'src/domain/state.ts#GameStateFieldsSchema'],
  conditions: ['已进入存档。全局视角，不代表主角或 NPC 知情。归档日记另查。'],
});

export const querySave = read('save_query',
  '只读正式存档。view=geography 区分开局城市、开局背景、当前地点所属国家或地区、已确认地理快照、时区和当地时间。view=balances 查原币账户，区分零、未知和未建立。也可传 JSON Pointer path 逐层读取，用 nextOffset 续读。金额为最小单位。');
export const findSave = read('save_find',
  '按姓名、别名、ID、字段、文本或目录 ID（如 variable:/npc/*/name）定位正式存档。可用 domain 限定根字段、变量分区或路径。用对象 ID 再查关联及 ownerPath（referencesOnly=true 只看显式引用），再用 save_query 查详情。同名、同 ID 不一定是同一实体。按 nextOffset 翻页。');

export default { capabilities: [querySave, findSave] } satisfies Contribution;
