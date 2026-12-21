# 智能助手与全球化三期的合流复验清单

本期只读比对了[智能助手分支快照](https://github.com/WJT111222/HeiJinWangChao/tree/6d088b59003cd6ab62f04a41d93909a83ae63685) `6d088b59003cd6ab62f04a41d93909a83ae63685`（PR #449）与全球化三期候选。全球化二期基准为 `951907316f87489b61a5a5f553e92c81bf9863de`，共同祖先为 `a4ab99fa33a904587c5493ea39c051164453a56e`。**未合入、未运行助手分支，以下均为后续合流检查项。** 实际合流时需以届时两线的最新源码、权限和知识生成结果重新核对。

三个容易产生错误回答的入口是助手按北京时间切分查询日期、仅按全局书架判断官方版本、恢复生成前未单独识别存档级世界书选择。还需区分正式时钟和行动预检、阶段候选、历史场景、日志读取时间。游戏侧约定见[当地时间与日历](time-rules.md)和[世界书版本说明](worldbook-versions.md)。

## 影响矩阵

表中路径相对 `src/`，`assistant/` 下的文件只存在于上述助手快照。合流前不能据此宣称当前应用已经提供这些动作。

| 关注点 | 助手快照的实际入口与限制 | 合流后需核对的来源与结果 |
| --- | --- | --- |
| 知识和能力注册 | `assistant/official.ts` 汇总 `schema.ts`、`definitions.ts` 和各处 `assistantKnowledge.ts`。`scripts/assistantKnowledge.ts`（仓库根目录）按构建生成目录和分片。`assistant/knowledgeTools.ts` 区分已声明和可调用能力。 | 用最新 `GameStateFieldsSchema`、`ui/settings/variableSections.ts`、提示词 manifest、`stageCommands`、`executors/variableText/catalog.ts` 及诊断表重建。验证 `knowledge_search`、`knowledge_read`、`tools_list` 的路径、条件、来源、分片版本和可用性。文本命令索引目前主要取操作和路径，需同时解释 `SetWorldClock` 字符串与结构化抵达的差异。 |
| 时间变量与权限 | `assistant/saveTools.ts` 的 `save_query`、`save_find` 读取正式档。`assistant/delegation.ts`、`valueScope.ts` 判断玩家委托。`assistant/actions/variables.ts` 经 `editableViewPath`、`preparePlayerVariableSave` 与带锁保存执行。字段进入知识索引不能证明可写。 | 对照 `domain/playerVariables.ts`、`playerVariableEffects.ts`、`ui/settings/partnerVariables.ts`。允许的 `/worldClock` 修订走同一预览和提交规则，核对待定开局、倒退、错偏移、待结算聊天及失效草稿。根 `/timeZone`、`/locations/*/timeZone`、`/journal/*/scene/timeZone` 和开局待定标记由程序维护，检查直接修改和替换上层对象。单独核对开局地理快照编辑权限，不能把历史起点当作当前时区设置。 |
| 当地时间、地点和币种 | `assistant/schema.ts` 反映字段结构，货币静态资料来自内置定义。`assistant/save/assistantKnowledge.ts` 允许按 JSON Pointer 读取，首页没有选定存档。 | 同时读取 `/protagonist/locationId`、对应地点、`/timeZone`、`/worldClock` 与 `/openingTimePending`。区分 `openingCityProfile.geography`、在途、正式抵达及章节快照。核对手填未知区、旧档缺字段、开局待定币种、CLDR 重叠期与玩家自定义精度。以存档币种定义及原币余额回答，旅行不换汇。 |
| 日期检索与史料 | [助手的日期筛选](https://github.com/WJT111222/HeiJinWangChao/blob/6d088b59003cd6ab62f04a41d93909a83ae63685/src/assistant/story/recall.ts#L13-L29) 将纯日期拼成固定 `+08:00` 首尾，其他输入交给 `Date.parse`。`assistant/story/records.ts` 从各层记录提取时间，正文读取 `scene.worldClock`，检索结果还按相关度与来源回合排序。 | 明确提问指发生地日期还是指定地区日期。发生地日期保留原始钟面，明确时刻才按偏移比较。缺少依据的无偏移时分不可套用设备时区。验证 `memory_recall` 与 `journal_read` 在跨年、重复小时、23/25 小时日和旧东八区的命中。区分回合起点、实际发生时间和记录时间，月份、季节及区间不补成精确时刻。 |
| 世界书版本和来源 | [世界书工具](https://github.com/WJT111222/HeiJinWangChao/blob/6d088b59003cd6ab62f04a41d93909a83ae63685/src/assistant/worldbookTools.ts#L36-L53) 用 `officialIds` 和全局槽位列官方书。`assistant/worldbook/assistantKnowledge.ts` 描述全局书架。`assistant/workflowBasis.ts` 检查路由、预设、覆盖和顺序，未单独读存档级版本。 | 对照 `domain/worldbook/mainWorldbook.ts` 的 `officialResources`、`activeOfficialIds`，`services/storage/saveRepository.ts` 的 `readOfficialEdition` 和 `services/worldbook/mainWorldview.ts`。区分首页书架、存档当前选择、已冻结 Story、真实历史请求。检查 V2/V3 同槽交替、单槽关闭、玩家替换、覆盖与同名 ID。切版不得污染旧草稿或以新书补造遗失来源。查询权限不自动产生切版动作。 |
| 时间错误和恢复 | `assistant/diagnosticTools.ts` 结合 `diagnostics/{records,settlement}.ts` 查询工作流、失败、请求和结算。`assistant/definitions.ts` 从错误码和领域规则生成知识。 | 对照 `domain/storyDiagnostics.ts`、`executors/variableText/aggregateDiagnostics.ts` 与 `services/ai/clockRepair.ts`。区分 `opening_timezone`、`clock_time_zone`、`clock_offset`、`clock_reversed`、`travel_location`、`travel_duration`。只有 `time_data` 摘要时不得猜具体成因。说明核对时区、恢复可用环境、重试对应阶段或按已有入口重做正文。保留单字段修复的条件与请求预算，不能自动补抵达或重跑整幕。 |
| 生成、提交和撤回 | `assistant/actions/workflow.ts` 的 `workflow_resume` 复用游戏页按钮，`workflow_undo` 走撤回事务。`ui/game/generationReceipt.ts` 区分已存草稿、已提交、失败。助手回执的 `changes` 主要列回合、修订和阶段状态。 | 对照 `ui/game/GameScreen.tsx`、`use*Generation.ts`、`workflows/turnCoordinator.ts`、`domain/{travelTime,turnProjection,turnCommit}.ts`。只补算阶段不表示完成旅行。核实正式提交后再报告地点、时区、时钟与账目。取消、部分进展、回执失败、已重放、归属未知和撤回要分别展示，不能按另一标签页的进度报成功。 |
| 实例、请求与操作归属 | `assistant/{session,execution,task}.ts` 结合 `saveId`、`createdAt`、`instance`、回合和草稿版本管理证据、缓存与操作。`services/ai/inspection.ts` 的 `InspectionBasis` 提供本机归属。`assistant/diagnostics/records.ts` 按实例和请求 ID 关联观测。 | 保留助手对 `savePlayerVariables`、撤回及修复请求的取消信号、实例和版本复核，同时保留全球化主库升级、版本选择和快照读取。核对 `repairOf` 与原请求 ID、当前时间线及回执归属。切档、同 ID 覆盖导入、跨库、历史恢复或撤回后不能串用旧请求。日志 `readAt` 是宿主读数，不能充当游戏时间。 |

## 合流后的最小复验顺序

1. 在组合提交重建知识分片和命令目录，运行 `assistant-definitions`、`assistant-schema`、`assistant-task-knowledge` 和 `e2e/assistant-knowledge`。验证检索“本地时间”“夏令时重复”“开局时间待定”“抵达耗时”和“本档世界书”的来源，失效分片明确提示不可用。
2. 用旧国内档、东京待定开局、北京到洛杉矶后重历当地日期的存档，分别做只读查询与授权校时。运行 `assistant-save-tools`、`assistant-variable-actions`、`assistant-story` 和 `e2e/assistant-delegation`。包含 IANA 名称中斜杠与变量路径的区分，提问、假设、转述和计划不得触发写入。
3. 在 V2 与 V3 各一档、正文后切版、正文续写、下游失败恢复和跨库缺快照情况下，复核 `assistant/worldbook/worldbookTools.test.ts`、`assistant-workflow-basis` 与 `global-time-wire`。通过五协议和预设 Mock 出站记录确认实际时间、模块及来源，不以当前设置倒推历史。
4. 在双端用 Mock 跑 `assistant-diagnostics`、`assistant-workflow-actions`、`assistant-session`、`e2e/assistant-{diagnosis,recovery,isolation,actions}` 及 `e2e/global-travel`。覆盖 DST 缺口、回拨、到达事务中断、重复恢复、切档同名实例、刷新与撤回。分别核对正式状态、待处理候选、请求次数、操作回执及隐私遮蔽。

本次静态交集包括 `src/services/ai/clockRepair.ts`、`src/services/ai/runtime.ts`、`src/services/storage/saveRepository.ts`、`src/services/storage/worldbookLibrary.ts`、`src/prompts/composer.ts`、`src/workflows/storyStage.ts` 和游戏页等。路径交集仅用于定位复审范围，未判定能否自动合并。可在仓库中用下列只读命令复核助手基准。

```sh
assistant=6d088b59003cd6ab62f04a41d93909a83ae63685
git merge-base 951907316f87489b61a5a5f553e92c81bf9863de "$assistant"
git diff --name-status 951907316f87489b61a5a5f553e92c81bf9863de..."$assistant"
git grep -nE 'worldClock|timeZone|北京时间|\+08:00|officialIds|workflow_resume|InspectionBasis|variables_edit' "$assistant" -- src/assistant src/workflows src/services/ai
```
