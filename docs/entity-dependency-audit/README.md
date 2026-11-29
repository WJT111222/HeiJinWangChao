# V1.0 变量演算实体依赖专项报告

## 结论与证据范围

故障构建为 `104e9e46b78d5864555ab506ed290d1cf0be92b6`（合并 #269）。检查时远端 `main` 指向相同提交，两者在本链路上没有差异。#269 修过隔离建档后的接触者名单同步，也持久化了隔离实体的引用标记。本次发现的地点归责问题在该合并提交上仍可独立复现。

玩家给出的诊断显示手机 Chrome 使用 DeepSeek 非流式响应。HTTP 200、`finishReason=stop`、`complete=true` 表明传输正常结束，程序在 `variables/simulation` 报 `candidate_conflict/domain_schema/entity_dependency`，随后按程序校验失败停止重试。原始回包、演算前存档和候选命令均未取得。该日志与下述多个触发点相容，无法锁定涉事实体或确认玩家故障的唯一根因。

相关开发线 #270 的检出版本为 `a99d2e4e344706a3539c86e443a3c8ed046c642c`。该分支改变冒险模式建档权限、结构/有效城市规划交接和开局阶段开关，在 `entityCandidate.ts`、`context.ts` 和部分回归资源与本修复相交。其地点归责仍使用旧逻辑。本 PR 从 `main` 独立开发。本地 `git merge-tree` 确认未来合流需处理 `e2e/automatic-settlement.spec.ts`、`src/domain/entityCandidate.ts` 和 `src/prompts/context.ts` 的文本冲突，合流时应同时保留冒险权限及本次地点归责。

## 历史源码与触发点

以下行号固定到故障构建。

| 阶段 | 文件和位置 | 使用的数据与边界 |
| --- | --- | --- |
| 上下文 | `src/prompts/context.ts:152` 的 `contextFor` | 人物阶段使用正式状态。现场阶段用结构已通过的人物候选构造材料，包含同批合规建档及稳定 ID。最终时间和地点仍由现场确定。 |
| 上游交付 | `src/services/ai/compat.ts:28`，`src/services/ai/runtime.ts:274`、`:313` | DeepSeek 的 `stop` 属于合法文本结束。运行时接收规范化文本后交给实体/现场/场外各自的候选解析器。 |
| 隔离与映射 | `src/services/validation/partialOutputs.ts:219`、`:277`、`:286`，`src/executors/variableText/compile.ts:79` | 分解文本命令，用路径 ID、结构化引用和业务原子组建立依赖。映射使用正式版本以及结构通过的人物候选。对已知隔离实体的后续引用立即失败。 |
| 领域模拟 | `src/services/validation/aiOutputs.ts:90`、`:106`，`src/domain/entityCandidate.ts:194`、`:254`，`src/executors/variableText/index.ts:26` | 用最终时钟、主角位置复核结构候选，计算有效命令。隔离后重验其它命令、人物来源和权限。应用到内存副本并核验完整领域状态。 |
| 场外与结算 | `src/domain/turnProjection.ts:27`、`:70`，`src/domain/turnCommit.ts:77`、`:113` | 场外和正式结算重新计算有效投影。依赖已隔离实体的场外事件或任务不能穿透。草稿和有效投影分别保留原始候选及最终结果。 |
| 持久化 | `src/workflows/variableStage.ts:110`、`:140`，`src/services/storage/saveRepository.ts:848`、`:927`，`src/services/storage/idb.ts:10` | 模拟通过后按版本保存候选。正式结算在 IndexedDB 事务中原子写入正式状态、下一草稿、历史记录及提交回执，并等待事务完成。同一请求回执可以重放。 |
| 错误转换 | `src/services/ai/runtime.ts:352`，`src/services/validation/variableDiagnostics.ts:15`，`src/executors/variableText/aggregateDiagnostics.ts:68` | 多个领域失败分支合并为 `candidate_conflict/domain_schema/entity_dependency`，本身无法说明哪一个分支触发。 |

历史构建的 `ENTITY_DEPENDENCY` 入口包括现场原始命令引用已隔离 ID（`partialOutputs.ts:280`）、已编译命令引用或复用隔离实体（`entityCandidate.ts:181`）、任务交接或事件的权限随候选隔离消失（`:134`、`:152`）、地点校验无法唯一归责（`:254`）。普通缺失引用、ID 规则、地点层级成环、越权及修订冲突仍各有独立校验。

## 已证实的程序缺陷

合成用例把三条命令送入人物阶段，人物 `scene` 原先和主角同处 `chongqing`，随后现场候选只有一条独立的主角状态变更。

```text
set npc[scene].locationId = "chongqing"
set npc[scene].locationId = null
set npc[scene].healthText = "精神好"
```

旧逻辑把两条地点写入都算作当前冲突来源，第 254 行按来源不唯一抛出 `ENTITY_DEPENDENCY`。执行顺序下只有后写的 `null` 决定最终地点。该输入证明程序在可以安全隔离一个非法写入时错误拒绝了整批，不足以推定真实玩家收到同样的命令。

修复仅在同一人物的候选来源都是地点写入时，按原执行顺序定位最后一条，并从原始基线重新计算。已有的单来源隔离、涉及建档或明确在场的歧义拒绝、跨阶段隔离依赖、正式场景约束沿用原规则。回归验证地点和健康描述保留，第二条记录为跳过。模型仍须使用稳定 ID、保留正文允许的时钟、在场时填写合法最终地点。提示词仅补充上述程序契约。

## 生命周期与最小证据

| 案例 | 验证结果 |
| --- | --- |
| 合法建档及同批引用 | 新 NPC 可随接触声明建档并追加个人记忆。新组织 ID 可供现场新增经营字段引用。已写入字段仍受阶段权限保护。 |
| 前向、后向引用 | 文本层读前值的人物、物品操作须先有实体。只在最终投影核验的组织关系和地点父链允许合规的前向引用。验证试验保持命令执行的原顺序。 |
| 不存在、ID 不一致 | 地点缺失或把另一 ID 填入路径建档的主体会隔离。NPC 关系使用真实 ID，姓名与别名无写入授权作用。 |
| 非法与合法混合 | 非法接触和越权命令被隔离，合法且独立的命令留存。若现场或场外仍依赖已隔离实体，整阶段失败。 |
| 多层、环与空投影 | 三层地点父链通过，父建档失败向下传播。地点成环被隔离，合法组织互引允许。空回包与全部隔离后空有效投影通过跳过记录区分。 |
| 失败后重跑、刷新 | 测试从 IndexedDB 读取完整正式状态，失败前后深比较相同。保留结构候选和故障阶段，重载零请求，手动继续仅补现场和场外。 |
| 历史状态与幂等 | 测试使用带既有历史的正式存档，并复用旧草稿和提交回执的回归。重试、重复点击和正式事务检查防止重复写入。 |

人物、组织、地点及任务/事件仍使用现有的有限领域命令。代码未引入实体占位、ID 猜测或存档迁移。校验或模拟失败只改变草稿操作状态，不推进已结算回合、世界时间、剧情历史、NPC、记忆、场外演算或世界状态。隔离原因和账目归入原有候选结算记录。

## 结构化诊断

`dependencyReason` 是封闭枚举。已知原始现场命令时记录按原始回包计算、从 1 起算的 `commandIndex`。其它阶段可能只能报告整批原因。UI 和公开反馈均校验枚举，旧报告没有该字段时仍可解析。

```json
{
  "stage": "variables",
  "code": "candidate_conflict",
  "variableStep": "simulation",
  "validationRule": "domain_schema",
  "domainRule": "entity_dependency",
  "dependencyReason": "isolated_reference",
  "commandIndex": 2
}
```

| 诊断值 | 定位信息 |
| --- | --- |
| `isolated_reference` | 结构化引用指向已隔离实体 |
| `isolated_identity` | 命令在目标位置复用了隔离 ID |
| `isolated_actor_permission` | 隔离后失去原有场景、任务执行者或交接权限 |
| `ambiguous_scene_location` | 多条仍有效的人物命令参与地点冲突 |
| `unattributed_scene_location` | 没有候选写入能解释地点不一致，需检查输入基线与投影 |
| `npc_creation_order` | 编译器确认同一 ID 的人物建档文本可映射，但它排在需要读取该人物的命令之后。该诊断不授权建档。 |
| 既有 `missing_person`、`missing_location`、`missing_reference`、`path_identity`、`location_cycle` | 提供缺失、路径身份和层级错误的原有分类。 |

新增诊断无实际实体 ID、原始值、正文、完整推理、存档或凭据。仅在开发环境用合成 fixture 和 Mock 验证。

## 代码范围

- `src/domain/entityCandidate.ts` 与 `entityDependencyError.ts` 修正同字段地点归责，并提供固定的依赖错误原因。
- `src/services/validation/partialOutputs.ts`、`variableDiagnostics.ts`、变量编译与诊断模块传递程序已确认的原因与原始位置，区分缺失 NPC 和有明确后置建档的命令。
- `src/ui/game/RuntimeLogPanel.tsx`、`runtimeLog.ts`、`src/services/feedback/{contract,report}.ts` 接入安全的诊断显示和反馈。
- `prompts/stages/{opening,regular}/{entities,variables}.md` 对齐契约，`prompts/manifest.json` 和 `prompts/sources.lock.json` 记录本次文本变更。
- `e2e/automatic-settlement.spec.ts` 与 Vitest 扩展覆盖地点命令、依赖传播、失败恢复、反馈和提示词来源。

## 验收记录

Node 24.19.0，依赖由锁文件安装。修复前同一专项用例在历史 SHA 上失败，堆栈命中 `entityCandidate.ts:254`。本地定向后的历史隔离、三段依赖与反馈报告为 42 通过。提示词专项为 93 通过。54 组出站对照只变化四个涉事模块的文本及元数据，上下文和其它阶段逐字节一致。复核后更新对应的严格请求摘要，天赋上下文用例 29 通过。

其余结果随 Draft PR 的当前 HEAD 和 Checks 更新。真实供应商、真实玩家原始故障回放、实体手机与全仓浏览器矩阵未包含在本次专项证据中。
