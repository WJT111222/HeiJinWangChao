# 共同记录的保存、候选复核与人物联动

变量入口、字段和权限见[变量纠错与保存](variables.md)。本节记录从编辑草稿到下一回合的独立复现，基准为 `4a28afbf`，使用 `partnerAlbum()` 的「江岸来信」存档。持久化通过项目的 `SaveRepository` 与 `fake-indexeddb`，包括预览、锁内复算、重新读取、跨库备份还原及正式回合提交。真实页面和浏览器 IndexedDB 的操作记录另列。

## 修复前的复现

| 严重程度 | 实际操作和现象 | 处理位置与结果 |
| --- | --- | --- |
| 高 | 第 21 回合存档追加一条时间线，`checkPermissions` 报 `/pureLove/segments/reunion/timeline` 只读。整行删去活动或想法也分别在 `activity`、`innerThought` 失败。即使绕过界面，存储层仍拒绝提交。 | `src/domain/playerVariables.ts` 的 `checkPermissions` 先按原记录 ID 对齐，再沿用业务叶子权限。新增行与清空动态由 `pureLove/playerRecords.ts`、`pureLove/playerEdits.ts` 补齐来源或移除整项。 |
| 高 | 已准备 Story、Entities、Variables、World 四个成功结果。只改一件纪念物的名称后，`preparePlayerVariableSave` 把四项状态全部从 ready 改为 pending，正文消失。 | 同一函数识别单独修改的纯爱档案和偏好。保留正文、阶段开关及未冲突的候选。通过 `pureLove/pending.ts` 复核待结算与停用缓存，旧草稿提交仍受版本保护。 |
| 中，修复过程中发现 | 删除第一行后，按原下标更新来源会把下一项误认作被修改。删除已知子女后，原下一行可能是未公开关系。 | 时间线、纪念物、约定、计划按所属段落、类别、原记录 ID 匹配。子女按人物引用匹配，仍需原配对才能确认内部事实。已有引用不能改写。 |
| 中，混合纠错 | 在同一份未保存的草稿中，删去错误的已知关系并为同一 NPC 选择正确的关系段落。初版按人物 ID 把新关系当作旧行，报 `parentNpcId` 只读。 | 只有明确删除已知行并用纯业务字段新建的关系走新增路径，系统取所选段落与原人物的真实身份。隐藏行、保留行的只读保护不变。 |

## 保留的技术校验

| 位置 | 用途与失败影响 |
| --- | --- |
| `partnerRowModels`、`partnerEditBasis`、`editablePartnerPath` | 从原存档字段定义选取业务值。新增记录不接受伪造 ID、回合、历史时间、披露来源等。既有行不得改写归属和原始凭据。缺少纪念意义等必填值时指出具体字段，拒绝当前保存，原存档不变。未公开关系不能按下标改写或删除。 |
| `playerRecordSource`、`settlePartnerEdits` | 引用最近已结算回合。当前档案和子女按最终游戏时间记录，历史共同记录使用所属段落结束时刻。没有已结算回合时要先完成开局。新增 ID 从存档、段落、类别、管理版本及序号生成，避开同列表原 ID，预览和实写保持一致。修改旧经历保留原 ID 和来源，另记更正来源。 |
| `GameStateFieldsSchema`、`GameStateSchema`、`assertPartnerSources` | 保留原字段类型、时序、段落、真实引用、单伴侣、无重复亲子和无循环引用规则。与编辑器预览共用。不能确定身份或来源时本次编辑不落库，历史与回执不变。 |
| `reconcilePendingPureLove`、`withoutRelationshipWrites` | 按记录 ID、子女人物或动态字段比较本次修订。仅竞争同一记录的旧建议失效。现役段落或正式身份被纠正时，原关系指令及依赖的失效建档、动态、日记建议不再应用。明确关联的 NPC 关系说明一并复核，保留独立资料。记录在候选的拒绝或待确认信息中。无关键词、相似度和感情进度判断。 |
| `savePlayerVariables`、`commitTurn` | 存档与草稿的版本、实例和时间线检查沿用原事务。保存会推进草稿版本，过期提交收到 `DRAFT_CONFLICT`。同时修改其它通用业务变量时仍采用仓库原先的草稿失效流程。操作不会自行发模型请求。 |

## 复测证据

新增用例见 [pure-love-player-records.test.ts](../../src/tests/pure-love-player-records.test.ts)。对原 [pure-love-variable-edits.test.ts](../../src/tests/pure-love-variable-edits.test.ts) 只读清单中「清空整个纪念物列表」一项，改为测试伪造该记录的来源时间。整行删除改由成功路径验证，保留原有隐藏亲属、稳定身份、来源、日记和技术数据的拒绝用例。

- 五类新增后，预览与保存的档案相同。导出为正式备份文本、解析后导入另一库，重读档案逐项一致，另一存档、NPC、背包未变。通过统一客户端和 OpenAI 序列化器截获下一回合 Story 的 HTTP 请求体，正文上下文含「一同修好旧钟」「松木小鸟」「周六去赏梅」「平整荒地」以及新登记的继亲关系，不含未公开的子女引用。网络边界注入模拟响应，未联络真实模型。
- 分别在启用和停用缓存状态删除船票、清空想法。重新读取并提交，旧船票与旧想法没有复活。同批「一起用餐」和「学习手语」以及 Variables 的时钟继续结算。过期草稿无法回写。更正关系时，过期的跨人建档、关联关系文字和日记建议被移除，同批健康信息及原段落经历保留。
- 删除整条已知子女关系不删除原 NPC。一次编辑中同时删行、改相邻记录、补录两条同文经历并给历史段落补录，来源和 ID 均能区分。同文记录不作语义去重。伪造技术字段或删改未公开亲属均被拒绝，重读快照完全相同。
- 从空档案手动指定普通男性联系人。经 `SaveRepository.setNpcImportance` 升为重要人物、通过 `npc.zhou.activeGoals` 补录「整理本周的影像资料」，伴侣页投影读取同一 NPC 的目标。好感和身份未变，纯爱段落没有复制当前目标。换到学校时玩家视图标记旧活动，移回原地点并推进到预计结束时刻时，World 投影同样只标记为旧记录，正式档案中的行为仍保留。

## 检查命令和适用范围

```bash
node_modules/.bin/vitest run src/tests/pure-love-{player-records,variable-edits,integrity,pending,storage,player-view}.test.ts src/tests/{npc-importance,variable-sections,player-variables,diary-variable-save}.test.ts --maxWorkers=1
```

首次定向复测 10 个文件，122 项通过，零失败、零跳过，耗时 20.40 秒。包含当时新增的 11 项存储与请求回归，与全量测试有重叠。

已验证的下一轮请求使用当时的现役段落和近期记录。原有的 `pureLoveContext` 仍按记录时间、召回与状态选取有限的共同记录，约定和计划使用最后一次状态。完整历史保存在存档里。此次修复防止已存在的旧候选写回错误值，不能保证模型未来不会根据历史正文再次生成相似内容。测试没有用关键词或语义相似度删减新剧情。

## 交叉复核补充 · 历史活动开始时间

修复前，历史活动记录于 2018-09-30 16:30，段落结束于 2019-06-18 20:00。将开始时间从 2018-09-30 14:30 改为次日 14:30 时，`savePlayerVariables` 报「伴侣活动时间顺序无效」。同一时间在清除后补录可以保存。原因是原有编辑流程仅给现役活动刷新记录时刻。

`settlePartnerEdits` 现仅在修正后的开始时间晚于原观察且未超过段末时，为历史活动补上更正来源和段末时刻。修改至原观察前仍保留旧来源。复测从库中重新读取，确认原观察地点仍为学校，未改用该人物当前所在的档案馆，同人的现役段落不变。开始时间晚于段末、预计结束早于开始的两次保存仍被拒绝，重读与失败前完全一致。

`node_modules/.bin/vitest run src/tests/pure-love-{player-records,variable-edits}.test.ts --maxWorkers=1` 本轮 21 项通过，含本次补充的存储回归。
