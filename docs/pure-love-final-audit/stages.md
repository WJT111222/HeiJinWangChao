# 常规阶段、校验与失败恢复

审查起点为 `4a28afbf`。以下为运行链路和可复核的测试，模型响应由测试控制。四阶段调度、模型选材自由度与真实文学表现分开评估。

## 调用链

| 环节 | 代码与实际边界 |
|---|---|
| 调度、重试 | `src/workflows/turnCoordinator.ts` 和 `src/domain/drafts.ts` 以正文修订号、候选修订号、启用状态和依赖版本选择下一阶段。正文重写撤销下游候选，停用阶段的缓存不作为本轮写入。 |
| Story | `src/prompts/context.ts` → `src/domain/pureLove/projection.ts` 给出当前档案的只读视图、有限历史段落和玩家已知子女。存档、场外角色与故事叙述的知情范围有区别。内心想法可供叙事参考，不写入主角知识或 NPC 记忆。 |
| Entities | `src/services/ai/runtime.ts` → `parsePartialEntities` → `isolateVariableBatch` → `validateEntityStatements` → `compileVariableCommands`。先在同一人物阶段生成普通 NPC 命令，`linkPureLoveChanges` 按人物关联关系写入，`partnerSuggestions` 在独立副本试算各项，保留可成立的有序增量，形成一条 `ApplyPureLoveChanges`。 |
| Variables | 读取 `projectStoredEntities` 的通用实体投影。纯爱专属上下文、两种纯爱命令均不授予。载入本轮有效时钟后，`prepareVariableProjection` → `effectiveEntityCandidate` 复核时间、地点、已被隔离的实体和写入依赖。 |
| World | 使用 `projectTurn` 的有效上游投影及 `DIARY_TARGETS`。由 `parsePartialWorld` → `validateWorldOutput` 处理 `worldCommands`，其中 `ApplyPureLoveBackground` 仅记录活动及起止时间、想法、个人长期目标。普通 NPC 行为仍受原场外权限约束。可选的 `diaryRequest` 独立解析。 |
| 正式提交 | `src/services/validation/turnCommit.ts` 的 `validateTurnCandidates` 重新校验候选、有效时钟和正规化结果。领域层 `settleTurn` → `projectTurnCandidates` → `commitCommands` 在私有副本先应用普通变更，再应用共同记录和动态，经 `GameStateSchema` 及存储边界复核后提交。重复提交由命令指纹和回合回执保护。 |
| Diary | 正常回合提交成功后，独立任务使用冻结资料写日记。建议缺失或失效不改变主线结算。详见日记专项。 |

## 校验机制清单

| 位置 | 检查、目的 | 失败范围与处理 | 评价 |
|---|---|---|---|
| `prompts/pureLove/{story,entities,world}.md` | 描写意愿、生活、确认关系、估计时间与选材由模型负责。 | 未找到按正文称谓、表白关键词、相似度、情节重要度、文学风格或好感阈值决定关系及共同事件的纯爱运行分支。 | 保留创作提示。仅同步了关系写入说明。 |
| `pureLove/schema.ts`、`background.ts` | 严格对象、枚举、非空文本、时间与真实身份字段。建立关系的 `mutual:true` 是模型作出的结构化声明。`quote` 可省略，作为来源备注，不做正文比对。 | 新鲜响应内按独立建议隔离。损坏的已存候选仍不能直接提交。 | 保留，活动、纪念物状态与意义为自由文本。 |
| `stageCommands.ts`、`pureLove/validation.ts` | 两种情感模式互斥，校验启用和停用缓存中的命令归属，以及命令所在的阶段和分组。 | 模型误写时在接收边界隔离。伪造持久化候选不能绕过权限。 | 必要。 |
| `entityCandidate.ts`、`pureLove/apply.ts` | 联系人、开局同伴、同一 NPC 的稳定身份、实际年龄及新确立关系的偏好。建档或确认关系不自动给 NPC 增加好感。 | 未确立档案可被替换，正式关系须先结束。偏好变化不追溯取消已确立关系。 | 保留原有身份、单伴侣与资格边界。 |
| `executors/variableText/entities.ts`、`pureLove/apply.ts` | `relationshipCommandId` 只指向同一人物的 `CreateNpc` 或写入 `relationshipText` 的 `UpdateNpc`，允许文本协议前置档案命令。 | 缺失、错人、错字段的引用隔离。关联到同一写入的多次正式变化共同生效，末次失败会撤销共用该描述的变化。 | 必要的是同人实际写入，不要求每个中间状态分别写一次人物关系。 |
| `pureLove/validation.ts` 的 `canEnd`、`segmentIssue` | 状态、来源、时间、同一时刻一个现役段落、结束原因。可从未确立直接到订婚或结婚，婚姻结束以离婚或丧偶记录，复合另建新段。 | 错段落、重复登记、未结束正式关系直接换人等不应用。原档案与无关记录可保留。 | 原有段落身份及存档约束。玩家纠错另走编辑入口。 |
| `pureLove/records.ts` | 同段身份、记录 ID、追加与更正的区别，历史段不接受新的生活记录。 | 无效引用只影响该项及依赖项。纪念物由档案独立持有，无背包物品引用。 | 必要，不判断两件事是否在情感上重复。 |
| `harem/validation.ts` 的 `parentageIssue`、`pureLove/records.ts` | 子女为真实独立 NPC，亲属图无重复、自引或环，原段落、知情范围及出生时间合法。 | 有误的亲属变更不进入档案，不删除真实 NPC。历史子女可继续按原段落纠错和确认知情。 | 必要。 |
| `services/validation/partnerSuggestions.ts` | 在同一批次内按目标记录比较最近一条完整结构化命令指纹。 | 精确重交只采用一次。不同 ID、相似内容、真实状态往返均保留。 | 仅处理幂等与结构失败，不进行语义去重。 |
| `domain/entityCandidate.ts` | 取得现场有效时钟后再次检查经历、纪念物、子女的日期及其依赖。 | 未来经历、尚未形成的纪念物或未来出生记录不进入本轮。仅依赖该条的更正和知情操作一同隔离。 | 修复了人物阶段暂收后导致下一阶段无法结算的问题。 |
| `pureLove/background.ts`、`worldOutput.ts` | 检查当前段落、身份、版本、活动起止顺序和纯过去视角。 | 动态的身份失败则整条不可写。单个活动错误可保留合法想法和目标。过去视角不能更新当下动态或触发日记。 | 必要。预计结束时间不作为程序结束活动的依据。 |
| `pureLove/projection.ts`、`prompts/context.ts` | 只读投影按当前段落、近期和召回回合选择。动态地点来自 NPC。仅保存观察当时的地点 ID。 | 关闭场外、地点变化、缺失观察地点或预计时间已过，将活动标为旧观察。档案原始内容不删除。 | 原有上下文预算控制。常规投影至多给出每组 6 条共同记录、3 段历史、最近 4 次身份和前 4 个长期目标。存档仍保留全量记录。 |
| `pureLove/diaryRequest.ts`、`domain/drafts.ts` | 可选请求的身份、段落、非空且至多 200 字的缘由。当轮分手或离婚可请求最后一篇。取成功日记的最近游戏时间。 | 错误建议忽略，普通 World 变更保留。原有缘由字段长度只作用于建议，不限制日记原文。 | 任务输入边界。未发现自动决定文学选材的日期、关键词或评分分支。 |
| `pureLove/pending.ts`、`relationshipWrites.ts` | 偏好变化和玩家修正后检查已有候选、停用缓存及依赖写入。 | 拒绝失效建议，保留无关 NPC 字段。好感命令需要关系说明时沿用同一人物此前有效的描述。 | 必要，避免过期候选覆盖玩家修改。 |
| `domain/commands.ts`、`turnProjection.ts`、`turnCommit.ts` | 原子提交、版本、重复命令、上游事实、有效时钟、正文及摘要、可提交候选完整性。 | 真正的版本冲突、未完成回合、损坏引用仍阻止提交。需重载正确草稿或重做失效阶段。 | 保留严格边界。 |
| `pureLove/validation.ts` 的 `relationshipIssue`、`assertPartnerSources` | 存档模式、时间、真实回合来源、关系段不重叠、日记 ID 和来源、正式 NPC 引用。 | 非法持久化数据无法写入或作为有效档读取，保留原始数据。 | 必要。 |

## 独立复现及修复

基准中向实际 `parsePartialEntities`、`parsePartialVariables`、`parsePartialWorld` 输入可控模型数据，通过正式候选结构与 `settleTurn` 校验。新增 `src/tests/pure-love-partial.test.ts` 的首批 9 个断言在修复前全部复现失败，随后补入非相邻重交、共用写入的失败回滚、亲属图、World 混合错误和纯过去视角测试。

| 级别和重现方式 | 原因与修复 | 结果 |
|---|---|---|
| 高。人物阶段一条共同经历晚于本轮推进结束时间，再给出正常的现场时钟。 | 结构校验暂收该时间，实际模拟抛出 `text.domain_validation_failed`，连有效现场时钟都无法保存。`entityCandidate.ts` 在取得实际时钟后对这些日期和依赖进行局部复核。 | 有效生活记录、正文、NPC、现场时钟继续结算。关闭现场阶段时也以有效时钟为准。 |
| 高。纯过去视角下人物阶段输出正式关系、NPC 对应文字和共同生活。 | 原先先存下当下变更，World 即使只试算空命令，也会触发原有历史只读校验，无法继续。现在纯爱模式在人物响应入口按同一只读权限隔离这些当下写入。 | 正文正常结算，时钟、NPC 与伴侣资料均保持不变，World 不写当下想法、不调度日记。 |
| 高。一批居住情况、错误段落的经历、缺字段纪念物、错误子女引用、错误阶段的想法及合法经历混排。 | 此前隔离单位是一整行文本，任一错误导致整组丢失。`compile.ts` 延迟交出已链接的这一行，在 `aiOutputs.ts` 与 `partnerSuggestions.ts` 对每个有序增量试算。 | 只移除不成立的建议及依赖，保留可结算的共同生活和经历。 |
| 高。在现役段落外对同一对象建立关系，同时写入关系文字，并附合法经历。 | 档案写入被拒，配套的 NPC 关系文字却可单独落地。现在复用 `withoutRelationshipWrites` 同步移除关联文字，保留原有资料和其他人物字段。 | 原状态与关系说明不变，合法经历和健康字段已提交。 |
| 中。同一人本轮先订婚再结婚，只写最终一次 NPC 关系。 | 原关联器与领域应用强制一一对应。现在多次变化可共用同一人的最终写入，多条写入仍按序关联。 | 两次状态均有历史。若共用描述的末次变更失败，保留档案原态，不单独应用错误的最终文字。新增同人跨段共用说明后改变偏好的缓存复核用例，同样保留原档案。 |
| 中。重复经历、非相邻重复约定和计划。 | 整组拒绝或重复追加历史。按同一记录的最近一次完整命令指纹识别精确重交。 | 每项只写一次，真实往返仍有三条状态历史。 |
| 中。World 在同一条命令中给出错误活动时间和合法想法，另带损坏的日记建议。 | 原先整条动态被丢弃。活动整体及独立想法、目标分别试算，再经严格 World 候选复核。 | 失效活动及日记建议不写，其余字段正常。命令级身份错误仍整条不可写。 |

## 结算与恢复边界

- 新模型响应中的局部错误可在本轮隔离。拒绝记录进入既有 `rejectedSuggestions` 或 `settlement.skipped`。保存后重放不会重复写入。
- 错阶段的独立命令在模型响应入口被隔离，原始存档和权限边界不放宽。无从分辨命令边界的截断 JSON、缺失封套、无效全局时钟、跨阶段的真实依赖冲突不能安全地局部采纳。已有上游草稿保留，可重试失败阶段。重新生成正文则主动废弃原下游候选。
- 场外授权失败或取消后恢复，仅补发 World。正常开局及常规回合的四个调用按设置执行，关闭人物或场外各减少一次。日记失败恢复不要求重写正文。
- 角色关系文字仍由模型或玩家维护。程序不会检查“朋友”“夫妻”等自由文本与结构化状态在语义上是否相符。新建人物的必填描述不会被改写。不能据此证明模型在任何故事中都能写出一致的人物行为。
- 普通角色没有 `activeGoals` 时沿用 `PromoteNpc` 重要人物资料路径。不生成伴侣专用当前位置或第二套通用目标。

## 复核入口

- `node_modules/.bin/vitest run src/tests/pure-love-partial.test.ts --maxWorkers=1`，扩展后 14 项通过。
- `node_modules/.bin/vitest run src/tests/pure-love-{partial,turn,text,records,world,pending,entity-isolation,diary-world,generation}.test.ts --maxWorkers=1`，首轮修复后 9 个文件 96 项通过，含初版 9 项专项及网络层模拟、候选重试、实际数据库提交和重放。各轮有重叠，不累加。
- `node_modules/.bin/vitest run src/tests/pure-love-{pending,partial}.test.ts --maxWorkers=1`，加入跨段共用说明和偏好复核后，两个文件 21 项通过，含上述 14 项。
- `e2e/pure-love-generation.spec.ts` 新增冒险模式浏览器用例，串联真实页面、模拟模型、存储、刷新和伴侣档案。首次本地并行实测 Chromium 桌面、模拟手机两端都触发原 30 秒测试超时。Trace 显示桌面约 24 秒、手机约 20 秒才完成页面与路由准备，超时前分别收到 1 个和 3 个模型响应。未改超时或重试次数。最终浏览器结果以总报告的独立日志为准。
- 提示词修订仅改动纯爱 Entities 的关系写入说明，`prompts/docs/OUTPUT_CONTRACT.md` 同步协议。固定场景下开局与常规请求分别从 114,660、115,926 字节增至 114,681、115,947 字节。其余阶段和后宫对照的快照逐项不变。详见实际请求专项。

## 关系变更交叉复核

在 `a3676f17` 的独立副本上新增以下复现，原始用例均未通过。

| 级别和实际输入 | 修复前现象 | 修复和验证 |
|---|---|---|
| 中。恋爱中，同一描述关联分手和错误复用原段的确立，中间插入原段共同经历。 | 首次试算临时关闭原段，重算仍沿用当时对经历的拒绝。最终仍是恋爱中，经历却丢失。 | `partnerSuggestions.ts` 只保留结构错误和共用关系写入的冲突。重新从原档案试算其余记录与诊断。实际人物解析、现场时钟和结算均通过，原段保留经历且没有误报。 |
| 高。恋爱中，先结婚再离婚。结婚所引用的 NPC 更新含未来互动时间，离婚所引用的更新同时修改健康。 | 时钟复核撤销结婚和离婚，人物仍写入“已离婚”。 | `entityCandidate.ts` 撤销间接失效的关系文字。如果与其他变更共用该描述，则重新计算整组依赖。独立的健康字段和共同经历保留。另测共用描述及整条 NPC 更新失效，核对预览、提交、重读、回执重放和隔离明细。 |
| 高。人物文本先替换原未确立对象，结束新关系后又与原对象建立新段。新人物的建档时间超前。 | 新人物和新段均已隔离，原对象仍登记为未确立，NPC 的“已婚”文字单独写入。 | 同一修复覆盖真实文本入口。经 `parsePartialEntities` 和正式存储提交，原对象保留原关系说明、现役段落、经历和健康更新。 |

在 `a3676f17` 上按标题筛选以上 4 个新增用例，4 项均复现。修复后执行 `node_modules/.bin/vitest run src/tests/pure-love-{partial,entity-isolation}.test.ts --maxWorkers=1`，两文件 25 项通过。本次修改的四个 TypeScript 文件通过单独 ESLint 检查。

边界复核时，手工把性别补录和未来互动日期合成一条 `UpdateNpc`，会使本来依赖补录的确立命令在日期复核后失去资格，提交仍会拒绝。当前人物文本编译器逐字段生成普通更新，未找到能输出这条合并命令的正常入口。未据此放宽身份或资格检查。
