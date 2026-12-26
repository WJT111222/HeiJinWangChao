# Issue #371 第三至第五阶段现状复核

[Issue #371](https://github.com/WJT111222/HeiJinWangChao/issues/371) · [审计基准 bf6616b4](https://github.com/WJT111222/HeiJinWangChao/tree/bf6616b485c2dc80fec48b6ead4672a9063bf7c3) · [返回实施路线图](../10-implementation-roadmap.md)

本页只更新规划依据。源码行数含空行、注释和导入，按 Git 跟踪的基准文件逐行统计。工程观察取自本次 `npm run check` 日志，历史浏览器结果另查 GitHub 已有作业。没有派发浏览器任务、改门禁或修改旧版文档。

## 三、流水线与核心编排

| 对象 | 实测行数 | 结论与依据 |
|---|---:|---|
| [SaveRepository](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/services/storage/saveRepository.ts#L1190-L1327) | 1,573 | **仍然适用**。数据库升级 315–403、撤回 755–802、备份导出及覆盖 985–1140、结算和回执 1190–1327、草稿 1502–1552 仍在同一文件。比较算法已在 `snapshotComparison.ts`。后续按事务边界审查，保留仓库入口的并发、幂等与回滚验收。 |
| [AiClient](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/services/ai/client.ts#L407-L545) 与 [runtime](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/services/ai/runtime.ts#L159-L263) | 993 / 556 | **仍然适用**。客户端处理取消与超时 148–189、探测及发送 490–545、响应读取 556–778、故障诊断与清理 827–920。运行时处理选择与续写 81–157、组装与发送 159–263、恢复和候选解析 307 起。SSE 读取、酒馆、独立文学会话已有单独模块，拆分前应先固定调用顺序和观察结果。 |
| [TurnCoordinator](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/workflows/turnCoordinator.ts#L97-L135) | 295 | **部分完成，重新评估范围**。100、133 行保留会话与浏览器锁，200–276 行编排阶段与重试，277–293 行返回草稿并释放会话。锁外正式提交已在 [automaticTurn.ts:5–17](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/workflows/automaticTurn.ts#L5-L17) 独立执行。后续重点是调度、取消与失败恢复的职责，不能假定协调器仍在锁内提交。 |
| [GameScreen](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/ui/game/GameScreen.tsx#L322-L352) | 1,675 | **仍然适用**。已有 `useTurnGeneration.ts:60–130`，页面仍消费开局一次性授权、安排结算后的记忆和图像工作、恢复焦点、手动提交并决定是否启动下一次生成，见 322–352、426–466、555–572、843–857 行。 |
| [App](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/app/App.tsx#L479-L495) 与 [PromptInspector](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/ui/settings/PromptInspector.tsx#L385-L475) | 906 / 1,178 | **部分完成，仍然适用**。设置合并函数已在 `src/ui/settings/model.ts:141`，但跨标签同步、读最新值后合并并写回仍在 App 164–172、479–484 行。`src/prompts/preview.ts:87` 已提供预览构造，检查器仍持有界面状态 207–257、异步刷新 393、方案导出 466–475。 |
| 三个页面组件直接测试 | 0 个直接导入命中 | **仍然适用**。扫描 `src/tests/`、散落的 `*.test.ts(x)` 与 `e2e/` 中 TS/TSX 的静态、动态导入和组件路径。`src/tests/assistant-questions.ts:72` 与 `ci-architecture.test.ts:142` 是路径样本，`e2e/helpers/gameReader.ts:7` 等待资源响应。`appearance-settings.test.ts:43–58`、`prompt-inspector.test.ts:150,238–242`、`automatic-turn.test.ts:214–238` 已有对应模块测试，不能替代组件交互和生命周期断言。 |

## 四、结构清理

### 模板比较仍适用，四阶段常量需扩大复核范围

以 `git ls-files src` 为输入，选 TS 和 TSX，排除 `src/tests/` 与其他 `*.test.*`、`*.spec.*`，共 734 个文件。用 TypeScript 语法树逐个统计严格等于或不等于表达式，左值以独立标识符 `templateId` 结束。共 **33 处、20 个文件**。28 处比较字面值，其中灵偶 `doll` 17、`red` 4、`clown` 3、`custom` 4。另 5 处比较两个 ID，包含当前选择、身份一致性与模块匹配，不能一律改成按能力查询。

| `src/` 相对路径与行号 | 小计 |
|---|---:|
| `domain/commands.ts:292`、`domain/playMode.ts:32`、`domain/sceneTransitions.ts:13` | 3 |
| `domain/systemFlow/` 下的 `autonomous.ts:15,36,74,75`、`rules.ts:195`、`publicity.ts:13`、`doll.ts:9,15`、`dollCommands.ts:15,46,126` | 11 |
| `prompts/context.ts:245,312`、`prompts/selection.ts:30`、`prompts/systemFlow.ts:22,42` | 5 |
| `services/ai/creationCompletion.ts:99`、`services/ai/systemCreationCompletion.ts:45,48,71` | 4 |
| `ui/creation/CreationSystemPicker.tsx:26,33,40`、`CreationWizard.tsx:325`、`SystemStatEditor.tsx:6`、`ui/game/SystemFlowPanel.tsx:71,132` | 7 |
| `workflows/blackbook.ts:14`、`groupChat.ts:178`、`phoneChat.ts:67` | 3 |

同一范围内，数组表达式恰含 `story → entities → variables → world` 四个字符串且同序的共有 **7 处**。原有五处在 `src/domain/drafts.ts:67`、`src/prompts/manifest.ts:226`、`src/prompts/preview.ts:20`、`src/services/feedback/report.ts:27`、`src/ui/game/useTurnGeneration.ts:92`。另两处是 [助手恢复工具](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/assistant/actions/workflow.ts#L12-L13) 与 [工作流依据](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/assistant/workflowBasis.ts#L16-L28)。[workflowStages](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/domain/drafts.ts#L38-L39) 本身使用展开表达式，不计入这 7 处。后续须区分枚举校验、成员判断、展示和实际执行顺序，尤其是助手工具 Schema 与候选依据的兼容。

### 构建警告需按现状重新评估

本次工程检查通过。仅统计生产构建末段，重复出现的配置提示按文件和行号去重。

- **无扩展名导入共 6 处，涉及 2 个文件**。[vite.config.ts:1–7](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/vite.config.ts#L1-L7) 的第 1、2、5、6、7 行，以及 [scripts/assistantKnowledge.ts:3](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/scripts/assistantKnowledge.ts#L3)。这是未来原生配置加载器的兼容提示。
- **压缩后超过 500 kB 的 JS 分块共 6 个**。按构建输出的 minified 大小，忽略散列文件名后缀，分别为 `literature` 573.42、`injection` 581.97、`main` 637.52、`peinture-1118` 783.49、`v0.86-2` 989.73、`peinture-1203` 1,944.02 kB。这里未按 gzip 大小计，也没有将这些分块全部视为首屏流量。
- 另有 1 条 `INEFFECTIVE_DYNAMIC_IMPORT`。[mainWorldview.ts:47](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/services/worldbook/mainWorldview.ts#L47) 动态导入 `prompts/manifest.ts`，同时存在 [静态引用](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/assistant/actions/writing.ts#L19)。后续应先查实际加载关系，再评估分块收益。

## 五、工程与文档

### 八分片已有结构化结果，单一机器摘要仍待补齐

**已完成的部分。** [全量工作流](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/.github/workflows/full-regression.yml#L115-L173) 分八片各上传一份 `shard-result-N.json`。[full-gate](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/.github/workflows/full-regression.yml#L402-L452) 收集结果，[ci-gate.mjs:497–546](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/scripts/ci-gate.mjs#L497-L546) 汇总分片和失败清单，625–628 行输出到日志和 GitHub Step Summary。普通 PR 的 [CI 汇总](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/.github/workflows/ci.yml#L668-L742) 与全量工作流分开。

**仍然适用的部分。** [分片解析器](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/scripts/ci-prepare-tier3.mjs#L224-L279) 识别通过、失败、跳过等行，返回 `passedCount`、`failedCount`、`failedTests` 和人读 `counts`，跳过数仅在文字中。未见汇总端上传一份包含三类独立数值及明细的机器可读总表。

**门禁现状需重新评估。** `continue-on-error` 仅在非 release 的八分片测试步骤启用。`release` 阻断失败分片，`daily` 和 `diagnostic` 可将确有记录的用例失败列为非阻断告警。缺分片、环境错误或作业取消仍阻断，见 [ci-gate.mjs:347–449](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/scripts/ci-gate.mjs#L347-L449) 和 `src/tests/ci-architecture.test.ts:771–884`。作业或分片整体跳过与单项用例跳过是不同口径。这里只记录仓库规则，不推断 GitHub 的分支保护配置，也不建议借汇总工作改变现有判定。

### 备份说明仍需补全

- **小黑书缓存。** [bookCache.ts:5–12](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/services/storage/bookCache.ts#L5-L12) 和 49–111 行将本地帖子与点赞存在 `phoneBookPosts`。它不在 `saveRepository.ts:215–225` 的八类确认快照中。[覆盖导入](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/services/storage/saveRepository.ts#L1092-L1135) 在写事务中复核，1122 行调用 [deleteRecords](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/services/storage/saveRepository.ts#L240-L250) 删除该存档的缓存范围，后续未从备份恢复该表。`docs/refactor-final-audit.md:354` 已有审计提示，常规备份说明仍需明确成功覆盖会重置这部分缓存及点赞。
- **保守比较。** [snapshotComparison.ts:25–79](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/services/storage/snapshotComparison.ts#L25-L79) 对未特别支持的原型仅接受相同引用，对当前路径的循环引用返回不相同，已完成分支上的共享子对象可以再次比较。导入复核不一致时保留本机数据并返回 `IMPORT_CONFLICT`。`docs/refactor-final-audit.md:353` 已有技术说明，`CHANGELOG.md:205` 和 `docs/releases/v1.3.0.md:33` 已提到循环引用，未知原型与循环引用的区别仍需在备份说明中讲清楚。

### V1.3.0 发布记录仍停留在早期复审

[发布说明第 48 行](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/docs/releases/v1.3.0.md#L48) 仍列出待复审失败。[#368](https://github.com/WJT111222/HeiJinWangChao/pull/368) 已合并。复核 [#367](https://github.com/WJT111222/HeiJinWangChao/pull/367) 的候选与合并结果时，分别读取了三次历史运行的八份 Playwright 分片日志，只取各分片最终统计，未重复计算 warning 行。

| 已有运行 | 范围 | 通过 / 失败 / 跳过 |
|---|---|---:|
| [候选 e3fe66ca](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48535969265) | 全量，[第 6 片移动抽屉用例失败](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48535969265/job/149115326871) | 2,252 / 1 / 307 |
| [同一候选定向复验](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48543319278) | 限手机 `mobile-main-batch1.spec.ts` | 17 / 0 / 2 |
| [合并提交 627c8c98](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48547316065) | 全量 | 2,253 / 0 / 307 |

候选和合并提交的 Git tree 均为 `3ca72a1c79928d5eee0407e0bc40ae2ccfc4af61`。当时的 [CI 配置](https://github.com/WJT111222/HeiJinWangChao/blob/e3fe66ca37b2c001aff331d188bd39dd3d5a467c/.github/workflows/ci.yml#L155) 允许测试步骤失败后继续。将来补文档时，建议保留初次失败及定向复验，再引用相同代码树主线全量零失败的最终结果。以上属于 V1.3.0 历史取证，不计入本次审计分支测试。
