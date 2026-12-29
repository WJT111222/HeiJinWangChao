# 第三阶段 09 · 正式回合结算、幂等回执与存储配额降级

关联 [Issue #371](https://github.com/WJT111222/HeiJinWangChao/issues/371)。分支 `refactor/phase3-09-save-turn-commit`，目标 `main`。基准 [898e9e15904809ce6b5186a4904f3e7eb6cd4870](https://github.com/WJT111222/HeiJinWangChao/commit/898e9e15904809ce6b5186a4904f3e7eb6cd4870) 的树为 `f6413e0b461773c0219eaf39c2602ed197cb59b2`，与 #497 获批候选同树，包含 #498 修复。

## 入口与依赖

[saveRepository.ts](../../../src/services/storage/saveRepository.ts) 从 655 行变为 503 行。原异步方法继续接收 `TurnSubmission`、可选实例和可选日记参考轮数，返回 `Promise<TurnCommitResult>`。新 [saveTurnCommit.ts](../../../src/services/storage/saveTurnCommit.ts) 共 183 行，持有完整结算实现、内部 ReceiptSchema 和原结果接口。原路径按类型导出 TurnCommitResult，TurnUndoResult 仍在原处继承它。

仓库传入已有连接、原同步候选校验函数及绑定当前仓库的世界观清理回调。校验的调用和失败诊断都在新模块的写事务内，备份导入仍调用同一个私有清理方法。新模块不接收仓库实例，不持有缓存，不打开主库。校验器的静态依赖留在门面，原因见下文首次检查记录。

## 基准调用、事务与副作用

审计基准为 898e9e15904809ce6b5186a4904f3e7eb6cd4870。行号指该版 SaveRepository。下列边界在迁出时保持不变。

|先后|范围及条件|调用、异常及副作用|
|---|---|---|
|进入|自动 automaticTurn 等 TurnCoordinator.generate 结束。手动由 GameScreen 使用当前稿|传完整提交、实例与日记参考轮数。380 行先解析 TurnSubmissionSchema 并 draftForStorage，再 reserveStageSession。同页忙报 STORY_BUSY。|
|锁内准备|withBrowserLock 使用 heijin.turn:存档ID 与 ifAvailable，未传 required|有锁 API 但取不到报 STORY_BUSY，进入回调前 API 故障沿用 concurrency_unavailable。无 API 仍可进入。fingerprint 输入按原始 draft 是否自有 useEntityStage 分支，旧稿用原 draft，UTF-8、SHA-256、小写 hex 不变。随后按原 storySourceHash 计算正文及该版正文失败记录的来源摘要。|
|预读|turnReceipts、saveControls 只读|复合键取回执，真值直接结束，否则取控制行的 storyOrigin。事务 complete 后仅当来源摘要相符才在附属库恢复并复验世界观。缺失、失效或读取失败沿用世界书错误。随后取一次随机下一 ID，重放也经过此处，配额降级复用该值。|
|每次正式尝试|workflowTimelineStores 读写，依次 saves、drafts、turnReceipts、turnUndo、saveControls、workflowInspection|session.check 后 readStoredState 读取正式档，可能同笔兼容补写。读并解析实存草稿，expectedInstance 省略才跳过身份检查，显式 null 和字符串都重验，替换报 DRAFT_CONFLICT。随后在写事务内重新取回执。|
|已有回执|相同写事务，先解析再匹配|摘要不同报 TURN_CONFLICT。原日志回合及版本、后继 ID、当前草稿归属、基准版本或未结算条件不符合报 CORRUPT_RECEIPT。合法重放返回最新正式档及当前草稿、replayed 为 true，不重算、不创建草稿或任务、不清理。|
|新回合|相同写事务|先比草稿完整指纹，再比正式版本，分别报 DRAFT_CONFLICT、REVISION_CONFLICT。读取诊断，validateTurnCandidates，重读控制行，比 owner、来源存在性、实例、完整来源指纹和摘要。来源不符报 worldbook.unbound。inspectDraft 后 settleTurn。原校验和结算 catch 保留 commit_validation 附件，下一 ID 已入历史报 DUPLICATE_TURN。|
|组装和写入|相同写事务，业务计算同步|createTurnDraft 保留行动、阶段及实体开关回退。历史视角携带全部待处理动态，其他按不可用项分区。构造严格回执。非历史、启用世界、建议存在且未省略时才尝试 makeDiaryTask，沿用自动开关、实例、已有任务及参考轮数。recordUndo → recordTurnInspection → stateForStorage → saves.put → drafts.put → turnReceipts.add。无网络或外库等待。|
|完成、回滚|idb.transaction 等 work 和 complete|请求成功不提前返回。异常等待事务终态，保留原错，主动中止无底层错误时为 TRANSACTION_ABORTED。兼容补写、快照、控制行、诊断、正式行、草稿和回执一起提交或回滚。|
|退出|仅非重放且成功完成后，仍在锁内|调用共享 retireWorldviews，按原库名及存档清理附属库，原方法吸收清理失败。退出锁，finally 释放会话。GameScreen.handleSettled 保持 onCommitted、日记提示，只有非重放才派发记忆与按配置排队图片，手动分支仅非重放启动下一次生成。|

### 降级决策

|触发|原有行为|
|---|---|
|正常，commit(false)|记录撤回点并轮换最多五条、64 MiB。开局等原有不可撤回条件清链，单条超预算为 budget，均不触发配额重做。|
|第一次 DOMException QuotaExceededError|在原尝试回滚后 commit(true)，重新读取、重验，非重放时清链、记 quota，仍尝试保留日记。|
|第二次同类配额错误且解析后有 world.result.diaryRequest|commit(true, true) 再次重验，不排日记，只有该次新提交成功才有 diarySkipped。否则原错向外抛。第三次失败也外抛。|
|可选诊断普通错误|optionalRequest 局部处理，读失败标记 unreadable，原诊断过滤及写入路径不变。|
|诊断请求被 AbortError 或 TransactionInactiveError 中断，整笔已中止且非取消|仅当传播错误为上述两类、InvalidStateError 或 DataError 的 TRANSACTION_ABORTED 才去掉诊断仓再执行一次。此条件由 inspectionTransaction 管理，每个配额尝试仍走原入口。|
|其他业务错误、单纯中止或冲突|原路径拒绝，不新增重试、模型请求或副作用。|

## 原子性和并发证据

用独立导出的基准核对了 src 下 1,582 个原始 Git 对象，仅叠加两份新公共入口测试。测试输入及依赖锁相同。开发版另有三条直接入口测试。以下计数存在重叠，不相加。

|专项|观测与结论|
|---|---|
|[原子性](../../../src/tests/save-turn-commit-atomicity.test.ts) 25 项|先在成功对照识别末笔请求，再在相同分支真实 success 事件中中止。开局、普通、自动日记、仅去快照、再去日记、诊断中断重做这六条为 turnReceipts.add，当前、历史、含旧档兼容补写的三种重放为写事务中的 turnReceipts.get。九条均按 success → abort → 释放锁 → 调用方拒绝的顺序收到 TRANSACTION_ABORTED，17 仓原始键值一致，未清理世界观，阶段会话可再次取得。|
|同文件独立请求失败|两处预读及十处正式请求覆盖正式档、草稿、控制行、回执读写和快照增删。使用锁定版 fake-indexeddb 的请求队列投递错误，验证原错、回滚和尝试次数。另测可选诊断 get 和 put 的同步异常、异步请求失败及中止，去诊断后再遇配额的组合，附属库恢复失败、提交后清理失败及重放。|
|[配额与竞争](../../../src/tests/save-turn-commit-quota.test.ts) 10 项|在回执 add 处注入第一、第二或第三次失败，逐笔核对中止、日记与快照取舍和下一 ID。非配额及缺日记分支不扩大尝试次数。利用 abort 事件排入另一条真实连接的事务，复核正式版本、草稿、实例分别变化时保留对方记录，以及对方已完成同请求时仅重放。|
|[模块直测](../../../src/tests/save-turn-commit-module.test.ts) 3 项|用另一条已打开连接直接提交，核对两笔事务范围、complete 后清理和解锁顺序，不再开主库。检查实例先于摘要冲突、重开后旧稿摘要、回执历史与后继损坏，以及重复下一 ID 的 DUPLICATE_TURN 和恢复。|
|公开入口及关联回归|两版同组 29 文件，包含上述前两份文件、正式结算、阶段并发、协调器、撤回、诊断、日记、世界书来源、记忆、备份、升级等。文件清单及结果见证据包 tests。|

### 两组独立原始记录

1. 受控存储探针先在基准采样，再对候选执行相同 27 个流程 213 步，含准备、故障、竞争及恢复。直接调用、会话占用及竞争中的调用合计 81 次结算，58 次成功（含 9 次重放）、23 次预期拒绝。全部步骤记录主库 703 笔事务、2,520 次请求，逐步保留 17 仓原始键值、输入输出、错误、锁、会话、来源与清理事件。包含阶段开关组合、历史视角与动态、撤回重发、旧摘要、世界观恢复后另一连接改稿或清除来源。测试内控制时钟、随机源和 UUID。两份原件各 6,096,053 字节，直接 cmp 一致，SHA-256 均为 `2982270f1dba0ed11859f7a0a1b16e602afac9f7a2fe6be8fc2c1126fd3b8d4d`。
2. 原子性外置记录在隔离副本上为上述 25 项保存 40 次观测，含 9 次末笔中止、22 次预期拒绝。含附属库共 134 笔事务，645 个被观测请求。两版各 1,140,926 字节，逐字节一致，SHA-256 均为 `d0f4f6048fe631a6df56fca2ddce84a0ed6907ee57596ce6247e13251d611544`。两组均未改生产代码以获得确定性。

## 存储职责复核

|步骤|职责与复用关系|
|---|---|
|01 · #485|saveDatabaseOpen、saveDatabaseConnection 管理打开、升级及连接交付。|
|02 · #486|saveReadOperations 负责列表和原始导出。readState 只做读取投影，时间线仓范围沿用同一常量。|
|03 · #487|backupComparison 负责规范化、比较、绑定仓库身份的内存确认凭据及八类快照。|
|04 · #491|backupImport 持锁重验并完成正式覆盖。仍复用传入的删除函数和世界观清理。|
|05 · #492|saveLifecycle 负责创建、读取、独立命令保存和删除。readStoredState 在调用方事务中兼容补写，未与只读投影混用。|
|06 · #495|saveDraftOperations 负责行动绑定、授权恢复及草稿读写，按原条件发布来源，提交只核对已发布的来源。|
|07 · #496|saveUndoOperations 负责历史查询、比较、输入与撤回。turnReceipts 在现有事务中清理旧回执，继续供历史恢复与删除共享。|
|08 · #497|saveManagementOperations 和 saveMemoryOperations 负责变量、人物、相关操作及记忆维护，独立于正式回合。|
|09 · 本次|saveTurnCommit 负责完整正式提交。继续调用 turnUndo.recordUndo 和 updateInspection 的原有函数，回执生成与重放只在一个实现中。|

仓库仍构造日记、历史、书帖、图片、小剧场子仓库并管理连接。保留的逻辑包括世界观准备及按实例保存的未发布来源、官方版本和开局绑定、诊断读取、普通备份导出、手机交流与动态编辑、纸条及纸条历史。它们各有独立观察范围、授权或写入边界。没有把这些操作迁进正式结算。

按 TypeScript 语法树核对公开方法顺序、可见性、async、参数、默认值、返回声明和其余类成员，49 个签名一致。把连接和清理回调对应回原成员后，结算体 1,231 个语法标记一致，ReceiptSchema 和结果接口原文不变。类型检查器展开全部签名后两份各 4,100,788 字节，SHA-256 均为 `6ddaaa7cd918bca2710d2144b2448a2622b8432286a674c5173cee4d454ea1cc`。

对表中拆分模块及仓库共 13 个起点遍历相对 TS/TSX 导入，核查调用点、连接打开及原事务传递，未发现返回入口的静态依赖、重复结算实现、因本次迁移遗留的无调用辅助函数、额外主库连接或嵌套主库写事务。静态分析不证明所有动态加载路径。主库 heijinwangchao V22，17 仓 10 索引，存档 Schema V17，普通备份最高 V10，原始导出 V1。V1.5.0、模型层、提示词、预设、正式基线、依赖及工作流均保留。

## 首次异常、复验与回退

- 首次本地工程检查在 480 个文件中通过 10,617 项，唯一失败为 ci-architecture 的场景 6。初版从存储子模块直接导入校验器，原依赖图以 SaveRepository 为边界，导致仅修改校验器时新增存储、升级和跨标签任务。保留原门面的校验器导入，由新模块在相同事务位置同步调用传入函数。基准和修订后两组校验器改动样例均为 check、core、ui-webkit、worldbook-chromium、gameplay。仓库与新模块自身的变动仍触发存储、跨标签等关联门禁。原有 22 项架构测试及 3 项直测通过，未改 CI、原断言或依赖。
- 基准第一次关联回归在撤回容量测试中收到 SIGKILL，系统内存计数同步出现一次 OOM。保留初跑日志，释放临时空间后相同参数通过 29 文件、618 项。外部探针初次校准发现旧稿还带实体候选、覆盖选项传值有误、旧时钟报错预期不符，按实际输入与错误修正。修订后取证副本首建漏拷锁文件，在运行前补入原件。新测试编写中对 mock 上下文及可选记录做了静态类型收窄。
- 本地以 Node 24、仓库锁文件安装依赖，独立提示词检查通过 6 文件 141 项。Playwright 的 Chromium 下载请求被环境拒绝（HTTP 403），本地使用现有 CHROMIUM_PATH 和系统 Chromium。保留原超时、无自动重试。手机配置是 Chromium 移动设备模拟，WebKit 结果单列。
- [指定用例](../../../e2e/continuous-turns.spec.ts#L380) 的声明与标题已通过 --list 核对。原用例在下一草稿 put 注入配额异常，检查 UI、原正式档、输入、候选、恢复后的正式回合与修订、下一草稿以及两轮四阶段请求。额外的回执、刷新和现金检查为独立补充观察。最终提交的双端五轮、关联浏览器、工程检查和普通 CI 结果随 PR 正文及外部报告交付，避免为填写验收数据改变被测提交。
- 本次使用合成数据库与 Mock HTTP/SSE。容量探针使用合成描述符测试淘汰，真实大容量路径另由原有容量用例覆盖。未模拟物理断电、所有浏览器的存储回收策略或真实模型服务。未触发严格全量，不据此判断整个第三阶段完成。

独立回退时在回退分支反向撤销本步单提交的门面、新模块、三份测试及本文。若已按合并提交纳入主线，以主线第一父提交为基准撤销该合并。复核原 49 个签名、公开入口、配额失败恢复及双端核心关卡。无数据库版本或格式变化，无需清除或迁移玩家数据。
