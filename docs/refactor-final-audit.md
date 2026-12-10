# 黑金王朝 · 第一轮重构收官验收与全项目工程审计

**审计结论（2026 年 12 月 9 日）。九项重构均已合入，第一轮未达到完整验收标准。** 本轮锁定 `main` 的 `70bae25d13ce60efec0bb50e11fb95c033a79fe4`。同提交 Node 24 工程检查与提示词专项通过，完整 Mock 请求及缓存前缀逐字节一致。完整双端 E2E 首次执行 **2,163 通过、21 失败、306 跳过、0 未执行**。生产构建的历史数据库专项因锁定浏览器安装受阻，Chromium 与 WebKit 合计 **96 次断言未执行**。

- **可关闭的验收项。** 312 个 Vitest 文件、7205 项测试，提示词专项 134 项，均全部通过。当前 24 份提示词记录含 72 次实际 Mock POST 和 6 组缓存前缀，均与固定基线等价。核心关卡在同一轮双端全量中 78/78，流式与文学专项 98/98，`1118 held-finish` 2/2。原审计反复失败的 31 项本轮首次全量均通过。
- **验收阻塞。** 全量首跑失败逐项保留，已确认的过时期望和两项同提交表现波动见证据附录。历史升级缺少本轮 Chromium 与 WebKit 的生产构建结果。两类证据分别处理，旧 CI 记录和定向复跑成绩继续独立保留。 [浏览器证据](refactor-final-audit-e2e.md)
- **维护收益与剩余压力。** 档案元数据、阶段展示顺序、组织域、错误码和主势力规则均减少维护源，纯比较及诊断边界可独立验收。生产代码 70,207 → 74,679 行，超 300 行 React 组件仍有 12 个，超 80 行函数 119 → 124 个。九项各自生产差分合计净增 133 行，整体规模同时受同期功能与独立修复影响。

## 基线与合并核对

初始体检固定在主势力功能合并点 `ed720eb9507e5f61b0ebda8bb90487b9b0eb958f`。体检文档随后由 #310 合并，合并提交 `4d52e9def45d6b81a781ad5f5a86d34dc0254a0c` 是第一项重构的直接主线父提交。通过 `git ls-remote origin refs/heads/main` 和 `git log --first-parent` 核对，远端 `main` 的审计基线为 `70bae25d13ce60efec0bb50e11fb95c033a79fe4`，对应第九项 #353。原体检至本轮基线有 41 个主线提交，包含九项重构和同期独立功能、修复、发布及测试治理。下列历史结果均标明原 PR，本轮实测结果见后续验收章节。 [初始体检](refactor-audit.md) · [初始体检基线](https://github.com/WJT111222/HeiJinWangChao/commit/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f) · [#310](https://github.com/WJT111222/HeiJinWangChao/pull/310) · [最终基线](https://github.com/WJT111222/HeiJinWangChao/commit/70bae25d13ce60efec0bb50e11fb95c033a79fe4)

### 九项重构及历史等价证据

| 项目、合并提交 | 原问题、实施与维护收益 | 历史行为证据及剩余范围 |
| --- | --- | --- |
| 1. 面板标题与印章 [#311](https://github.com/WJT111222/HeiJinWangChao/pull/311) · [`fce8339d`](https://github.com/WJT111222/HeiJinWangChao/commit/fce8339d5f6a6310e2cce3c8244e88f8f96d556d) | `src/ui/game/GameScreen.tsx` 的导航、桌面标题、手机弹层各维护印章。`src/ui/panels/archivePanelHeadings.ts` 集中 11 个面板的元数据，桌面人物副标题仍读取当前主角姓名。 | 重构前后双端同组 12 项通过、2 项按手机适用范围跳过，覆盖 9 个目录入口、11 个面板以及两个存档的人物姓名。人物档案桌面「档」、手机「人」。`GameScreen` 仍承载面板状态和焦点管理。 |
| 2. 回合变化的只读比较 [#317](https://github.com/WJT111222/HeiJinWangChao/pull/317) · [`9a6094ec`](https://github.com/WJT111222/HeiJinWangChao/commit/9a6094ec32cd27e75e49899124fc3c790f61b615) | `src/ui/game/turnChanges.ts` 展开 `added` 的多重集计数，提取 `appendInventoryChanges`、`appendOrganizationChanges`，保留 `diffTurn` 接口与玩家视图投影。库存、组织各有独立的比较入口。 | 父提交六组完整夹具锁定字段、行序、首条详情、空组和输入不变。原 PR 单测 18 项、双端适用 24 项通过，另有 12 项沿用手机限定。其他差分组仍集中于 `diffTurn`。[历史 CI](https://github.com/WJT111222/HeiJinWangChao/actions/runs/47504975408) |
| 3. 四阶段顺序与开关读取 [#318](https://github.com/WJT111222/HeiJinWangChao/pull/318) · [`6b8888eb`](https://github.com/WJT111222/HeiJinWangChao/commit/6b8888eb469845fe26fe2f239a11f60942428bdc) | 从 `src/domain/drafts.ts` 的 `candidateStages` 派生 `workflowStages`，替换 `GameScreen.tsx`、`StageResponsesPanel.tsx` 四份手写顺序，候选开关复用 `stageSwitch`。 | 跨标签关闭场外的既有回合仍走草稿开关，空闲后应用新设置，正文恒开启。固定首次失败定位、原文顺序和四阶段各一次 Mock 请求。原 PR 60 项单测、24 项双端专项通过，设置写入保持原有入口。[历史 CI](https://github.com/WJT111222/HeiJinWangChao/actions/runs/47508229940) |
| 4. 组织域映射 [#339](https://github.com/WJT111222/HeiJinWangChao/pull/339) · [`77e79a8b`](https://github.com/WJT111222/HeiJinWangChao/commit/77e79a8bfe11ada477b4320e0d35b744ce970642) | `src/prompts/organizationDomains.ts` 统一四类的类型到域名映射。`worldDomains.ts`、`variableDomains.ts` 保留各自的模式、正式组织和候选组织处理，域顺序仍由 manifest 决定。 | 父提交同矩阵覆盖 52 个选择场景、四类 World 权限、72 个四协议 Mock 调用及前缀三种投影。比较了完整请求、理由、顺序和去重。供应商实际缓存命中率未测。历史扩展浏览器专项另有 5 个可在未改代码父提交复现的测试断言，由 #341 独立调整。[原始基线治理](prompt-request-baseline.md) · [历史 CI](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48028529520) |
| 5. 共同错误码 [#342](https://github.com/WJT111222/HeiJinWangChao/pull/342) · [`08d6d516`](https://github.com/WJT111222/HeiJinWangChao/commit/08d6d5165a3759a1196784e34298c3fc778c2f89) | `src/services/ai/errors.ts` 提供 13 个共享码给 `src/workflows/stageRetry.ts` 和 `src/services/ai/failureDiagnostic.ts`。`cancelled`、`model_list_format`、`model_list_pagination` 仍只加入原重试排除集合。 | 同步 #343 后生产补丁仍为原 3 文件、增加 14 行删除 12 行。父提交与同步提交同组 57 项锁定等待、停止原因、恢复和请求次数。双端 16 项专项固定 `story → story → variables → world`。重试及诊断优先级仍由各自的模块负责。[历史 CI](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48059519803) |
| 6. 备份比较纯函数 [#344](https://github.com/WJT111222/HeiJinWangChao/pull/344) · [`c9b83ba4`](https://github.com/WJT111222/HeiJinWangChao/commit/c9b83ba4e2cbbdfdbb3045d0c7d3007549385b68) | `src/services/storage/snapshotComparison.ts` 接管 `sameValue`、`sameSnapshot` 及必要的集合元数据。`saveRepository.ts` 继续在原事务和锁位置调用。 | 父提交和重构各通过 39 项公开行为测试，拆分后另有 14 项纯比较测试。覆盖 `saves`、`drafts`、`turnReceipts`、`turnUndo`、`saveControls`、`oracleNotes`、`imageVersions`、`theaters`。重构记录的空槽及循环缺陷由 #346 独立修复，存储事务主体仍在仓库类中。[历史 CI](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48066960476) |
| 7. World 诊断字段定位 [#348](https://github.com/WJT111222/HeiJinWangChao/pull/348) · [`37f3f346`](https://github.com/WJT111222/HeiJinWangChao/commit/37f3f346934e9894d9d5989fc177247611d863db) | 从 `src/services/validation/worldOutput.ts` 提取 `worldDiagnosticFields.ts`。完整记录的 `changedRecordField` 按字段名排序取首个变化位置，任务和事件场景冲突各保留原有遍历优先级。 | 任务、事件分步提取，各通过同组 21 项及 25 份快照。实际单次 Mock POST 完整保留原全局索引 1、4 的隔离、接受 3 项、过滤 1 项、延后 1 项，世界状态与结算、撤回对照一致。权限、依赖排序和校验顺序仍由原校验器负责。[历史 CI](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48079635576) |
| 8. 模型响应只读观察 [#349](https://github.com/WJT111222/HeiJinWangChao/pull/349) · [`e4341967`](https://github.com/WJT111222/HeiJinWangChao/commit/e43419671d69089ad60a6f5edaf7e33481650a7a) | `src/services/ai/client.ts` 复用 `responseContent.ts` 的公开正文及原生推理读取，按 JSON、SSE 路径分步提取。原始帧读取仍按回调惰性执行，Memory 意外 SSE 留在独立拒绝路径。 | 父提交先用 90 项测试和 82 份快照固定回调序列、取消、尾帧和诊断，四协议请求与缓存前缀逐字节等价。双端专项 96/98，缺项 `1118 held-finish` 在未改代码父提交同样失败。跨标签第三轮锁定 Chromium 实测 4/4。尾帧与敏感诊断后由 #351、#352 独立修复。[历史流式 CI](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48085814390) · [历史跨标签 CI](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48085819859/job/147570794603) |
| 9. 主势力提示词维护来源 [#353](https://github.com/WJT111222/HeiJinWangChao/pull/353) · [`70bae25d`](https://github.com/WJT111222/HeiJinWangChao/commit/70bae25d13ce60efec0bb50e11fb95c033a79fe4) | `scripts/prompt-fragments/faction-rule.md` 成为独立开发源，`scripts/sync-faction-prompt.mjs` 通过现有文句定位并先验四份目标。检查只读，生成显式执行。运行时仍按既有四个模块独立读取和接受玩家覆盖。 | 父提交 35 项基线覆盖全部 16 个组织组合及单项、多项覆盖和恢复默认，锁定 Chromium 双端实际导入、导出及恢复默认 4/4。四份成品、manifest、来源锁及基线没有文件差异，四类同轮时按黑帮、官方、民间、企业顺序分别发布 `system` 消息，共四次共享规则。保留提示词原有体积和 Token 成本，验收限于固定输入及 Mock 请求。[维护说明](../DEVELOPMENT.md) · [历史 CI](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48198182902) |

### 额外工程治理及同期有意变更

| 合并记录 | 结果和行为范围 |
| --- | --- |
| 全量 E2E 稳定性 [#314](https://github.com/WJT111222/HeiJinWangChao/pull/314) · [`851c5aa5`](https://github.com/WJT111222/HeiJinWangChao/commit/851c5aa55f03ad833b85c26f81de4130bfb3f8da) | 复核原体检 31 个重复失败身份，最新当时主线复现其中 28 个。修正预览任务等待入口、跨标签 Web Lock 与 IndexedDB 条件、截图和动画等待以及已经过期的尺寸或夹具期望。独立修复样式可读性。分支历史核心结果 44/44，另存首次超时以及独立复跑记录。工作流全量步骤仍带 `continue-on-error`。 |
| 历史浏览器断言 [#341](https://github.com/WJT111222/HeiJinWangChao/pull/341) · [`5d321ad5`](https://github.com/WJT111222/HeiJinWangChao/commit/5d321ad5b4c2ebadf489f2b5ec243297485d3edc) | 以未改的主线复现 5 项后，精确更新 `e2e/disabled-stage-turns.spec.ts` 补出生年 1984/1985 与 `e2e/world-handoff.spec.ts` 的 V10 至 V14 提示。两类变化均来自已合并的 #324，原存档、错误状态及请求断言保留。该 PR 历史定向 5/5。 [#324](https://github.com/WJT111222/HeiJinWangChao/pull/324) |
| 提示词请求基线 [#343](https://github.com/WJT111222/HeiJinWangChao/pull/343) · [`363d1815`](https://github.com/WJT111222/HeiJinWangChao/commit/363d18153f166f271ab45a0e20faef013e2a9955) | 未改的 `77e79a8b` 上组织域 8 项通过、4 项完整请求失败。重放逐项确认由已批准的 #338 附近事件和 #340 原生节奏及普通 World 规则导致。#338 改变 9 份请求和 3 组前缀，#340 再改变 4 份请求和 2 组前缀，域选择、模块顺序与 Claude 标记保持一致。组织域选择与现用完整请求各自持续校验，#339 原始证据压缩文件 SHA-256 `05281b68faf8e814bfe296be380af14f08554fc86dd12f89ce3a64875958d33f` 在 #343 与最终基线一致。 [四项逐字节归因](prompt-request-baseline.md#此次迁移的验证记录) · [#338](https://github.com/WJT111222/HeiJinWangChao/pull/338) · [#340](https://github.com/WJT111222/HeiJinWangChao/pull/340) |
| 快照安全 [#346](https://github.com/WJT111222/HeiJinWangChao/pull/346) · [`51b9938c`](https://github.com/WJT111222/HeiJinWangChao/commit/51b9938c3ffacf9989e98296aedf80f6592f48bb) | `snapshotComparison.ts` 对数组自有索引双向检查，独立克隆的循环安全拒绝，普通共享子对象仍可比较。旧生产逻辑对新安全断言为 52 通过、12 失败，修复后 64/64；冲突拒绝仍保护全部原始记录。历史升级锁定 Chromium、WebKit 各 28 项及各 20 项复验通过。 [原复现 #345](https://github.com/WJT111222/HeiJinWangChao/issues/345) · [历史 CI](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48074393818) |
| 文学尾帧 [#351](https://github.com/WJT111222/HeiJinWangChao/pull/351) · [`5a14f395`](https://github.com/WJT111222/HeiJinWangChao/commit/5a14f3950f5f172fb31117426d4c093080c4e1c4) | 合法文学工具交付进入尾帧后使用原 3 秒静默时限，整次请求上限、取消及尾帧完整性校验继续生效。锁定 Chromium 的 `1118 held-finish` 双端由旧行为 2 次 Mock POST、无回执改为各 1 次并实际结算，修复历史专项 98/98。 [历史 CI](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48102030290) |
| 全阶段诊断安全 [#352](https://github.com/WJT111222/HeiJinWangChao/pull/352) · [`a3e87690`](https://github.com/WJT111222/HeiJinWangChao/commit/a3e87690106274e9fc6854f4b8301d5395e20a8c) | `src/services/ai/diagnosticSource.ts`、`responseContent.ts` 等集中公开字段筛选，在样本截取前使用实际请求快照及已知凭据脱敏，含正文标签、World 片段、工具参数和反馈。复审旧实现公开入口 38 失败、16 通过，凭据轮换双端旧样本各有泄露，修复后定向 185 项通过、7 项既有端别跳过。用 Mock 验证了错误分类、一次请求以及预览和实际反馈序列化一致。 [旧行为复现](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48191280981) · [修复历史 CI](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48192994165) |

`git log --first-parent -- src/tests/fixtures/prompt-request-baseline.json.br` 显示现用基线由 #343 引入，之后只由独立功能 #347 的阶段 Role 提示词更新。#347 修改六份开局与普通阶段模板及相关元数据，随产品变更复核固定请求。最终 #353 比较的是自己的主线父提交、最终结果与更新后的现用基线。原审计提交到本轮结束之间还增加了生日年龄、预设、附近事件等功能，因此项目总规模、成品提示词以及产品行为的前后差异需要逐项归因。同一输入和配置下的行为等价证据按各 PR 的父提交归属；运行速度、生成质量、供应商缓存命中率与实际 Token 消耗没有线上测量。 [#347](https://github.com/WJT111222/HeiJinWangChao/pull/347) · [对应合并提交](https://github.com/WJT111222/HeiJinWangChao/commit/edd15a5dc9c3db95a07e90752ba3507fae5c5ebc)

## 全量工程检查

在独立工作树检出 `70bae25d13ce60efec0bb50e11fb95c033a79fe4`，开始验收前 `git status --porcelain` 为空。使用 `.nvmrc` 指定的 Node 24，实测版本 `24.19.0`，npm `11.9.0`。本地使用锁文件安装，GitHub Actions 也在同一个 SHA 用 Node 24 和 `npm ci` 执行。模型测试使用 Mock transport，存档测试使用独立数据库与虚拟记录，反馈外发由测试拦截。

| 命令 | 本轮实际结果 | 证据 |
| --- | --- | --- |
| `npm ci` | 退出码 0，按锁文件安装 162 个依赖包。 | [锁文件](../package-lock.json) |
| `npm run check` | 退出码 0。Vitest **312 个文件，7205 通过，0 失败，0 跳过**。文件名检查、ESLint、主势力同步、预算、命令目录、TypeScript `tsc --noEmit` 和 Vite 生产构建均完成。 | [脚本](../package.json) · [同 SHA 桌面工程 CI](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203468253/job/147961386871) · [同 SHA 手机工程 CI](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203473671/job/147961407331) |
| `npm run prompts:check` | **6 个文件，134 通过，0 失败，0 跳过**。检查文件、manifest、来源锁、主势力同步、完整请求和提示词查看器。 | [完整性测试](../src/tests/prompts.test.ts) · [运行时选取测试](../src/tests/prompt-runtime.test.ts) |
| `npm run prompts:faction:check` | 退出码 0。四份主势力组织提示词已经同步，无成品改写。 | [同步工具](../scripts/sync-faction-prompt.mjs) |
| `npm run catalog:check` | 退出码 0。World 与 Variables 展示目录匹配当前运行时 Schema。 | [命令目录检查](../scripts/refresh-command-catalog.mjs) |
| `npm run prompts:budget` | 退出码 0。Variables 相关三段专属规则的硬阈值为 60,000 字符。13 个场景产生「三段专属字数差异超过 20%」非阻断警告，保留为维护指标。 | [Variables 预算检查](../scripts/measure-variable-prompts.mjs#L51) · [系统流程预算测量](../scripts/measure-system-flow.mjs) |
| `git diff --check` | 基线工作树及审计文档补丁均通过。 | [本轮固定提交](https://github.com/WJT111222/HeiJinWangChao/commit/70bae25d13ce60efec0bb50e11fb95c033a79fe4) |

构建仍报告三个 Vite 未来原生配置加载器的无扩展名导入警告，以及大于 500 kB 的分块。当前构建成功。文档没有采用构建用时或测试数量推断运行性能、模型生成质量及测试覆盖率。

## 提示词完整请求与缓存前缀

按 [完整请求基线治理](prompt-request-baseline.md) 在 Node 24 执行 `TZ=UTC npm run prompts:baseline:capture -- /tmp/refactor-final-70bae25d-requests.json.br`。使用固定时间 `2026-10-18T00:00:00.000Z`、固定 UUID 和既有开局／普通探索与冒险场景。将新捕获文件和仓库当前固定文件分别解压为 Buffer 后直接以 `Buffer.equals` 比较，两者 **31,891,513 个 UTF-8 字节全部一致**。两份压缩文件也逐字节一致，共 507,413 字节。解压内容的 SHA-256 为 `354dbdbb1e2f7e1543944624178fd4a5604b0a01ca965c3fce2d3aaab092a334`，用于索引可复核结果。过程未写入任何固定基线。 [捕获脚本](../scripts/capture-prompt-request-baseline.mjs) · [场景、时钟、请求及缓存字段](../src/tests/fixtures/promptRequestScenarios.ts) · [当前固定基线](../src/tests/fixtures/prompt-request-baseline.json.br)

**24 条记录**由 18 条请求记录和 6 组相邻回合缓存前缀构成。每条请求记录包含四协议实际 Mock POST，共 **72 次**。比较覆盖组织域和理由、角色、模块及顺序、完整 messages、实际请求 URL、方法、头与序列化正文、Claude 缓存标记，以及相邻回合的消息、请求体与协议缓存投影。6 组前缀各含 4 协议，合计 24 个前缀投影。此轮未请求在线供应商，无供应商缓存命中率实测。

普通探索四类同时存在时，第 2、3 回合的 Variables 在 OpenAI、DeepSeek、Claude 和 Gemini 上均实测按黑帮（551）、官方（561）、民间（571）、企业（581）插入四条 `system` 模块记录。两回合每协议的完整 messages 和实际出站正文均包含 **4 次**共享规则。Claude 两回合各有三个 `ephemeral` 标记，位置为 `/system/0/cache_control`、`/system/1/cache_control`、`/messages/0/content/0/cache_control`。 [组织域测试](../src/tests/organization-domains.test.ts) · [固定请求断言](../src/tests/prompt-request-baseline.test.ts) · [缓存测量断言](../src/tests/prompt-cache-measurement.test.ts)

直接读取 #353 的主线父提交 `a3e87690106274e9fc6854f4b8301d5395e20a8c` 和 `70bae25d` Git blob，以下各成品的 Buffer 完全相等，UTF-8 和末尾 LF 一致。

| 原运行时模块文件 | 字节数 | SHA-256 |
| --- | ---: | --- |
| [org_business/update.md](../prompts/variableGroups/org_business/update.md) | 1,609 | `6104f93905f5b28b02e740680686c7b37507e0c2fee459fee94baee5f1148b9b` |
| [org_civil/update.md](../prompts/variableGroups/org_civil/update.md) | 1,602 | `59f3950c77444876d376d68de16c73e3adbad163c71db6b26dde946d8151b403` |
| [org_gang/update.md](../prompts/variableGroups/org_gang/update.md) | 1,606 | `f9e348ea7762981a95785969d253e3a5a7152f6126dc3419d4846e126e53b0ba` |
| [org_government/update.md](../prompts/variableGroups/org_government/update.md) | 1,620 | `8319a33cfedd457d5bcf16fe0eda62527f4c6160600c4625d854e2b97ea67299` |

同一父提交差分中，manifest 的 91,549 字节及来源锁的 154,201 字节各自完全相等。当前运行时仍读取四个原模块 ID 和路径，开发共享源位于扫描范围之外。当前 Vitest 全量和提示词专项通过了模块独立覆盖、组织组合、恢复默认、开发工具幂等、缺失或歧义位置失败且不部分更新等既有断言。 [共享维护片段](../scripts/prompt-fragments/faction-rule.md) · [主势力字节与覆盖断言](../src/tests/faction-prompt-baseline.test.ts) · [玩家覆盖](../src/tests/prompt-overrides.test.ts) · [生成工具专项](../src/tests/faction-prompt-sync.test.ts)

预算脚本本轮输出 39 条阶段测量和 48 条系统流模板测量。最大的三段专属值为冒险开局带组织的 Variables，59,912 字符，距离 60,000 字符硬阈值 88。数量为脚本统计的字符；其中 Token 是估算值，无实际费用测量。 [预算脚本](../scripts/measure-variable-prompts.mjs#L44)

## 完整桌面与手机浏览器 E2E

`npm run test:e2e -- --list` 枚举了 **187 个 spec、2,490 项**，desktop 和 mobile 各 1,245 项，均包含全部 187 个 spec。随后用仓库现有自动测试工作流，在 desktop 与 mobile 各执行 4 个分片。每个项目的 `--list --shard=i/4` 分别枚举 312、311、311 和 311 项。以项目、spec、行列号及完整名称核对，两端八片的用例多重集与全量枚举完全相等，2,490 个身份均唯一。两次工作流均检出 `70bae25d13ce60efec0bb50e11fb95c033a79fe4`，用 Playwright 1.64.1 锁定 Chromium 1248、两个 worker 和既有零重试，未排除任何 spec，测试断言及超时未改。 [桌面四分片](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203468253) · [手机四分片](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203473671) · [Playwright 配置](../playwright.config.ts)

下面以每个测试步骤中的 Playwright 输出统计。作业总状态受 `continue-on-error: true` 影响，仅用于查找日志和产物。首次失败保留原断言、trace、截图或页面快照；GitHub Actions 产物按项目现有保留期保存。 [工作流的测试步骤](../.github/workflows/ci.yml#L150)

| 项目 | 枚举 | 通过 | 失败 | 跳过 | 未执行 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 桌面 | 1,245 | 1108 | 10 | 127 | 0 |
| 手机 | 1,245 | 1055 | 11 | 179 | 0 |
| **合计** | **2,490** | **2,163** | **21** | **306** | **0** |

| 端别与分片 | 枚举 | 通过 | 失败 | 跳过 | 未执行 | 证据 |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| 桌面 1/4 | 312 | 306 | 2 | 4 | 0 | [作业日志](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203468253/job/147961387323) · [失败产物](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203468253/artifacts/16238831496) |
| 桌面 2/4 | 311 | 189 | 1 | 121 | 0 | [作业日志](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203468253/job/147961387698) · [失败产物](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203468253/artifacts/16237861835) |
| 桌面 3/4 | 311 | 307 | 3 | 1 | 0 | [作业日志](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203468253/job/147961387612) · [失败产物](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203468253/artifacts/16239487946) |
| 桌面 4/4 | 311 | 306 | 4 | 1 | 0 | [作业日志](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203468253/job/147961387716) · [失败产物](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203468253/artifacts/16237599412) |
| 手机 1/4 | 312 | 248 | 1 | 63 | 0 | [作业日志](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203473671/job/147961407773) · [失败产物](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203473671/artifacts/16238826026) |
| 手机 2/4 | 311 | 276 | 3 | 32 | 0 | [作业日志](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203473671/job/147961407845) · [失败产物](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203473671/artifacts/16238541141) |
| 手机 3/4 | 311 | 296 | 2 | 13 | 0 | [作业日志](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203473671/job/147961407833) · [失败产物](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203473671/artifacts/16238906613) |
| 手机 4/4 | 311 | 235 | 5 | 71 | 0 | [作业日志](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203473671/job/147961407874) · [失败产物](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203473671/artifacts/16238031019) |

各分片的枚举数等于通过、失败、跳过与未执行之和。现有端别及像素对照条件的静态身份逐分片复算，详细名单见 [浏览器证据](refactor-final-audit-e2e.md)。

核心关卡用 `npm run test:e2e:core -- --list` 枚举 25 个 spec 的 78 项，两端各 39。逐一按端别、路径、行列和标题核对到上述首跑，结果为 **78/78 通过**，无核心用例命中预期跳过。普通全量作业的手动入口不独立启动 core 作业，因此核心数据取自同一轮全量中的对应身份。 [核心命令](../package.json) · [核心工作流](../.github/workflows/ci.yml#L64)

跳过由项目适用范围与既有开关决定。实际跳过 306 项，逐片与静态条件计数相等，其中 293 项为端别限制，13 项为默认未启用的 `E2E_PIXEL_COMPARE` 像素对照。影像对照本身需要改动前后两个服务，本轮按已有默认规则记录。上表无遗漏分片，也无全量用例显示未执行。用例内部因首次断言失败而未到达的后续步骤逐项记在附录。 [首次失败、全部跳过及产物](refactor-final-audit-e2e.md)

21 项首次失败中，19 项与当前产品规则不一致，涉及旧版本、旧文案、元素选择器和已获批的外壳恢复。其余两项为自动记忆游标与手机设置宽度，同 SHA 定向复跑均通过，仍保留首跑失败。暂未确认九项重构引入的玩家回归。八片的 Chromium 安装及测试步骤均实际启动，未把流程的绿灯当作通过。生产历史升级遇到不同的安装环境故障，见存档章节。 [同 SHA 复跑](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48207096937) · [归因和首次证据](refactor-final-audit-e2e.md)

### 初审反复失败用例复核

初审记录中，12 个「用例 × 端」三轮均失败，19 个在两轮失败。用相同的端别、spec 路径和完整标题在最终枚举中精确找到 27 项。其余 4 项是日夜两主题、双端的设置页遍历。背景音乐增加设置页后，#314 将原「设置十七页」更新为「设置十八页」，按同一测试循环的承接用例对照。初审的设置可读性两项是游戏内设置，#314 的复现记录可区分同文件的首页设置。31 项均进入本轮枚举。旧作业日志下载返回 403，历史次数引用初审和 #314 记录。 [初审第 5 节](refactor-audit.md#最近-ci-的重复失败与复跑波动) · [#314 样本与验证](https://github.com/WJT111222/HeiJinWangChao/pull/314) · [背景音乐设置页](https://github.com/WJT111222/HeiJinWangChao/commit/c355d5be)

| 初审频次 | 场景及最终路径 | 用例 × 端 | 通过 | 失败 | 跳过 | 未执行 | 待核对 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 3/3 | 四模块旧预览失效 `e2e/prompt-inspector.spec.ts` [624](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/prompt-inspector.spec.ts#L624) | 8 | 8 | 0 | 0 | 0 | 0 |
| 3/3 | 默认一行工作流 `e2e/game-window.spec.ts` [288](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/game-window.spec.ts#L288) | 2 | 2 | 0 | 0 | 0 | 0 |
| 3/3 | 同场景截图与尺寸 `e2e/pc-reading-layout.spec.ts` [14](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/pc-reading-layout.spec.ts#L14) | 2 | 2 | 0 | 0 | 0 | 0 |
| 2/3 | 四项跨页重绑边界 `e2e/pr158-rebind-boundaries.spec.ts` [177](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/pr158-rebind-boundaries.spec.ts#L177)、[227](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/pr158-rebind-boundaries.spec.ts#L227)、[262](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/pr158-rebind-boundaries.spec.ts#L262) | 8 | 8 | 0 | 0 | 0 | 0 |
| 2/3 | 无锁常驻按钮 `e2e/persistent-workflow-acceptance.spec.ts` [148](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/persistent-workflow-acceptance.spec.ts#L148) | 2 | 2 | 0 | 0 | 0 | 0 |
| 2/3 | 首次保存事务中止 `e2e/settings-save-commit.spec.ts` [163](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/settings-save-commit.spec.ts#L163) | 2 | 2 | 0 | 0 | 0 | 0 |
| 2/3 | 设置页日夜遍历 `e2e/settings-repartition.spec.ts` [8](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/settings-repartition.spec.ts#L8) | 4 | 4 | 0 | 0 | 0 | 0 |
| 2/3 | 游戏内设置可读性 `e2e/settings-readability.spec.ts` [93](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/settings-readability.spec.ts#L93) | 2 | 2 | 0 | 0 | 0 | 0 |
| 2/3 | 手机提示词迟到预览 `e2e/mobile-archives.spec.ts` [102](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-archives.spec.ts#L102) | 1 | 1 | 0 | 0 | 0 | 0 |
| 合计 | | 31 | 31 | 0 | 0 | 0 | 0 |

本轮首次全量结果为 3/3 组 12/12 通过、2/3 组 19/19 通过（桌面 15/15、手机 16/16）。通过项按各分片原始汇总和失败名单对账，适用范围以实际首跑为准。一次全量通过能验证本轮基线，后续稳定性仍需同口径的多轮抽样。 [桌面首跑](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203468253) · [手机首跑](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203473671)

## 历史存档与跨浏览器升级

### 本轮实测

在 `70bae25d13ce60efec0bb50e11fb95c033a79fe4`、Node `24.19.0` 上独立执行存档专项。Vitest **12/12 文件、262/262 通过、0 失败、0 跳过**。以下为该次执行的范围，浏览器结果见下一小节。

| 验证场景 | 同一提交的测试与关键断言 |
| --- | --- |
| 历史数据库与旧存档 | [`storage-history.test.ts`](../src/tests/storage-history.test.ts#L9) 验证 17 个 `saves` V1–V13 夹具、4 个世界书 V1–V4 夹具、1 个历史图片设置夹具。按真实主键比较记录，核对纸条迁移和小剧场版本回填。旧于 V10 的游戏存档标记为不可读，逐条校验 `UNSUPPORTED_VERSION`，V10 起的夹具可加载。数据库结构版本与游戏存档内容版本分别断言。 |
| 首次打开、升级故障及回滚 | [`save-database-open.test.ts`](../src/tests/save-database-open.test.ts)、[`save-database-upgrade-diagnostics.test.ts`](../src/tests/save-database-upgrade-diagnostics.test.ts#L8) 区分打开失败、同步 Schema 异常和异步迁移失败，并验证旧纸条未知格式仍保留。 |
| 备份、同名覆盖与实例身份 | [`save-backup.test.ts`](../src/tests/save-backup.test.ts#L230) 验证导入前只读比较、明确覆盖、一次性确认、相同 ID 与 revision 的实例替换、迟到请求拒绝和写入中途回滚。[`save-backup-upgrade.test.ts`](../src/tests/save-backup-upgrade.test.ts#L45) 验证 V3 旧连接关闭、旧删除器失效、阻塞后恢复、升级中止回滚和升级前已排队写入。 |
| 空槽、循环与原始数据 | [`storage-snapshot-comparison.test.ts`](../src/tests/storage-snapshot-comparison.test.ts#L43) 验证空槽、共享引用及深嵌套。真实 `SaveRepository` 入口以独立的测试数据库连接运行，验证空槽双向变化和循环引用返回 `IMPORT_CONFLICT`，以及整库主键和值完整保留。[`save-snapshot-comparison.test.ts`](../src/tests/save-snapshot-comparison.test.ts#L80) [`unreadable-saves.test.ts`](../src/tests/unreadable-saves.test.ts#L102) |
| 撤回、恢复、草稿及回执 | [`turn-undo.test.ts`](../src/tests/turn-undo.test.ts#L61)、[`undo-summary-recovery.test.ts`](../src/tests/undo-summary-recovery.test.ts) 覆盖连续撤回、跨连接只允许成功一次、回滚世界状态与草稿回执、迟到结果拒绝、重载后的恢复与请求边界。 |
| 图片、小剧场及世界书 | [`image-storage-upgrade.test.ts`](../src/tests/image-storage-upgrade.test.ts#L70)、[`main-worldbook-storage.test.ts`](../src/tests/main-worldbook-storage.test.ts)、[`save-snapshot-comparison.test.ts`](../src/tests/save-snapshot-comparison.test.ts#L80) 覆盖旧图片记录、Worldbook 兼容、图片版本和小剧场保留。快照逐集合校验 `saves`、`drafts`、`turnReceipts`、`turnUndo`、`saveControls`、`oracleNotes`、`theaters`、`imageVersions`。 |

### 生产构建的历史浏览器专项

入口为 [`scripts/browser/playwright.config.ts`](../scripts/browser/playwright.config.ts) 和 [`e2e/storage-upgrade.browser.ts`](../e2e/storage-upgrade.browser.ts#L62)。使用 `npm run preview` 服务生产构建，浏览器项目按仓库配置启用，重试设为 0。实测枚举每个浏览器 28 项。沿用 CI 的 `--grep '首次打开|saves-3a89994f|旧纸条' --repeat-each=5`，每个浏览器另计 20 次，分别检查两个首次访问、V4 历史存档和旧纸条。

| 本轮历史专项 | 锁定版本 | 全套枚举 | 五轮枚举 | 通过 | 断言失败 | 跳过 | 未执行 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Chromium | `156.0.8078.4`，Playwright revision `1248` | 28 | 20 | 0 | 0 | 0 | 48 |
| WebKit | `27.2`，Playwright revision `2370` | 28 | 20 | 0 | 0 | 0 | 48 |
| 合计 | `@playwright/test 1.64.1` | 56 | 40 | 0 | 0 | 0 | 96 |

锁定浏览器安装在本地遇到 HTTP `403 Domain forbidden`。Chromium 官方 CDN 和 WebKit 官方 CDN、Microsoft 下载镜像均有实际拒绝记录。官方 `mcr.microsoft.com/playwright:v1.64.1-noble-amd64` 容器清单可读，镜像配置和层下载仍以 `Forbidden` 结束。现有本地缓存未找到锁定浏览器。Playwright 1.64.1 官方 GitHub 发布无二进制附件，官方 npm 浏览器包仅提供安装程序。本次环境网络授权未完成，允许范围保持原状。当前仓库的历史升级工作流仅在变更指定路径的 `pull_request` 触发，固定提交上无历史升级工作流记录，文档分支也不会触发。生产构建完成后，使用同一配置定向启动 `e2e/storage-upgrade.browser.ts:62`「首次打开生产首页时创建空存档库」确认阻塞层。两端的预期均为打开生产首页后创建 V13 存档库并保持空记录，实际分别在启动时缺少 `chromium_headless_shell-1248/chrome-headless-shell-linux64/chrome-headless-shell` 和 `webkit-2370/pw_run.sh`。运行器报告 2 个启动错误，IndexedDB 断言均未执行。这两次启动包含在上表未执行范围内。[历史升级工作流](../.github/workflows/storage-upgrade-verification.yml)

### 历史验收记录

对照 GitHub Actions 两份实际日志，PR #350 的测试检出 `1efe223ec17edcadc3919fb76721f7131663d378`，其树与合并提交 `8ffded0e21da5906776327f22ed9b1f7c22e3761` 一致。两端各 **28/28**，五轮各 **20/20**。从历史测试提交到 `70bae25d`，`src/services/storage/`、`src/services/images/`、`src/app/App.tsx`、历史浏览器配置、测试、夹具及 `package-lock.json` 的定向 `git diff` 为空。该记录用于说明已运行的历史边界，当前提交专项仍按上表计数。[Chromium 日志](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48102783271/job/147606301767) [WebKit 日志](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48102783271/job/147606302190)

历史生产套件验证首次打开、旧版库结构、草稿原件、纸条及小剧场回填、世界书和图片设置、迁移失败回滚。跨标签备份与撤回另由标准浏览器套件覆盖，包括 `e2e/save-backup-upgrade.spec.ts`、`e2e/backup-ui.spec.ts`、`e2e/unreadable-saves.spec.ts`、`e2e/turn-undo.spec.ts` 和 `e2e/worldbook-library-tabs.spec.ts`。空槽与循环的导入拒绝已有独立连接测试，真实浏览器的同类样本仍是覆盖缺口。

另核对了 PR #349 的跨标签 CI 重跑。PR head `69b14ff8418ee844c7558240179b2cbcb18239f7` 的第二次尝试在 Ubuntu 安装 Chromium 依赖时停止，日志记录 Ubuntu 软件源多条 `Ign`，浏览器回归步骤跳过，0 项执行。相同 PR head 的第三次尝试检出合并测试提交 `d46dd738233ecd0a15a7dd4d81caf4cdf2459678`，Chromium 跨标签存档与世界书 **4/4** 通过，耗时 24.2 秒。两次结果均为历史记录。[第二次尝试](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48085819859/job/147557709567) [第三次尝试](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48085819859/job/147570794603)

### Chromium 全量 E2E 的存档首跑

手机端 `e2e/v10-save-reset.spec.ts` 的 V6、V7、V8、V9 四项都停在第 72 行。测试期望重新读取当前存档时得到 `schemaVersion: 11`，实际得到 `14`。同一对象里的 `UNSUPPORTED_VERSION`、旧备份解析失败、比较拒绝、导入拒绝均符合期望。前面的旧存档、草稿及回执原文导出断言已通过。后面的五仓库完全一致与零 POST 断言未执行。[手机第 4 分片](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203473671/job/147961407874)

归因为已有测试期望过时。`4306f2b5` 固化 V11 及 V10／V11 提示。合并的 #320 (`cbca3be0`) 已将当前存档提升至 V12，随后 #322 (`f0382dbc`) 升至 V13，#324 (`a70e2bbd`) 升至 V14。旧于 V10 的拒绝码按现行迁移规则保留。建议单独更新当前版本和对应文案断言，并保留旧档拒绝、原记录及请求次数检查。失败日志未显示正式存档被覆盖。[版本常量](../src/domain/state.ts#L44) [迁移规则](../src/services/storage/migrations.ts#L92) [原始断言](../e2e/v10-save-reset.spec.ts#L72)

## 模型请求与流式交付

下表列的是 `70bae25d` 上现有断言的覆盖范围。实际通过、失败、跳过和未执行结果见本报告的工程检查与浏览器验收记录。

| 验收对象 | 当前基线锁定的行为 | 依据 |
| --- | --- | --- |
| 四协议 JSON、SSE 与只读观察 | 固定时钟记录每次回调及最终值。普通 JSON、流式请求收到 JSON、错误的 Content-Type、逐帧 SSE 各走既有入口。验证首次公开推理和首次正文增量的事件边界。仅注册原始帧回调时才读取字段顺序。覆盖回调内取消、请求前至尾帧期间取消和 HTTP 200 错误对象。 | [response-observation.test.ts:130](../src/tests/response-observation.test.ts#L130)、[四协议及传输矩阵](../src/tests/response-observation.test.ts#L156)、[惰性读取](../src/tests/response-observation.test.ts#L224)、[取消与异常](../src/tests/response-observation.test.ts#L256) |
| 原生正文、文学预设与正式工具交付 | 真实浏览器经 Mock SSE 校验实时预览、公开推理及兼容推理去重，并保持候选与正式状态的边界。四协议的工具校验覆盖缺少结束、重复调用、外来工具、错名与冲突正文；工具参数残缺时拒绝交付。 | [story-stream-reading.spec.ts:105](../e2e/story-stream-reading.spec.ts#L105)、[文学实时预览](../e2e/story-stream-reading.spec.ts#L263)、[tavern-provider-integrity.test.ts:44](../src/tests/tavern-provider-integrity.test.ts#L44) |
| 文学尾帧、空闲与总时限 | 受控时钟覆盖 1、3、4 秒空闲阈值，3 秒静默期间迟到的 usage、合法工具续段及错误帧。进一步验证缺少结束信号时仍走普通空闲超时，支持主动取消，后续字节更新静默截止时间时仍遵守总时限。 | [tavern-backend.test.ts:825](../src/tests/tavern-backend.test.ts#L825)、[取消和总时限](../src/tests/tavern-backend.test.ts#L881) |
| 重试及中转 | Mock 计数区分首段无输出、断连、关闭重试和取消。重试锁定原始世界书输入。设置页浏览器用例验证 GLM 中转只回退一次；重试专项检查退避、Retry-After、业务错误分类及已实际采用中转时停止。 | [streaming-reliability.spec.ts:125](../e2e/streaming-reliability.spec.ts#L125)、[ai-cors-relay.spec.ts:5](../e2e/ai-cors-relay.spec.ts#L5)、[failure-auto-retry.test.ts:129](../src/tests/failure-auto-retry.test.ts#L129)、[中转边界](../src/tests/failure-auto-retry.test.ts#L304) |
| 截断、续写与付费授权 | 断流、长度上限、整段可用、工具参数残缺及超时分别处理。保留可恢复断点，刷新后由玩家主动续写，确认前保持一次 POST，确认后累计两次并校验正文合并与存档修订。旧页面、替换草稿及连点分别校验零次或单次 POST；设置变化另有首次发送前的同端与跨标签验证。 | [story-stream-reading.spec.ts:311](../e2e/story-stream-reading.spec.ts#L311)、[story-continuation-consent.spec.ts:56](../e2e/story-continuation-consent.spec.ts#L56)、[首次发送的配置边界](../e2e/story-continuation-consent.spec.ts#L137) |
| World 候选、正式结算及撤回 | 合法事件与无效行动者同批提交时隔离违规候选；补算与刷新保留候选。提交后原子写入并校验正式状态。撤回覆盖续编分支、运行中拒绝或取消、后台总结取消、跨标签 CAS 和无额外请求。 | [world-runtime.spec.ts:112](../e2e/world-runtime.spec.ts#L112)、[world-handoff.spec.ts:70](../e2e/world-handoff.spec.ts#L70)、[world-entry-diagnostics-integration.test.ts:47](../src/tests/world-entry-diagnostics-integration.test.ts#L47)、[turn-undo.spec.ts:62](../e2e/turn-undo.spec.ts#L62) |

`1118 held-finish` 在 desktop 和 mobile 分别运行。测试服务仅接受本地 Mock POST，发出 `tool_calls` 后保持连接，40 毫秒后继续发送 usage；玩家普通空闲配置仍为 1 秒。用例要求恰好一次 POST、提交前保存合法正文候选且正式 revision 和回执未变化，提交后 revision 与回合号各增加 1 且只有一条回执。浏览器测试把设备、POST、finish、候选和正式记录写入 `wire-state.json`，可用于复核实际执行。精确的 3 秒静默期由上一表的受控时钟用例保护。 [Mock 尾帧](../e2e/streaming-reliability.spec.ts#L32)、[设置和创建草稿](../e2e/streaming-reliability.spec.ts#L87)、[POST 与正式保存断言](../e2e/streaming-reliability.spec.ts#L99)

## 全阶段诊断与隐私保护

静态复核确认 #352 的请求凭据与诊断样本边界已进入本基线。`AiClient.generate` 启动时从本次请求快照取密钥，并合并当时已知凭据，将其带入 HTTP、JSON、SSE 及文学包装路径。公开诊断从响应提取正文、公开推理、结束信息、用量及许可错误字段，先检查完整来源并遮蔽已知密钥和编码形式，再按字符、UTF-8 或总预算截取。内部分流依据原有错误信息分类，公开诊断独立筛选；无法识别的原始片段可省略并保留状态、错误分类及终止信息。反馈分别授权附带原文、公开推理和错误样本。 [client.ts:380](../src/services/ai/client.ts#L380)、[responseContent.ts:121](../src/services/ai/responseContent.ts#L121)、[diagnosticSource.ts:54](../src/services/ai/diagnosticSource.ts#L54)、[failureDiagnostic.ts:261](../src/services/ai/failureDiagnostic.ts#L261)、[错误分类与发布](../src/services/ai/failureDiagnostic.ts#L413)、[report.ts:125](../src/services/feedback/report.ts#L125)

| 保护边界 | 当前基线锁定的行为 | 依据 |
| --- | --- | --- |
| 全阶段响应 | Claude、OpenAI、Gemini × 正文、实体、变量、World、Memory、手机私聊、小剧场、图片提示、小黑书、商城和创角，覆盖 33 个协议／阶段组合。每组走截断 JSON、截断 SSE、SSE 错误事件和 HTTP 200 结构化错误四种输入，校验一次 Mock 调用，检查本地诊断、摘要和序列化反馈。正常公开正文与推理仍分别送达。小黑书、商城另查临时响应诊断；创角使用工作流入口。 | [全阶段矩阵](../src/tests/response-diagnostic-allowlist.test.ts#L72)、[本地与反馈断言](../src/tests/response-diagnostic-allowlist.test.ts#L57)、[公开观察](../src/tests/response-diagnostic-allowlist.test.ts#L129) |
| Memory 异常流 | 四协议覆盖完整及不完整 SSE、Claude 签名与增量、加密块、Gemini 签名、其他协议隐藏推理、凭据、截断及未知内容。确认为 `invalid_json`，保留安全诊断、公开正文和公开推理回调；原始帧回调及正式正文增量均未发生。正常结构化错误和误标的合法 JSON 仍保留公开错误。 | [memory-sse-diagnostic-safety.test.ts:38](../src/tests/memory-sse-diagnostic-safety.test.ts#L38)、[终止与安全错误分类](../src/tests/memory-sse-diagnostic-safety.test.ts#L50)、[正常结构化错误](../src/tests/memory-sse-diagnostic-safety.test.ts#L104) |
| 非标准敏感字段与分类 | 通过 `AiClient` 注入引号变体、行内赋值、嵌套及转义字段、截断声明。普通签名校验错误描述可公开；含载荷则省略字段。覆盖 HTTP 错误、HTTP 200 错误对象及 SSE 错误，继续区分限流、余额不足和上下文超限，并断言一次请求。 | [diagnostic-publication.test.ts:72](../src/tests/diagnostic-publication.test.ts#L72)、[错误分类](../src/tests/diagnostic-publication.test.ts#L154) |
| 旧凭据先脱敏再取样 | 以未使用 `sk-` 前缀的合成旧密钥发送请求，Mock 响应前删除或替换密钥。检查码、类型、状态和消息的截取边界，包含多字节内容、URL 编码和 JSON 转义；断言前后敏感片段均未残留。正文标签、工具参数、World 命令块及其尾部另有专项。 | [diagnostic-publication.test.ts:119](../src/tests/diagnostic-publication.test.ts#L119)、[片段专项](../src/tests/diagnostic-publication.test.ts#L165)、[小黑书和私聊](../src/tests/blackbook-diagnostics.test.ts#L12)、[商城](../src/tests/system-shop-workflow.test.ts#L86) |
| 本地日志、复制和实际反馈载荷 | 单测遍历原文、推理、诊断样本三项授权的 8 种组合，检查临时观察、失败诊断、日志、摘要、预览及序列化 payload。浏览器验证复制与预览，桌面请求中替换密钥、手机请求中删除密钥，均保留公开限流信息，且测试要求实际截获的反馈载荷与预览深度相等，无授权头、无跨界密钥前缀，模型 POST 一次。 | [diagnostic-publication.test.ts:60](../src/tests/diagnostic-publication.test.ts#L60)、[复制与附件](../e2e/error-diagnostics.spec.ts#L75)、[双端换钥与实际反馈](../e2e/error-diagnostics.spec.ts#L96)、[匿名反馈流程](../e2e/anonymous-feedback.spec.ts#L68) |

覆盖范围仍有边界。全阶段异常矩阵以三种供应商结构为代表；DeepSeek 另有四协议响应观察和 Memory 专项。全阶段矩阵多数走客户端路由，创角和小黑书／商城另用相应入口。复制、改密与最终载荷的双端 UI 断言集中在有代表性的正文故障，暂无逐阶段、逐协议的 UI 全组合证据。模型、凭据、存档和反馈均为合成或拦截数据。供应商实时服务、真实计费与生产反馈处理未在本次验收中使用。

### 同提交定向复核

在 `70bae25d13ce60efec0bb50e11fb95c033a79fe4` 单独运行模型、诊断、反馈、World 权限和提示词相关 Vitest，26 个文件、818 项通过，失败与跳过各 0。该次运行包括 AiClient、酒馆尾帧与工具完整性、自动重试、四协议响应观察、全阶段白名单、Memory、诊断发布、小黑书、商城、匿名反馈、组织域、提示词覆盖和主势力成品生成。计数与全量单测存在重叠。

同一 SHA 的 GitHub 定向工作流已结束。以下计数来自各作业实际日志，均无失败或跳过。 [正式版定向验收](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48205973168) · [存档跨标签定向验收](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48205972997)

| 作业 | 实绩 | 作业与产物 |
| --- | --- | --- |
| desktop 关键回合 | 3/3，52.6 秒。连续十回合、事务中途失败及快速双击／跨标签三项。 | [日志](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48205973168/job/147969852701) · [release-stability-desktop](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48205973168/artifacts/16238770974) |
| mobile 关键回合 | 3/3，34.1 秒，运行同组三项。 | [日志](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48205973168/job/147969852276) · [release-stability-mobile](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48205973168/artifacts/16237742707) |
| 提示词与补丁空白 | 6 个文件、134/134，`git diff HEAD^ HEAD --check` 通过。 | [日志](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48205973168/job/147969853090) |
| 存档与世界书跨标签 | 4/4，25.6 秒。存档旧删除确认、世界书旧删除确认各跑 desktop 和 mobile。此作业仅在失败时上传产物。 | [日志](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48205972997/job/147969859652) |

### 全量首跑中的定向结果

下表从全量首跑提取同 SHA 用例。顺序为通过／失败／跳过／未执行。子组与所属组重叠。备份升级行属于普通 E2E，生产构建的 Chromium／WebKit 历史升级专项另有实绩记录。

| 范围 | desktop | mobile | 总数与分布 | 依据 |
| --- | --- | --- | --- | --- |
| 流式与文学专项 | 49／0／0／0 | 49／0／0／0 | 98，98／0／0／0 | [流式可靠性](../e2e/streaming-reliability.spec.ts)、[实时阅读与截断续写](../e2e/story-stream-reading.spec.ts) |
| 1118 held-finish | 1／0／0／0 | 1／0／0／0 | 2，2／0／0／0 | [1 秒空闲、一次 Mock POST 与正式回执](../e2e/streaming-reliability.spec.ts#L87) |
| 自动重试、中转及续写授权 | 29／0／0／0 | 29／0／0／0 | 58，58／0／0／0 | [失败重试](../e2e/failure-auto-retry.spec.ts)、[中转](../e2e/ai-cors-relay.spec.ts)、[续写授权](../e2e/story-continuation-consent.spec.ts)、[续写传输](../e2e/story-continuation-transport.spec.ts) |
| 隐私诊断与反馈 | 7／0／0／0 | 7／0／0／0 | 14，14／0／0／0 | [错误诊断](../e2e/error-diagnostics.spec.ts)、[匿名反馈](../e2e/anonymous-feedback.spec.ts)、[Memory 诊断](../e2e/memory-response-diagnostics.spec.ts)、[小黑书错误日志两项](../e2e/phone-private-chat.spec.ts#L657) |
| 浏览器请求中更换／删除密钥 | 1／0／0／0 | 1／0／0／0 | 2，2／0／0／0 | [双端改密与实际上传](../e2e/error-diagnostics.spec.ts#L96) |
| Memory 失败与恢复 | 11／1／0／0 | 12／0／0／0 | 24，23／1／0／0 | [Memory 失败恢复](../e2e/memory-summary-safety.spec.ts) |
| 提示词查看、覆盖与导入导出 | 19／0／0／0 | 19／0／0／0 | 38，38／0／0／0 | [提示词查看器](../e2e/prompt-inspector.spec.ts)、[模块库](../e2e/prompt-manager-v2.spec.ts) |
| 组织模块独立覆盖 | 1／0／0／0 | 1／0／0／0 | 2，2／0／0／0 | [四组织模块独立覆盖、导入导出和恢复](../e2e/prompt-inspector.spec.ts#L157) |
| 组织界面与主势力 | 5／0／0／0 | 5／0／0／0 | 10，10／0／0／0 | [主势力面板](../e2e/faction-panel.spec.ts)、[组织档案](../e2e/organization-archive.spec.ts) |
| World 运行、隔离与交接 | 12／0／0／0 | 0／0／12／0 | 24，12／0／12／0 | [World 运行](../e2e/world-runtime.spec.ts)、[World 交接](../e2e/world-handoff.spec.ts)，这两组现有移动端规则共跳过 12 项 |
| World 双端命令与正式结算 | 6／0／0／0 | 6／0／0／0 | 12，12／0／0／0 | [叙事条件](../e2e/world-narrative-conditions.spec.ts)、[人物命令](../e2e/world-npc-creation.spec.ts)、[现场命令](../e2e/world-scene-contract.spec.ts) |
| 备份导入导出界面 | 4／0／1／0 | 2／0／3／0 | 10，6／0／4／0 | [备份 UI](../e2e/backup-ui.spec.ts) |
| 普通 E2E 的备份升级 | 2／0／0／0 | 2／0／0／0 | 4，4／0／0／0 | [备份格式升级](../e2e/save-backup-upgrade.spec.ts) |
| 不可读存档原件保护 | 7／0／0／0 | 0／0／7／0 | 14，7／0／7／0 | [不可读存档](../e2e/unreadable-saves.spec.ts) |
| 撤回、容量及总结恢复 | 18／0／0／0 | 18／0／0／0 | 36，36／0／0／0 | [撤回](../e2e/turn-undo.spec.ts)、[撤回容量](../e2e/turn-undo-capacity.spec.ts)、[撤回与总结](../e2e/undo-summary-recovery.spec.ts) |

各项结果由端别完整枚举、现有跳过条件和分片 Playwright 首跑日志交叉核对。文件级预期跳过未计入通过数。 [desktop 首跑](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203468253) · [mobile 首跑](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203473671)

**1118 held-finish 实测记录**

固定普通空闲配置 1 秒。关闭时间来自 Mock 服务的实测记录，3 秒精确边界由受控计时用例验证。 [浏览器断言](../e2e/streaming-reliability.spec.ts#L87) · [受控时钟](../src/tests/tavern-backend.test.ts#L825)

| 端别 | POST 数、finish 与连接关闭 | 提交前 revision／回合／回执 | 提交后 revision／回合／回执 | 产物 |
| --- | --- | --- | --- | --- |
| desktop | 1，`tool_calls`，3071 ms 关闭 | 1／1／0，已存合法候选 | 2／2／1，候选清空，失败诊断 0 | [wire-state.json 所在产物](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203468253/artifacts/16237599412) |
| mobile | 1，`tool_calls`，3048 ms 关闭 | 1／1／0，已存合法候选 | 2／2／1，候选清空，失败诊断 0 | [wire-state.json 所在产物](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203473671/artifacts/16238031019) |

**这些分组中的首次失败**

- desktop · 真实请求失败、关闭提示、继续及刷新 http，Error: expect(received).not.toBe(expected) // Object.is equality。Expected: not "{\"cursor\":1,\"npcCursor\":\"\"}" - Timeout 5000ms exceeded while waiting on the predicate。 [测试断言](../e2e/memory-summary-safety.spec.ts#L134) · [首次日志](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203468253/job/147961387698)

## 初始审计与最终审计对照

九项重构最明确的收益是减少需要同步维护的定义，并把备份比较、World 字段定位、响应观察等逻辑分到可独立核对的边界。大型入口仍然集中。最终 12 个 React 组件超过 300 行，124 个函数超过 80 行。代码规模采用两端 Git 对象重新计算，测试运行结果见工程检查章节。 [原始审计](refactor-audit.md#1-体量) · [历史提交](https://github.com/WJT111222/HeiJinWangChao/commit/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f) · [最终基线](https://github.com/WJT111222/HeiJinWangChao/commit/70bae25d13ce60efec0bb50e11fb95c033a79fe4)

### 规模与长方法

对两个提交分别使用 `git ls-tree -rz <SHA>` 和 `git cat-file --batch` 枚举、读取 Git 跟踪内容。生产统计包括 `src/` 内的 TS、TSX 和 CSS，排除 `src/tests/`、`__tests__`、`*.test.*`、`*.spec.*`、文档、静态媒体及 JSON。物理行计注释、空行及末尾缺少换行的最后一行。TypeScript 5.9.3 AST 枚举有函数体的声明、方法、构造器、访问器、表达式和箭头函数，使用 `getStart` 至 `getEnd() - 1` 的首尾行闭区间。匿名回调与外层各计一次，长度互有重叠。React 阈值复算枚举顶层 PascalCase TSX 函数自身 JSX，结果与原审计 12 项名单吻合。测试体量用同一物理行算法统计 Git 跟踪的 TS、TSX、JS、JSX、MJS、CJS，含夹具、助手及 E2E 配置，另以实际测试执行量评估保护能力。 [原始统计口径](refactor-audit.md#1-体量)

| 指标 | `ed720eb9` | `70bae25d` | 变化 |
| --- | ---: | ---: | ---: |
| 生产文件 | 542 | 591 | +49 |
| 生产物理行 | 70,207 | 74,679 | +4,472 |
| TS 文件 / 行 | 379 / 41,406 | 418 / 45,126 | +39 / +3,720 |
| TSX 文件 / 行 | 114 / 17,735 | 120 / 18,266 | +6 / +531 |
| CSS 文件 / 行 | 49 / 11,066 | 53 / 11,287 | +4 / +221 |
| `src/tests/` 代码文件 / 行 | 349 / 57,080 | 386 / 63,689 | +37 / +6,609 |
| `e2e/` 代码文件 / 行 | 205 / 35,846 | 216 / 38,162 | +11 / +2,316 |
| 超过 300 行的 React 组件 | 12 | 12 | 0 |
| 超过 80 行的函数 / 分布文件 | 119 / 94 | 124 / 99 | +5 / +5 |

对九个合并分别以 `git diff --numstat <合并提交>^1 <合并提交> -- src ':!src/tests'` 核算生产差分，共净增 **133 行**。在整个时间窗的 +4,472 行中，#350 地图地点删除、#338 附近事件、#352 诊断安全等独立产品及安全变更也增加了生产内容。规模变化可以定位维护压力，测试新增行数可以定位投入，两者没有测量覆盖率、运行速度、生成质量或 Token 消耗。 [完整提交差异](https://github.com/WJT111222/HeiJinWangChao/compare/ed720eb9...70bae25d) · [#338](https://github.com/WJT111222/HeiJinWangChao/pull/338) · [#350](https://github.com/WJT111222/HeiJinWangChao/pull/350) · [#352](https://github.com/WJT111222/HeiJinWangChao/pull/352)

124 个长函数里，`src/ui/`、`src/services/`、`src/workflows/`、`src/domain/`、`src/prompts/` 分别占 61、20、15、13、4 个，原始值分别为 60、20、15、12、4。排在界面入口以外的最大函数包括 `runWorldbookTrigger` 444 行、`AiClient.generate` 417 行、`executePrepared` 344 行、`validateWorldOutputChecked` 335 行。十二个超阈值组件仍是原来的十二个。下表可见九个，另外三个是 `VariableManager` 418 行、`PeintureSettings` 372 行、`OracleConsole` 328 行。 [VariableManager](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/src/ui/settings/VariableManager.tsx#L42) · [PeintureSettings](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/src/ui/settings/PeintureSettings.tsx) · [OracleConsole](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/src/ui/settings/meowssiah/OracleConsole.tsx) · [世界书触发](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/src/domain/worldbook/trigger.ts#L138-L581) · [运行时执行](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/src/services/ai/runtime.ts#L148-L491) · [World 校验](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/src/services/validation/worldOutput.ts#L42-L376)

<details>
<summary>最终生产源码行数前 20 与每个文件的最长函数</summary>

| 名次 | 文件 | 物理行原始 → 最终 | 最长函数（最终行数） |
| ---: | --- | ---: | --- |
| 1 | [src/app/styles.css](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/src/app/styles.css) | 2,417 → 2,417 | 样式表 |
| 2 | [src/ui/game/GameScreen.tsx](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/src/ui/game/GameScreen.tsx) | 1,397 → 1,421 | [`GameScreen`](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/src/ui/game/GameScreen.tsx#L126-L1421)，1296 |
| 3 | [src/services/storage/saveRepository.ts](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/src/services/storage/saveRepository.ts) | 1,300 → 1,300 | [`commitTurn`](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/src/services/storage/saveRepository.ts#L932-L1058)，127 |
| 4 | [src/ui/settings/PromptInspector.tsx](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/src/ui/settings/PromptInspector.tsx) | 1,118 → 1,118 | [`PromptInspector`](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/src/ui/settings/PromptInspector.tsx#L170-L1118)，949 |
| 5 | [src/ui/game/workflow-feedback.css](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/src/ui/game/workflow-feedback.css) | 922 → 922 | 样式表 |
| 6 | [src/services/ai/client.ts](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/src/services/ai/client.ts) | 787 → 865 | [`generate`](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/src/services/ai/client.ts#L380-L796)，417 |
| 7 | [src/ui/game/city-night.css](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/src/ui/game/city-night.css) | 816 → 823 | 样式表 |
| 8 | [src/app/App.tsx](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/src/app/App.tsx) | 730 → 730 | [`App`](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/src/app/App.tsx#L91-L730)，640 |
| 9 | [src/services/ai/failureDiagnostic.ts](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/src/services/ai/failureDiagnostic.ts) | 427 → 677 | [`classifyUpstreamPayload`](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/src/services/ai/failureDiagnostic.ts#L413-L465)，53 |
| 10 | [src/services/storage/worldbookLibrary.ts](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/src/services/storage/worldbookLibrary.ts) | 650 → 650 | [`open`](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/src/services/storage/worldbookLibrary.ts#L231-L285)，55 |
| 11 | [src/ui/settings/AiConnections.tsx](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/src/ui/settings/AiConnections.tsx) | 646 → 646 | [`AiConnections`](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/src/ui/settings/AiConnections.tsx#L74-L646)，573 |
| 12 | [src/ui/phone/GamePhone.tsx](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/src/ui/phone/GamePhone.tsx) | 575 → 601 | [`GamePhone`](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/src/ui/phone/GamePhone.tsx#L117-L601)，485 |
| 13 | [src/presets/tavern/upstream.ts](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/src/presets/tavern/upstream.ts) | 496 → 599 | [`project`](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/src/presets/tavern/upstream.ts#L176-L314)，139 |
| 14 | [src/ui/creation/CreationWizard.tsx](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/src/ui/creation/CreationWizard.tsx) | 598 → 599 | [`CreationWizard`](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/src/ui/creation/CreationWizard.tsx#L34-L599)，566 |
| 15 | [src/domain/commands.ts](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/src/domain/commands.ts) | 409 → 587 | [`apply`](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/src/domain/commands.ts#L238-L465)，228 |
| 16 | [src/domain/worldbook/trigger.ts](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/src/domain/worldbook/trigger.ts) | 581 → 581 | [`runWorldbookTrigger`](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/src/domain/worldbook/trigger.ts#L138-L581)，444 |
| 17 | [src/ui/settings/SettingsPanel.tsx](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/src/ui/settings/SettingsPanel.tsx) | 575 → 575 | [`SettingsPanel`](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/src/ui/settings/SettingsPanel.tsx#L43-L473)，431 |
| 18 | [src/ui/game/TheaterPanel.tsx](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/src/ui/game/TheaterPanel.tsx) | 554 → 554 | [`TheaterPanel`](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/src/ui/game/TheaterPanel.tsx#L124-L554)，431 |
| 19 | [src/ui/game/WorkflowPanel.tsx](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/src/ui/game/WorkflowPanel.tsx) | 532 → 532 | [`DesktopWorkflowPanel`](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/src/ui/game/WorkflowPanel.tsx#L42-L166)，125 |
| 20 | [src/ui/images/ImageSettings.tsx](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/src/ui/images/ImageSettings.tsx) | 520 → 520 | [`ImageSettings`](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/src/ui/images/ImageSettings.tsx#L156-L520)，365 |

</details>

### 改动热区与直接依赖

沿原审计的最近三个月窗口，最终取北京时间 2026-09-09 至 2026-12-09，沿全部父路径枚举非合并提交，SHA 内路径去重，重命名按两端历史路径分别计数。修复采用同样的标题规则及原审计手工补入的 12 个 SHA，新窗口中其他未标记提交未追加主观分类。原始 865 个提交中识别出 226 次修复，最终 980 个中识别出 236 次。筛选沿用生产文件 ≥300 行、改动 ≥30 次、修复 ≥10 次，以下列出与九项重构直接相关的代表路径。修复次数表示提交意图。 [统计命令和标题规则](refactor-audit.md#2-最近三个月的改动热点)

| 路径 | 改动 / 修复原始 → 最终 | 最终物理行 |
| --- | ---: | ---: |
| `src/ui/game/GameScreen.tsx` | 125 / 29 → 135 / 30 | 1,421 |
| `src/services/ai/runtime.ts` | 58 / 18 → 71 / 21 | 501 |
| `src/services/ai/client.ts` | 49 / 20 → 66 / 22 | 865 |
| `src/services/validation/worldOutput.ts` | 57 / 26 → 62 / 26 | 376 |
| `src/services/storage/saveRepository.ts` | 48 / 11 → 53 / 11 | 1,300 |
| `src/workflows/storyStage.ts` | 38 / 11 → 41 / 12 | 376 |

另以生产 TS/TSX AST 计每个模块显式写入的不同本地相对静态值导入或再导出，排除纯类型、动态导入、外部包和 CSS，旧基线共有 2,035 条文件对，最终 2,215 条。直接依赖目标数从 `GameScreen` 84 → 89、`saveRepository` 37 → 39、`ai/runtime` 34 → 39、`worldOutput` 22 → 24，`App` 保持 38。显式导入数量用于标记变更面。动态加载、全局状态、运行时调用和事务关系见边界分析。 [GameScreen 导入](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/src/ui/game/GameScreen.tsx#L1-L104) · [保存仓库导入](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/src/services/storage/saveRepository.ts#L1-L67) · [运行时导入](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/src/services/ai/runtime.ts#L1-L46)

### 类型绕路

沿用原审计 AST 对 Git 跟踪的 TS、TSX、JS、JSX、MJS、CJS 计 `AnyKeyword`、`AsExpression`、`TypeAssertionExpression`，从真实注释计 `@ts-ignore` 与 `eslint-disable` 家族。导入别名和字符串中的文字不计。两端各目录的尖括号断言和 `@ts-ignore` 均为 0。生产 5 条 lint 例外位置未变，开发区新增的 1 条来自预设实验脚本。 [原始口径](refactor-audit.md#类型绕路) · [实验脚本例外](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/experiments/meowssiah219/originalRequest.mjs#L3)

| 范围 | 文件 | 显式 `any` | `as` 合计 | 其中 `as const` | 其他 `as` | `eslint-disable` |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 生产 `src/` | 493 → 538 | 0 → 0 | 648 → 700 | 382 → 415 | 266 → 285 | 5 → 5 |
| `src/tests/` | 349 → 386 | 34 → 34 | 1,299 → 1,444 | 994 → 1,121 | 305 → 323 | 1 → 1 |
| `e2e/` | 205 → 216 | 0 → 0 | 451 → 505 | 133 → 145 | 318 → 360 | 0 → 0 |
| 根配置及开发脚本 | 64 → 71 | 0 → 0 | 1 → 1 | 1 → 1 | 0 → 0 | 0 → 1 |

### 重复维护与结构边界

对照 `ed720eb9` 和 `70bae25d` 的 Git 跟踪文件，复算原审计第 3、4 节。提示词采用 `prompts/` 内除 `docs/` 外的 Markdown，逐行去掉首尾空白，统计长度至少 50 个字符且出现于至少两个文件的完整行。阶段和系统流只匹配生产 `src/` 下 TS/TSX 的目标字面表达式，忽略引号和空白。这些是维护点计数，语义相近的规则、间接引用和用户覆盖不计入。

| 检查点 | 原始 → 最终 | 证据及剩余边界 |
| --- | ---: | --- |
| 四阶段有序数组 `['story','entities','variables','world']` | 9 处 / 7 文件 → 5 处 / 5 文件 | `GameScreen` 的失败标记、失败定位、进度和 `StageResponsesPanel` 的原文列表共四处改用 `workflowStages`。余下字面量在 `src/domain/drafts.ts:65`、`src/prompts/manifest.ts:216`、`src/prompts/preview.ts:19`、`src/services/feedback/report.ts:26`、`src/ui/game/useTurnGeneration.ts:90`。这些调用分别涉及草稿状态、manifest、预览、反馈和生成，扩阶段仍需逐处核对。 [顺序源与开关键](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/src/domain/drafts.ts#L36-L38) |
| 组织类型到提示词域 | 2 份映射 → 1 份 | `worldDomains` 读取正式存档和冒险模式覆盖；`variableDomains` 另处理上游组织和城市规划覆盖。扩类型仍需通过组织 schema 的创建/更新分支、开局计数及各自提示词资源。 [映射](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/src/prompts/organizationDomains.ts#L3) · [场外选择](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/src/prompts/worldDomains.ts#L9-L13) · [现场选择](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/src/prompts/variableDomains.ts#L8-L21) · [组织 schema](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/src/domain/organizations/schema.ts#L37-L79) |
| 档案印章与副标题 | 3 处印章选择、1 处副标题选择 → 1 份展示定义 | 桌面人物档案的「档」是同一份定义上的桌面特例。档案入口、桌面分发、移动内容和焦点返回仍由页面负责，新增档案仍要核对路由和两端容器。 [展示定义](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/src/ui/panels/archivePanelHeadings.ts#L5-L26) · [入口](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/src/ui/game/GameScreen.tsx#L194) · [两端渲染](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/src/ui/game/GameScreen.tsx#L1292-L1325) |
| `templateId ===/!==` 比较系统流 6 个现有 ID | 28 处 / 17 文件 → 28 处 / 17 文件 | 灵偶仍横跨命令、场景、上下文和手机/群聊/小黑书。改显示与增加一类系统能力的影响不同。 [模板 ID](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/src/domain/systemFlow/schema.ts#L5) · [自主行为](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/src/domain/systemFlow/autonomous.ts#L13-L69) · [上下文](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/src/prompts/context.ts#L209) |
| 重试与失败诊断的共同错误码 | 13 个错误码各写两次 → 13 个共同定义 | 重试集合仍另含 `cancelled`、`model_list_format`、`model_list_pagination`。停止原因与重试资格分别在诊断和工作流判断。 [重试集合](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/src/workflows/stageRetry.ts#L27-L35) · [诊断集合](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/src/services/ai/failureDiagnostic.ts#L47) |
| 提示词精确长行重复 | 93 → 85 组，Markdown 均为 112 份 | 「只用TEXT_COMMAND_CATALOG列明…」跨文件数 17 → 8，「共通校验：字段变更必须…」仍为 13。主势力成品持续出现四次，开发维护来源为一份。#353 相对第一父提交的 `prompts/` 差异为空，因此整体 8 组净减少不能归给此次抽取。 [唯一维护片段](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/scripts/prompt-fragments/faction-rule.md#L1) · [生成与检查](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/scripts/sync-faction-prompt.mjs#L9-L54) · [#353](https://github.com/WJT111222/HeiJinWangChao/pull/353) |

- **界面与工作流。** `GameScreen.tsx` 仍同时负责档案焦点、自动生成启动、结算后调度和绘制（1,397 → 1,421 行）。`App.tsx` 仍在 730 行的应用入口内合并并落盘设置，`PromptInspector.tsx` 仍在 1,118 行文件内持有预览状态、异步失效和覆盖导出。四阶段显示顺序收拢以后，草稿、跨页设置和预览仍有各自生命周期。 [生成与结算调度](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/src/ui/game/GameScreen.tsx#L282-L310) · [设置合并](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/src/app/App.tsx#L362-L367) · [预览失效依赖](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/src/ui/settings/PromptInspector.tsx#L390) · [覆盖导出](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/src/ui/settings/PromptInspector.tsx#L429)
- **存档与结算。** `saveRepository.ts` 仍是 1,300 行。备份确认使用只读快照；实际导入在 Web Lock 内开启写事务，比较现状后才继续。图片确认比较仍先于该事务，结算另有锁及回执事务。纯比较独立、字节差异和循环引用保护可单独检验，导入、并发和失败回滚仍要在仓库入口验收。 [纯比较及八类集合](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/src/services/storage/snapshotComparison.ts) · [导入边界](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/src/services/storage/saveRepository.ts#L834-L855) · [结算锁与回执事务](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/src/services/storage/saveRepository.ts#L932-L954)
- **传输、观察和诊断。** `client.ts` 787 → 865 行，`runtime.ts` 461 → 501 行，二者仍承担传输与工作流衔接。三条观察路径共用 `responseObservationText`，帧回调依旧按需读取，正式正文由 `protocols.ts` 解析。文字取样和脱敏另走安全诊断入口。两套文学适配仍分别消费响应并共享 `identifyBody` 和 `UpstreamFrames`，预设交付完成条件仍须各自验证。 [JSON 读取](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/src/services/ai/client.ts#L542-L546) · [SSE 读取](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/src/services/ai/client.ts#L601-L605) · [正式解析](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/src/services/ai/protocols.ts#L259) · [诊断白名单](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/src/services/ai/responseContent.ts#L121-L129) · [文学读取](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/src/presets/spreset/readLiteraryResponse.ts#L24-L25) · [酒馆包装](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/src/presets/tavern/upstream.ts#L481-L486)
- **自定义世界、变量与提示词。** 自定义世界资料和独立模块覆盖均有入口。新增一种正式变量仍涉及存档 schema、可编辑路径、文本命令目录、命令入库及上下文选择，World 另有投影、诊断和隔离；抽出的字段定位仅返回路径。提示词仍按 manifest ID 读取 `prompts/` 并分别应用玩家覆盖，开发片段位于扫描范围之外。因此扩展一种某世界独有的正式变量仍需设计命名空间、存档版本、命令授权和历史解释。 [存档形状](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/src/domain/state.ts#L46) · [可编辑路径](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/src/domain/playerVariables.ts#L121) · [命令目录](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/src/executors/variableText/catalog.ts#L74-L76) · [World 投影与隔离](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/src/services/validation/worldOutput.ts#L314-L330) · [独立模块覆盖](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/src/prompts/loader.ts#L4-L29)

- **直接组件保护缺口。** 最终 `src/tests/` 没有直接导入 `GameScreen`、`App`、`SettingsPanel`、`PromptInspector` 的测试。阶段原文组件有直接测试，整页状态、焦点、草稿与设置同步主要依赖浏览器入口。按代码行或测试数量推不出这些页面的分支覆盖率。 [阶段原文组件测试](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/src/tests/stage-response-observation.test.tsx#L15) · [两端印章与副标题](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/e2e/archive-panel-headings.spec.ts) · [草稿和设置同步](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/e2e/settings-stage-sync.spec.ts) · [提示词查看器](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d/e2e/prompt-inspector.spec.ts)

## 最终工程风险与控制边界

静态复核固定在 `70bae25d13ce60efec0bb50e11fb95c033a79fe4`。本节未确认 P0、P1 玩家影响。浏览器失败及未执行项以本次实跑记录为准。

| 等级与状态 | 位置和证据 | 影响与建议 |
| --- | --- | --- |
| P2 · 已确认的验收缺口 | [CI 全量分片](../.github/workflows/ci.yml#L118-L155) 的 Playwright 步骤使用 `continue-on-error: true`。失败细节写入 [Summary 与产物](../.github/workflows/ci.yml#L170-L208)，另有 [双端核心门禁](../.github/workflows/ci.yml#L64-L80)。 | 全量未通过时作业仍可能显示成功。后续应由机器可读结果汇总各分片，分别显示失败、预期跳过和未执行。恢复硬门禁的时机由负责人根据首次失败证据决定。 |
| P2 · 待验证的重复计费边界 | 浏览器自动中转允许符合条件的 OpenAI 兼容请求在直连出现浏览器网络类失败后再走一次中转。授权续写经独立的单次发送路径。失败归因和自动重试依据真实传输及上游阶段，见 [传输分支](../src/services/ai/corsRelay.ts#L55-L89)、[AiClient 止损条件](../src/services/ai/client.ts#L726-L750) 和 [重试测试](../src/tests/failure-auto-retry.test.ts#L304)。 | 浏览器网络异常本身无法证明供应商未收到请求。限定普通生成和自动中转范围，在本地双 Mock 端点对照直连实际送达后响应不可读、真正未送达两种情况，分别统计两个端点的 POST。现有静态证据无法判断实际重复计费。 |
| P3 · 已知的保守拒绝边界 | [快照比较](../src/services/storage/snapshotComparison.ts#L24-L79) 比较数组自有索引与路径引用，独立的未知原型对象沿用引用比较，循环直接判为不同。[仓库公开入口测试](../src/tests/save-snapshot-comparison.test.ts#L229) 固定了独立 Map 的拒绝规则，也覆盖稀疏数组和有循环引用的原始存档。 | 可读取的普通备份沿用现有行为。未来若给原始存储范围增加 Map、Set 等结构，独立读取的副本可能无法通过覆盖确认。新增类型时提前定义比较契约，覆盖真实浏览器结构化克隆、拒绝后全库保留与可接受的恢复路径。 |
| P3 · 备份边界说明待补 | [导入快照读取](../src/services/storage/saveRepository.ts#L161-L170) 检查八类原始记录。正式覆盖在同一事务调用 [清理](../src/services/storage/saveRepository.ts#L180-L189)，其中也清理 `phoneBookPosts`。该集合包含 [小黑书本地缓存与点赞](../src/services/storage/bookCache.ts#L5-L23)。 | 八类快照保护范围与正式覆盖时重置的缓存范围有别。建议在备份范围说明和公开入口测试中明确小黑书缓存及点赞在导出、覆盖和冲突拒绝时各自的语义。此项为代码确认的范围差异，产品规则是否应调整待负责人判断。 |
| P3 · 上游隐私协议扩展风险 | [诊断白名单](../src/services/ai/diagnosticSource.ts#L4-L75) 按来源识别字段，从完整来源隐藏凭据后才取样。已知凭据覆盖原值、JSON 转义及 URL 编码，[轮换与删除浏览器用例](../e2e/error-diagnostics.spec.ts#L96) 覆盖请求快照旧密钥。 | 新协议、兼容层或字段变体需补供应商合成样本。当前控制依赖协议结构与已知凭据。评审应同时核对本地摘要、临时响应、反馈预览和实际上传载荷。此项为扩展风险，未据此认定泄漏。 |
| P3 · 核心编排技术债 | [SaveRepository](../src/services/storage/saveRepository.ts#L233) 同时承担数据库升级、备份、草稿、撤销、回执与结算。[AiClient](../src/services/ai/client.ts#L385) 同时协调传输、取消、协议解析、观察与诊断。[TurnCoordinator](../src/workflows/turnCoordinator.ts#L133) 持有整轮锁并跨阶段协调。 | 继续按事务和请求边界拆小步，先保留读写轨迹、请求次数、回调序列和正式状态的对照，再移动业务路径。规模指标本身不构成缺陷。 |

存档覆盖在写事务里重读快照，比较失败进入 `IMPORT_CONFLICT`。一次性确认、同页会话和浏览器锁后，才允许清理与写入新实例；草稿版本单调上移。正式结算在事务内核对草稿、存档版本和可选实例身份。回执重放要求提交指纹及日志对应。手动与整轮阶段请求在浏览器缺少 Web Locks 时拒绝继续，仓库原有写操作仍使用事务和 CAS。 [导入写事务](../src/services/storage/saveRepository.ts#L834-L874) · [结算与回执](../src/services/storage/saveRepository.ts#L932-L1004) · [阶段会话与 Web Locks](../src/workflows/stageGuard.ts#L74-L130)

响应的候选预览保存在专门的观察记录中。World 在回合投影上选择模块并检查覆盖权限。正式存档仅在结算阶段再次校验候选后推进。反馈对原文、公开思考、诊断样本分别应用授权和脱敏。UI 用同一个报告对象产生预览及提交数据。其中原文默认勾选，公开思考及错误片段默认关闭。 [观察记录](../src/services/ai/stageResponses.ts#L13-L15) · [World 选择与覆盖](../src/workflows/worldStage.ts#L86-L121) · [正式结算再校验](../src/services/storage/saveRepository.ts#L994-L1004) · [反馈附件](../src/services/feedback/report.ts#L125-L170) · [反馈预览与提交](../src/ui/feedback/FeedbackForms.tsx#L89-L124)

## 后续优先级

1. 先补齐固定提交上的生产构建历史存档验收。使用已锁定的 Chromium 与 WebKit 完成各 28 项及关键条件五轮，保留浏览器版本、实际检出 SHA 和日志。随后在需求获批时补真实浏览器的空槽／循环拒绝及原始数据保护端到端样本。 [历史升级工作流](../.github/workflows/storage-upgrade-verification.yml)
2. 按首次证据处理全量 E2E，产品修复、过时断言和测试时序分别立项。优先确认影响存档安全、正式结算和请求次数的失败。在同 SHA 复跑保留对照并建立逐分片机器可读摘要；何时恢复硬门禁由负责人根据稳定结果评估。 [全量工作流](../.github/workflows/ci.yml)
3. 先用 Mock 端点复核直连已送达而浏览器无法读响应的实际 POST 数，再决定自动回退是否有待修复的重复计费边界。继续保留 #352 的本地日志、预览和实际载荷断言，供应商扩展时同步补不同协议、表达变体和旧凭据取样。 [自动中转](../src/services/ai/corsRelay.ts) · [诊断发布专项](../src/tests/diagnostic-publication.test.ts)
4. 后续功能评审把存档事务、回合写入与撤回、工作流授权、响应只读观察、诊断发布和提示词完整请求作为独立契约。新增自定义世界变量时先厘清数据所有者、迁移和命令授权，再讨论入口的进一步拆分。 [存档仓库](../src/services/storage/saveRepository.ts) · [完整请求基线](prompt-request-baseline.md)

本 PR 的提交范围为审计报告及证据文档。本轮未修改生产源码、提示词、基线、测试配置、断言、版本或发布记录。历史运行、自本轮 SHA 实际执行和静态风险的证据均按原出处保留，报告等待负责人复审。

## 历史存档跨浏览器补充验收（2026 年 12 月 9 日）

原审计固定在 `70bae25d13ce60efec0bb50e11fb95c033a79fe4`，本地锁定浏览器下载遇到 HTTP `403 Domain forbidden`，因此上文仍保留 Chromium 48 次、WebKit 48 次未执行的记录。本次最新 `main` 为合并 #354 的 `147ba88917a35a3f84dbb0eb2b77c4bd7f996067`。两个基线之间只有审计文档变化。补充 PR 的范围为历史升级工作流和本段记录，生产源码、存档格式、测试与夹具、依赖锁和提示词请求基线的差分均为空。 [原审计基线](https://github.com/WJT111222/HeiJinWangChao/commit/70bae25d13ce60efec0bb50e11fb95c033a79fe4) · [本次基线](https://github.com/WJT111222/HeiJinWangChao/commit/147ba88917a35a3f84dbb0eb2b77c4bd7f996067) · [#355](https://github.com/WJT111222/HeiJinWangChao/pull/355)

### 生产构建与历史矩阵实跑

GitHub Actions 手动运行使用工作流提交 `67c87579880167133d98452c4a3eaa98e49ce5a3`。两端日志的 `Checkout SHA` 均为被测 `main` 提交 `147ba88917a35a3f84dbb0eb2b77c4bd7f996067`。两端使用 Node `24.22.3`，由 `npm ci` 安装 Playwright `1.64.1`，运行官方锁定浏览器安装命令。每端均用 `npm run build` 构建，并以生产 `dist` 预览服务运行原测试。 [手动验收运行](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48215724356) · [历史浏览器配置](../scripts/browser/playwright.config.ts)

| 浏览器与锁定版本 | 生产构建 | 完整专项 | 五轮验证 | 通过 | 失败 | 跳过 | 未执行 | 作业 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Chromium `156.0.8078.4`，revision `1248` | 通过 | 28/28 | 20/20 | 48 | 0 | 0 | 0 | [日志](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48215724356/job/148002902500) |
| WebKit `27.2`，revision `2370` | 通过 | 28/28 | 20/20 | 48 | 0 | 0 | 0 | [日志](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48215724356/job/148002902264) |
| 合计 | 两端通过 | 56/56 | 40/40 | **96** | **0** | **0** | **0** | [实际运行](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48215724356) |

本轮安装、构建、浏览器启动和业务测试均成功。没有失败日志或失败专用产物，原工作流仅在失败时上传 `test-results/`。#355 的原 PR 路径触发也在合并候选 `d9e7680359e1892f507c5a993d0de3dbccfed257` 实跑通过两端各 28 项和 20 次复验。该次运行单独验证原触发入口。 [PR 原触发运行](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48215811674)

本轮名单实际枚举 56 项完整专项和 40 项重复验证。每端完整专项包括生产首页及世界书各一个首次打开、22 个历史数据库夹具、未知旧纸条、升级诊断、两个异步迁移失败回滚。五轮各选两个首次打开、`saves-3a89994f (V4)` 和未知旧纸条，共四个身份各执行五次。V4 是该夹具的 IndexedDB 版本，夹具的游戏存档内容版本为 V9。当前存档库为 IndexedDB V13，当前游戏存档内容为 V14。 [历史用例与断言](../e2e/storage-upgrade.browser.ts) · [数据库版本](../src/services/storage/saveRepository.ts#L70) · [内容版本](../src/domain/state.ts#L44)

### 原始记录与覆盖边界

- 历史浏览器矩阵按真实 IndexedDB 主键核对合成的旧存档及草稿，保留旧于 V10 的原记录，验证旧纸条及小剧场索引回填、世界书和图片设置、失败回滚。测试中原始存档与草稿内容符合原样保留断言，预期的结构升级和回填单独检查。使用独立浏览器上下文和虚拟夹具，没有接触玩家数据库。 [原始记录](../e2e/storage-upgrade.browser.ts#L85) · [升级诊断与回滚](../e2e/storage-upgrade.browser.ts#L149)
- 历史浏览器存档夹具的内容为 V2、V6、V9、V10、V11。V10–V13 旧档读入 V14 后的生日、比较与撤回逻辑另由生日专项验证。历史夹具的回执仓库为空，现有存档单测另外覆盖非空回执、实例身份、备份冲突及原始数据保护。 [历史夹具](../src/tests/fixtures/storage-history.json) · [生日迁移](../src/tests/people-and-location-writes.test.ts#L74) · [历史回合比较与撤回](../src/tests/turn-comparison.test.ts#L87) · [存档覆盖与实例身份](../src/tests/save-backup.test.ts#L230)
- 历史浏览器测试操作首页、设置和 IndexedDB，未进入模型生成流程，也未配置模型凭据。原测试没有逐请求计数，本轮没有该项网络观测证据。双端核心的模型路径沿用既有 Mock。

### 工程回归与手动入口

本地 Node 为 `24.19.0`。本地检查使用仅增加验收工作流的 `67c87579`，PR 第一次工程和核心作业使用合并候选 `d9e7680359e1892f507c5a993d0de3dbccfed257`，两棵树相同。历史生产矩阵依上文实际检出的 `147ba889` 统计。

| 检查 | 实际结果 |
| --- | --- |
| `npm run check` | 312 个文件、7205 项通过，0 失败、0 跳过。本地及 PR 工程作业通过 ESLint、TypeScript 和生产构建。 [工程日志](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48215811634/job/148003204875) |
| `npm run prompts:check` | 6 个文件、134 项通过，0 失败、0 跳过。 [提示词专项日志](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48215811256/job/148003202282) |
| 既有存档和生日单测 | 存档专项 12 个文件、262 项通过，生日及回合比较 2 个文件、37 项通过，均无失败或跳过。 |
| 双端核心 Chromium | 78/78 通过，桌面、手机各 39 项，0 失败、0 跳过。Chromium revision `1248`。 [作业日志](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48215811634/job/148003204664) |
| `git diff --check` | 通过。 |

双端核心中的损坏存档用例同时通过原始导出和收藏保护断言。用标准备份恢复后，历史元数据及二进制内容保持原值，模拟请求调用和浏览器 POST 均为零。 [原始数据保护与备份恢复](../e2e/history-saves.spec.ts#L104)

历史升级工作流保留原 PR 路径触发及 `contents: read`，测试失败仍令作业失败，原失败产物规则保留。使用 `--ref` 选择包含手动入口的工作流分支，留空 `commit` 时两个作业都使用触发时的 GitHub 事件 SHA。要验收其他提交，可指定同仓库完整 SHA，两端同时固定到该提交。目标分支还没有手动入口时，可在已有入口的分支触发，并传入目标分支的完整提交 SHA。查看证据时，以每个作业输出的 `Checkout SHA` 为准。入口合并后，可按以下形式运行。 [历史升级工作流](../.github/workflows/storage-upgrade-verification.yml)

```sh
gh workflow run storage-upgrade-verification.yml --ref main
gh workflow run storage-upgrade-verification.yml --ref main \
  -f commit=147ba88917a35a3f84dbb0eb2b77c4bd7f996067
```

**原历史升级专项的验收缺口已补齐。** 两个浏览器的全部 56 个适用测试和 40 次重复验证在实际指定提交上通过。上文列出的历史覆盖边界仍适用，原收官报告的其他全量浏览器结果及后续治理事项保留原结论。

## 自动跨域中转的交付不确定与重复发送验证（2026 年 12 月 9 日）

**原 P2 风险已在锁定 Chromium 上复现为供应商收到两次生成 POST。** 以 `0304607cc1543ab4b2a9f5157750bdec64589686` 为主线基线。测试先行提交 `d184b7d727395f43f8038c41a4bc1897ec3ab73c` 和 `fb988faf6cf8e625d28c0cbd75c6bf3a51fe41de` 保持旧生产代码。真实 HTTPS Mock 使用仅测试的本地域名映射与证书公钥钉扎，游戏同源入口调用真实 `aiRelay`，转发适配器只连到这个 Mock。预检、POST、响应可读性和断连均由浏览器和本地服务实际处理。未使用真实供应商或验证真实扣费。 [测试入口](../e2e/relay-duplicate-post.spec.ts) · [TLS 与同源 Mock](../e2e/helpers/relay-https.ts) · [双端旧行为](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48325618888)

### 供应商实收与转发前后对照

下表每格适用于桌面和手机、扩展自动重试关闭和开启。每个样本一次操作。记数顺序为「浏览器直连 POST 尝试／供应商 OPTIONS 状态／中转入口 POST／实际转发／供应商实收 POST」。直连尝试由浏览器请求事件记录，实收以 Mock 服务读取完整请求体为准。

| 条件 | 旧实现 | 修复后 | 观测 |
| --- | --- | --- | --- |
| 直连正常 | 1／204／0／0／1 | 1／204／0／0／1 | 返回 200 和正常结果，供应商请求体与旧实现一致。 |
| OPTIONS 拒绝 | 1／403／1／1／1 | 1／403／0／0／0 | 直连没有到达供应商，旧实现通过中转收到 200。浏览器一侧的网络异常仍属于无法确定交付的错误。 |
| POST 已到达，200 无正确 CORS 许可 | 1／204／1／1／2 | 1／204／0／0／1 | 旧实现同一操作经直连及中转各收到一份，两个请求体逐字节相同。修复后保留失败等待玩家。 |
| POST 已读取，连接随后中断 | 1／204／1／1／2 | 1／204／0／0／1 | 旧实现再次转发字节相同的请求得到 200。修复后停止。Mock 主动关闭预检连接，使用独立的 POST 连接区分应用层中转重发与浏览器连接重放。 |

旧双端 16 项中，4 项正常直连通过，12 项命中改造前行为。其中 8 项实收 2 个 POST，4 项被拒绝预检后仍走中转。日志逐项包含合成标识、完整请求体、状态和端点次数，以及游戏自动重试调度追加的次数。最初一轮测试环境因 Chromium 的通配域名规则拦了本地页面，同时 lint 报测试参数未使用。修正隔离规则后的 `fb988faf` 提供正式复现。 [旧桌面关闭](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48325618888/job/148379789617) · [旧桌面开启](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48325618888/job/148379789371) · [旧手机关闭](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48325618888/job/148379789493) · [旧手机开启](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48325618888/job/148379789459) · [初次环境失败](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48324964436)

### 路线选择、重试与数据保留

- 旧 `auto/off` 及默认值继续保存为原来的浏览器偏好，控制模型列表的 GET 自动回退与本站中转许可。普通生成默认直连，已有渠道无需改写。玩家可保存单个渠道的「通过本站中转发送生成请求」，在第一次生成或测试回复前选定路线。选了中转但目标不合格或许可已关闭时在发送前报告配置问题。渠道、模型和密钥继续取自请求快照。 [渠道设置](../src/ui/settings/AiConnections.tsx) · [中转兼容说明](AI_CORS_RELAY.md)
- `fetchWithRelay` 对 POST 只发送选中的目标。未获得可读响应时保留 `network` 或 `timeout` 分类，通过 `AiError` 和 `manualRetryOnly` 标记手动恢复。`operation` 保留该错误对象，文学宿主传回同一上游错误，Variables 的阶段错误转换复制手动标记，`stageRetry` 也识别对应字段。只有已发 POST 在响应头前超时时才归入本次交付不确定边界；取消及原有明确 HTTP、收到响应后断流和读取超时策略保持原规则。GET 分页和模型发现独立处理。 [传输](../src/services/ai/corsRelay.ts) · [AiClient](../src/services/ai/client.ts) · [文学宿主](../src/presets/tavern/backend.ts) · [变量诊断](../src/services/validation/variableDiagnostics.ts) · [阶段自动重试](../src/workflows/stageRetry.ts)
- 游戏在 Variables 真实送达但响应不可读时保留已通过的 Story 和 Entities，正式状态及原回执数不变。刷新与第二标签进入均零新增 POST。玩家核对用量后保存中转设置，明确点击继续后只补 Variables、World。断点续写仍消费一次 ConfirmedTransmission，小猫之神、手机私聊、小剧场、生图提示词及已有 `singleTransport` 路线保持原保护。HTTPS、安全目标资格、请求体、鉴权、跳转和 Worker 的单次上游发送实现均无差异。 [游戏用例](../e2e/relay-duplicate-post.spec.ts) · [授权](../src/workflows/legacyContinuation.ts) · [Worker](../src/aiRelay.ts)
- 修复候选 `66b78575` 的首轮完整游戏验证发现两项需要纠正的问题。新字段当时未计入设置的未保存变更；一个新增断言把草稿既有的 `retryable` 元数据误当成自动重试决定。后续加入路线字段的保存判定，并同时检查运行诊断的未自动重试、实收计数和人工恢复。保存路线与恢复在锁定双端重新测量。 [首轮失败记录](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48327659949) · [手机失败日志](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48327659949/job/148387115126) · [后续修订](https://github.com/WJT111222/HeiJinWangChao/commit/4ba974ec)

浏览器自身的连接级重放、供应商内部的幂等与账单规则超出应用层控制。断点续写已记录 Chromium 有可能在复用的 HTTP/1.1 连接上重放请求。本次结果验证的是应用发起的路线及自动重试授权边界。 [已有单次续写传输测试](../e2e/story-continuation-transport.spec.ts)

### 正常请求基线

从主线等树工作区和修复源码分别捕获。四协议共 72 次 Mock 请求、6 组缓存前缀、24 条记录，解压后的 31,891,513 个 UTF-8 字节与固定基线完全相同。正常直连的完整 messages、序列化正文、模块与缓存前缀均一致。玩家新选用中转时，变化为浏览器请求目标切换到同源 Worker，再以原有协议转发。DeepSeek Variables 单测逐字节对照直连与中转正文。 [请求基线规范](prompt-request-baseline.md) · [现用基线](../src/tests/fixtures/prompt-request-baseline.json.br) · [直连与中转正文对照](../src/tests/cors-relay.test.ts)

### 正式结算、回执及人工恢复

以下为第一轮锁定浏览器两端各自的实际结果，正式回合从 1 起。正常操作会提交四个不同阶段，每个阶段各一次 POST。取消操作中的供应商连接停在已受理、尚未返回的状态。

| 工作流 | 玩家发送或恢复操作 | 直连尝试／预检 | 中转入口／实际转发 | 供应商实收 | 正式回执 |
| --- | ---: | --- | --- | --- | --- |
| 正常直连 | 1 | 4／4 次 204 | 0／0 | 4 个直连，全部 200 | 1 → 2 |
| 预先选用中转 | 1 | 0／0 | 4／4 | 4 个中转，全部 200 | 1 → 2 |
| Variables 返回不可读后主动恢复 | 2 | 3／3 次 204 | 2／2 | 首次直连 Story、Entities、Variables。再授权后中转 Variables、World。 | 1 → 1 → 2 |
| 发送后取消 | 1 | 1／1 次 204 | 0／0 | 1 个直连 Story | 1 → 1 |

刷新和新标签页检查发生在恢复前，保持正式存档、合法候选和回执，供应商实收停在 3 次。设置界面保存时也保持 3 次。恢复后刷新仍停在 5 次，结算只新增一条回执。 [桌面实收与回执](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48328553656/job/148390315100) · [手机实收与回执](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48328553656/job/148390314898)

### 锁定浏览器验收与首跑记录

定向测试固定在生产修订 `4ba974ec8397e4e8ec3fcc6eec4ca07c39918877`。GitHub Actions 使用 Node `24.22.3`、锁定依赖中的 Playwright `1.64.1`、Chromium `156.0.8078.4`（revision `1248`）。按照现有配置开启桌面与手机项目，Playwright 重试为零。临时选择专项与打印 Mock 证据的工作流改动随后还原，PR 的工作流净差异为空。

| 验收 | 通过 | 失败／跳过／未执行 | 运行 |
| --- | ---: | --- | --- |
| 真实中转风险、第 1 轮 | 26 | 0／0／0 | [四分片](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48328553656) |
| 真实中转风险、第 2 轮 | 26 | 0／0／0 | [四分片](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48329189270) |
| 真实中转风险、第 3 轮，第 2 次作业执行 | 26 | 0／0／0 | [四分片](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48329194965/attempts/2) |
| 流式阅读、流式可靠性与文学交付 | 98 | 0／0／0 | [四分片](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48329028269) |

第 3 轮第一次执行中，3 个分片 20 项通过，另 6 项因 Ubuntu 系统依赖安装返回退出码 100 未执行。重新运行同提交，记录见上表。最早修复候选的三轮双端均为 22 通过、4 失败，详情见上文两项整改。正式三轮的 Playwright 日志均无测试级重试。 [第 3 轮原安装错误](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48329194965/job/148392627795) · [最早首跑三轮](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48327659949) · [第 2 轮原结果](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48327670038) · [第 3 轮原结果](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48327679327)

`1118 held-finish` 两端各实收 1 个带工具交付的 POST。结束信号后仍等待尾帧关闭（本次桌面约 3,072 ms，手机约 3,055 ms），候选可用，正式回合从 1 到 2，回执从 0 到 1。两端失败诊断列表均为空。 [桌面出站与结算](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48329028269/job/148392033566) · [手机出站与结算](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48329028269/job/148392032732)

相关浏览器回归枚举 18 个文件、460 项，覆盖自动重试、断点续写授权与传输、Memory 批次与异常续跑、匿名反馈和诊断、AI 渠道与模型列表、设置持久化及关键阶段授权。首次 440 项通过、4 项失败、16 项按现有规则跳过。四项是两个双端设置用例。测试回复断言仍寻找旧的 `CORS` 字样，实际已显示交付未知及核对用量提醒。更新后同时检查告知文案、凭据误判和一笔网络失败的 POST。另一用例在手机从协议选择层返回时未录入密钥，桌面首跑在模型分配部分触及整项时限，保留原断言并添加所选协议、关闭浮层、准确焦点和密钥已输入的等待条件。 [完整首跑](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48327696448) · [桌面日志](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48327696448/job/148387241715) · [手机日志](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48327696448/job/148387241671) · [设置断言](../e2e/ai-settings.spec.ts)

同一生产修订 `4ba974ec` 的 18 文件复验为 **442 通过、2 失败、16 跳过、0 未执行**。两端多渠道用例均已通过，仅测试回复的旧 `CORS` 断言仍在两端失败。之后的 `65f9d736` 只调整这一个设置测试文件，并将新版告知和单次 POST 加为断言。双端完整设置文件四分片各通过 9 项，合计 **36/36**，0 失败、0 跳过、0 未执行。 [完整定向复验](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48329786289) · [仅调整测试的提交](https://github.com/WJT111222/HeiJinWangChao/commit/65f9d73624b2929a10f7b7037e60e54865a342b6) · [设置完整复验](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48333308506)

### 工程检查与范围

- Node 24 `npm run check` 通过，312 个文件、7,211 项测试全部通过。包括 ESLint、主势力提示词同步、提示词预算、命令目录、TypeScript 和生产构建。自动中转、Worker、AiClient、错误诊断、自动重试、流式可靠性 7 个定向单测文件合计 201 项通过。 [Node 24 工程作业](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48331455166/job/148400805045)
- `npm run prompts:check` 本地 Node `24.19.0` 实测 6 个文件、134 项通过。四协议基线、来源锁、提示词、模型协议适配、存档格式及版本未改。 `git diff --check` 通过。
- 双端核心 `@core` 78/78，桌面、手机各 39 项。 [核心关卡](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48331455166/job/148400805678)
- 保留原收官审计的 P2 风险记录及原始全量统计。本次仅验证 Mock 供应商实收及应用层发送行为，没有调用真实模型。本次没有重新运行完整 `e2e/` 矩阵。
