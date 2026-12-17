# 人物资料、关系纠错与连续结算

所有行都使用「设置 → 变量管理 → 人物」。路径从 `state.npc[id]` 起算，伴侣档案通过 `npcId` 和 `identityKey` 指回同一人。以下 AI 阶段列的是已有 NPC 的更新权限。新建仍由 Entities 或合法场外建档完成。Story 叙述和 Diary 均无人物写权限。

| 项目 | 路径 | 常规 AI 写入 | 玩家可新增、修改、清除 | 联动及本轮验证值 |
| --- | --- | --- | --- | --- |
| 姓名 | `name` | Entities | 必填，可改，不可空 | 改为沈知远，关系段落身份不变 |
| 年龄 | `age`、`birthDate` | Variables 人物资料 | 可填、可改，现役人物需能确认成年 | 34 岁，完整生日与年份联动 |
| 性别 | `gender` | Entities，World 受场外权限约束 | 可填、可改，现役人物需保留男或女 | 女改男，无额外分区 |
| 身份 | `identity` | Entities | 可补、改、删 | 地方史研究员 |
| 称谓 | `addressing.playerToNpc`、`addressing.npcToPlayer` | Entities | 双向分别补、改、删 | 知远、小林 |
| 关系描述 | `relationshipText` | Entities | 必填，可改，不可空 | 共同生活的恋人。档案纠错不会代写此值 |
| 好感度 | `affinity` | Entities 的 `affinityChange` | 必填数值，可改，可归零 | 86 改为 53，主动改值时标记已确认，绑定本身不增减 |
| 所在位置 | `locationId` | Entities、World 合法场外移动 | 可补、改、离场后清空 | 档案馆改为学校。旧活动保留原观察地点，提示上次记录 |
| 在场 | `onScene` | Entities，World 不可强制入场 | 必填布尔值，可切换 | 从场外改为在场。未另选地点时跟随主角所在地点 |
| 当前目标 | `activeGoals[]` | Entities、World 的常规人物命令 | 重要人物可增改、清空 | 核对水文志原件。普通人物经原有升格流程取得此字段 |
| 个人记忆 | `memories[]`、`state.memories.npcSummaries[id][]` | Entities、World 记忆命令，独立记忆总结 | 可增改、删行，来源、身份和总结溯源受保护 | 新增“去图书馆还书”，程序补空来源列表。旧兼容字段 `longTermMemories` 必须为空，不承载正文 |
| 社会关系 | `relationshipNetwork[]` | Entities | 重要人物可补、改、删行 | 许晴改为合著者，真实引用仍指向原 NPC |

源码依据为 `src/domain/npc/schema.ts`、`variableCommands.ts`、`stageCommands.ts`、`playerVariables.ts`、`playerVariableEffects.ts`，以及 `src/services/validation/worldSceneWrites.ts`、`worldOutput.ts`。可选字段的补录与清除可使用分区 JSON 或路径修订。表中清除权限据字段定义与保存处理整理，未对每个可选人物字段做逐一删空试验。

## 操作与边界

- `e2e/pure-love-continuity.spec.ts` 用分区 JSON 同次修改上表 12 类、世界时间到 2027 年 2 月 5 日、已婚改恋爱、删除最后一件共同经历、更正纪念意义。保存刷新后按字段比对原人物、另一联系人、时间和档案。随后从游戏发送两次行动，网络边界对照每次四阶段及两次 Story 请求中的新姓名和纪念意义，再检查首段历史、已删记录、好感和记忆。
- `e2e/pure-love-selection.spec.ts` 与 `partner-variable-edits.spec.ts` 覆盖手动绑定、更换、解除、误判纠正后再换人。普通操作只在回合边界发生，直接更改档案不声称人物已经相爱。需要同时更正 NPC 的文字时，可在人物分区与档案一次保存。
- `src/tests/pure-love-correct-status.test.ts` 覆盖开局未结算、直接订婚或结婚、错误自动确立、离婚与丧偶更正、恢复原段、历史重叠和身份不匹配。最近一段误结束时，选回实际状态会去掉错误结束记录，保留共同记录和日记。原本只是朋友时改回尚未确立会撤销本段的正式身份变更，适用于整段误判。
- 误换对象且已有后续段落时，先在变量管理中将错误现役改为尚未确立，通过联系人更换回正确的人，再直接校正新段身份。旧段与中间段各自独立，历史记录不会归到新段。缺少联系人时需先在原有联系人资料中纠正，资格与偏好仍按原规则执行。已有现役或时间区间冲突时，不会将更早一段强行延长至现在。若希望将误段标为作废并恢复原段，建议先明确误段日记、来源回合和子女链接的显示与归属规则。本次未删除、合并或迁移历史段落。
