import type { Capability, Contribution } from '../../types';

export const editVariables: Capability = {
  id: 'variables_edit', kind: 'action', domain: 'save',
  description: '按玩家委托修订正式存档。在 changes 内按顺序提交所有关联修改，一次保存。path 为 save_query 的 JSON Pointer；对象表（如 /npc）通过 set 新增单条 /npc/<新ID>，id 与 identityKey 由存档生成，无需填写。数组用 push 追加，数值用 add 增减，delete 删除指定条目。expected 可填该步预期原值（金额为最小单位）。金额 value 默认最小单位整数；按元等主要单位修改时传 unit:"major" 和十进制字符串，如 /economy/balances/CNY/cash 增加 500.25 元用 add、"500.25"。按变量管理规则联动，普通修订会清除已有生成候选，无独立撤销。',
  sources: ['src/ui/settings/variableSections.ts#revisePath', 'src/domain/playerVariables.ts#preparePlayerVariableSave',
    'src/services/storage/saveRepository.ts#savePlayerVariables'],
  conditions: ['已进入存档，限变量管理可修订的业务字段。伴侣记录使用变量管理公开字段，归档日记只读。添加已有NPC为联系人时，set /npc/{id}/phoneContact，value为 {"status":"known"}，无需具体联系方式。'],
};

export default { capabilities: [editVariables] } satisfies Contribution;
