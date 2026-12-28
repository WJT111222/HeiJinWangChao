# 第三阶段 07 · 撤回、历史读取与旧回执清理

关联 [#371](https://github.com/WJT111222/HeiJinWangChao/issues/371)。开发分支 `refactor/phase3-07-save-undo-history`，基准 [6ab6ca68](https://github.com/WJT111222/HeiJinWangChao/commit/6ab6ca68272855988fb2142b3ee223816bb3701e) 完整 SHA 为 `6ab6ca68272855988fb2142b3ee223816bb3701e`。该合并提交包含 #495 的 `870c557f`，两者的树均为 `37d50260da11cf7d31b971c092e6b307361a16c0`。

## 入口和边界

`src/services/storage/saveRepository.ts` 从 1,058 行变为 968 行。五个异步入口直接将已有连接与原参数交给 `saveUndoOperations.ts`（132 行）。`TurnUndoRequest` 原样迁入并从原路径按类型导出。公开的 `TurnUndoResult` 仍继承 `TurnCommitResult`。既有构造、子仓库、历史入口和数据库打开流程不动。内部函数没有仓库实例参数，也没有新数据库连接、缓存或会话表。

用 TypeScript 解析基准与开发版，49 个公开方法签名逐字相同，包括静态方法、默认值、可选参数与返回标注。逐成员核对其余方法体和属性。将连接参数还原为原连接并展开回执辅助函数后，五段事务实现的语法标记一致。检查新模块可达的相对 TypeScript 导入，未找到返回仓库或新模块的循环。保存了独立脚本 `verify-api.cjs` 和记录 `api.log`。

| 方法 | 原仓库行 → 新模块行 | 事务与对象存储 | 请求与结果 |
| --- | --- | --- | --- |
| `undoStatus` | 491 → 33 | 只读 saves、saveControls、turnUndo | 解析 ID，读正式档并做内存投影。inspectUndo 读控制行与 saveId 索引的所有键。按原链返回数量、字节、上限、输入、暂停、提示和不可用原因。 |
| `recentStoryActions` | 498 → 40 | 只读 saves、saveControls、turnUndo | 读正式档，比对去除日记数据后的指纹，变化抛 DRAFT_CONFLICT。读控制行并核对日志连续后缀，按 slice(-windowSize) 顺序逐个取物理快照。断链返回空原型空表，单行不匹配仅略过该行。窗口为 0 时沿用原切片语义。 |
| `turnComparison` | 519 → 61 | 只读 saves、drafts、saveControls、turnUndo | 先读正式档，去日记指纹不同返回 stale。readTurnComparison 读取控制行，必要时复读控制行、查询索引、读取快照及撤回后的草稿。保留 missing、chain、corrupt 与可用前态。仅内部比较的 ZodError、SyntaxError、DataError 折为 corrupt。 |
| `saveUndoInput` | 532 → 74 | 读写 saves、drafts、saveControls | 字符串上限 100000，空白和换行不裁剪。先读正式档，必要时同事务兼容补写，再读完整草稿并核对指纹和待行动条件。读控制行核对 memoryPaused 后只写回填输入。草稿与正式 revision 不推进。 |
| `undoTurn` | 544 → 86 | 读写 saves、drafts、turnReceipts、turnUndo、saveControls、workflowInspection | 仍由 workflowTimelineStores 和 inspectionTransaction 管理。含重放分支，顺序见下文。 |

三个查询都不占阶段会话，也不补写或消费恢复点。读档迁移、生日锚点、已删除人物与历史场景、同一时刻的偏移比较仍由原投影和 `turnUndo.ts` 处理。所有入口沿用 `idb.transaction` 等待 complete，单个请求 success 不代表成功。错误先等待事务结束，再按原分支向外传播。兼容补写与其后的写请求一起回滚。

调用方仍是 `TurnUndoControl`、`useTurnComparison`、`GameScreen`、`HistorySaves` 和浮生的 `actions/workflow.ts`、`storyTools.ts`。正文生成在 `storyStage.ts` 按原预设条件读取玩家行动，独立预览在 `promptInspectorState.ts` 取相同来源。行动来自当前后缀里经核对的快照输入，不从正文或摘要推断。没有改动组装、模型、预设、世界书或界面。

## 自动撤回的执行次序

1. 检查取消，解析存档、版本和操作号，申请同页阶段会话。沿用 `heijin.turn:<saveId>` 的 ifAvailable 行为。浏览器未提供 Web Locks 时自动撤回仍依靠同页会话和 IndexedDB 一致性核对。存在 API 但锁忙或 API 抛错时保留原错误。
2. 进入锁和写事务，检查会话，读取并按原条件兼容补写正式档，读取草稿及控制行，再查取消信号。先核对可选实例，省略与显式 null 保持区别。若 lastUndo 命中，同一 revision 和草稿 ID 才能重放，返回当前输入，不再消费快照、建草稿、删回执或通知。重放沿用原读写事务。
3. 非重放依次核对正式 revision、可选人物管理版本、草稿指纹和控制行。restoreSnapshot 再读控制行、索引与末点，验证历史前缀并恢复。沿用当前人物管理选择、城市资料、有效日记及任务。游戏时间可以回退，正式 revision 为当前值加一。删去该点、弹出描述，清除旧正文来源、推进 epoch、暂停记忆、恢复原输入。
4. 检查绑定，创建新的普通草稿，保留阶段开关及默认值。按原规则区分 keep、discard 和未选择，恢复私聊、合并动态并核对候选。依索引逐条删旧回执，设置 lastUndo，按控制行、正式档、新草稿的顺序写入，最后由 restoreTurnInspection 保留仍匹配回合与版本的诊断。正式提交写入的 appliedCommands 随恢复前态保留。
5. 主事务完成且退出锁后，只有首次成功撤回发送图片时间线通知。会话在 finally 释放。冲突、取消、异常与中止不发成功通知。旧记忆结果依原 epoch 核对，重新绑定行动后旧撤回依据失效。

可选诊断普通读错保持原记录，普通写错不阻断业务，读取时继续按所有者、代次和当前日志过滤。只有原尝试已回滚、诊断请求被中断、没有主动取消且错误属于原允许集合时，才沿用去除诊断库的第二笔事务。业务写失败、主动取消、末笔成功后单纯中止均不增加重试。相关实现保留在 `updateInspection.ts`。

## 手动历史、回执与其他事务

`turnReceipts.ts` 的 `clearTurnReceipts(tx, saveId)` 只接收已有事务和物理键。按 turnReceipts 的 saveId 索引 getAllKeys，依返回顺序逐条 delete，不创建事务、不处理错误、不改结算记录。三处调用共享同一实现。

- 自动撤回仅消费末点，保留其余有效后缀及手动收藏。自动恢复点仍由 `recordUndo` 按最多 5 条、64 MiB 逻辑字节维护。
- `history/repository.ts` 的历史恢复仍先消费一次性确认，在会话和必需的浏览器锁内解码。主库事务复核当前档和所选来源，删除纸条、清理全部自动恢复点及回执，写入正式档、草稿、新实例控制行并恢复共有诊断。无论预览的是自动节点还是手动收藏，确认回溯都建立新时间线，保留当前官方世界书偏好。历史编码、预览和导出未改。
- `saveLifecycle.ts` 的 deleteRecords 在草稿及诊断删除后、清理自动恢复点之前调用。普通删除与不可读删除各保留 17 库写事务及自己的保护条件。备份覆盖仍在原 15 库事务内复核八类原始快照后调用 deleteRecords。中止不恢复事务外已消费的历史或备份确认凭据。

`commitTurn` 保留在仓库。回执摘要及重放、世界观确认、正式结算、配额回退、日记任务和回执生成均未迁移。数据库 V22、存档 V17、普通备份最高 V10、原始导出 V1、正式版本 V1.5.0 未变。

## 等价性与回滚证据

基准测试副本由基准提交直接导出，仅放入新增公共入口测试及扩展后的诊断测试。两边相同 33 文件的 SHA-256 清单一致，基准和开发各通过 673 项。另在开发版直接调用两个新模块，通过 2 项，验证传入连接、读写范围、复合物理键与外层事务中止。上述测试与工程全量有重叠，不相加。

- `src/tests/save-undo-contracts.test.ts` 覆盖单行不匹配、断链、损坏控制行、连续编辑与十万字符边界、V14 内存投影与兼容补写回滚、重放及同版本备份替换。
- `src/tests/workflow-inspection.test.ts` 增加 5 项，核对诊断读写请求错误、诊断中断与主动取消的事务数、保留原值和可见范围。
- `src/tests/save-undo-operations.test.ts` 直接使用打开的数据库连接，不构造 SaveRepository。
- `src/tests/save-undo-atomicity.test.ts` 的 16 项分为下表的 14 个末笔中止和两项独立请求错误。每项先把 17 个对象存储的键值复制到成功对照库，跑通同一入口，逐条核对真实顺序。故障库在实测末笔的 success 事件中中止所属事务，核对 success → abort → 拒绝，必要时中间释放锁。调用方得到 DataError / TRANSACTION_ABORTED。每次核对完整键值、其他档、会话再取得、通知次数与事务范围。

| 入口及分支 | 成功对照的末笔请求 | 项数 |
| --- | --- | ---: |
| undoStatus | turnUndo.saveId.getAllKeys | 1 |
| recentStoryActions | 第二次 turnUndo.get | 1 |
| turnComparison 普通、撤回后 | turnUndo.get、drafts.get | 2 |
| saveUndoInput 含城市补写 | saveControls.put | 1 |
| undoTurn 重放 | saveControls.get | 1 |
| undoTurn 无诊断、保留、清除 | workflowInspection.delete、put、delete | 3 |
| 历史恢复手动和自动来源 | workflowInspection.delete | 2 |
| 普通及不可读删除 | saves.delete | 2 |
| 备份覆盖，不含草稿和媒体 | saveControls.put | 1 |

另外两项在第二次删除回执及三条回执全部删除后的 saves.put 注入异步请求错误，原错误传播，整笔回滚。它们没有计入末笔中止。在额外的隔离测试副本仅于断言通过后输出观测数组。两版各 32 行事件记录（16 对），直接比较相同，见证据包 `atomic/before.jsonl`、`atomic/after.jsonl` 与 `atomic/capture.sh`，SHA-256 同为 `3336d17f7bb5f2761ad5883a461ab6a40e6da5442d184455127de76177165d9a`。

### 独立采样

证据包 `probe/r3` 保存合成数据采集原件。两版均由相同探针、时钟、UUID 与随机序列驱动。11 组流程 246 步，含准备和故障注入，其中五入口共 65 步。每步记录前后主库 17 个对象存储的键值、结果或错误、事务范围、请求顺序、锁、会话与通知。计 464 笔主库事务、2,020 次请求调用，包含预期中止，不计采样自身快照读取。

基准、基准复测与开发版受控记录均为 6,309,321 字节，直接 cmp 相同，SHA-256 均为 `63f03f5b9ff8f256da9247f63bcbc50a7b73fa76f2c052b012d47b6df848c78e`。另保留两版自然运行原件，事务和事件顺序、异常与请求结构一致，时钟、随机身份、键的枚举顺序及派生摘要和压缩内容会变化。自然样本未用来替代受控原件。

### 双端真实页面

使用仓库原有 Chromium desktop、mobile 项目和合成存档。未修改 spec、时限或重试。每端以 1 个 worker、零重试执行 `e2e/turn-undo.spec.ts:110` 同一用例 5 次，均通过。桌面各轮用时 10.8、9.9、9.3、10.7、10.8 秒，手机各轮 12.3、12.5、12.1、13.7、11.6 秒。保留每轮 PNG 和 Trace。共核对 50 次撤回，正式回合由 7 递减至 2，恢复点由 5 递减至 0，每步旧回执清空，编辑后刷新仍回填，未发生模型 POST。

`e2e/turn-undo.spec.ts:127` 双端通过。主动重发后实际 Mock 顺序为 story、entities、variables、world，注入场外响应格式错误后仅补发 world。失败时正式档停在第 2 回合，恢复后只推进一回合、现金只扣 100，只有一份新回执，旧分支 ID 未复活，刷新后正式状态一致。以上两组共 12 份 Trace 另由 `trace-review.py` 复核网络及页面读出的存储状态。

## 首次异常和复验

- 一份测试准备副本漏带 Vite 配置导入的 experiments，补入同提交文件后首次实际执行通过。扩展原子性测试时漏改一个测试变量名 inputStores，14/15，修正测试变量并纳入自动来源历史恢复后，基准及开发版均 16/16。
- 独立采样在第二条回执删除成功后主动中止，又调用同一 store 的下一次 delete，基准实际抛 TransactionInactiveError（0）。探针原先预计 InvalidStateError（11），按实测精确核对类型与代码。该场景与末笔中止不同。静态对比脚本的词法扫描把模板字符串后的代码误作文本，改用 TypeScript 语法树读取标记后逐项一致。保留初始日志，未改业务或历史断言。
- 额外核对基准预算时，临时副本缺少 HTML 入口且与另一 Vite 进程争用端口。补上基准文件后独立复核，包含 18 条字数差异提示的完整预算输出与开发版逐字相同。

## 工程与验收记录

已执行 `npm ci`，单独执行 `npm run prompts:check`（6 文件、141 项通过）。`npm run check` 通过文件名、ESLint、组织提示词、提示词预算、470 个文件共 10,482 项单元与集成测试、命令目录、TypeScript 和生产构建。浏览器关键路径用例的源码与基准为同一 Git blob。补充定向验收选取原撤回、容量、总结、收藏、历史时间线、回合变化、备份、工作流和回合协调器九份 spec 的相关用例。

## 验收边界和回退

本地使用 Node 24.22.3、锁文件和系统 Chromium 154.0.8037.57。存储故障注入基于 fake-indexeddb，页面测试覆盖真实浏览器的 IndexedDB 和 Mock HTTP/SSE，不能推断其他设备的物理容量、崩溃耐久性或实际模型表现。未改依赖、CI、测试时限、重试、提示词或正式请求基线。

普通 CI 的最终作业、双端核心关卡、定向浏览器补充记录及提交统计见本 PR 正文和随附验收包。目录内不提交合成数据库转储、Trace 或大体积截图。严格全量验收需总协调另行授权。本次未触发。

需要独立回退时，在目标分支上通过单独的回退 PR 撤销本次代码、测试和文档。若按合并提交纳入主线，使用 `git revert -m 1 <本 PR 合并提交>`。若只纳入单提交则直接 revert 该提交。一并还原历史和删除调用点，复跑 33 文件公共入口对照、末笔中止、双端撤回及工程检查。没有版本迁移，无需降级或清空数据库。
