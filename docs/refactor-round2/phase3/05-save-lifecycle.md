# 第三阶段 05 · 存档创建、读取、兼容保存与删除

对应 [Issue #371](https://github.com/WJT111222/HeiJinWangChao/issues/371) 和 [PR #492](https://github.com/WJT111222/HeiJinWangChao/pull/492)。从 [#491 合并点 7b891bd3c8036086086a05afb43bbdae688072b5](https://github.com/WJT111222/HeiJinWangChao/commit/7b891bd3c8036086086a05afb43bbdae688072b5) 建立 `refactor/phase3-05-save-lifecycle`，目标为 `main`。本次只移动六个入口的实现及其直接依赖。保留 V1.5.0、主库 `heijinwangchao` V22、存档 V17、普通备份最高 V10 和原始导出 V1。

## 入口与依赖

[SaveRepository](../../../src/services/storage/saveRepository.ts) 保留 49 个公开方法（含静态 `open` 和实例 `close`）。逐个对照类声明，方法名、顺序、参数、默认值、返回声明及 `async` 均相同。六处公开方法把原连接和原参数传给 [saveLifecycle.ts](../../../src/services/storage/saveLifecycle.ts)，同步解析异常仍由公开异步入口转为拒绝。还原六处委托后，类声明全文与基准一致，包含其余 43 个公开方法、构造器、属性和私有方法。

| 公开方法 | 内部函数 | 主库事务 | 成功条件与操作次序 |
| --- | --- | --- | --- |
| `create` | `createSave` | 读写 saves、saveControls | 解析并规范化城市，验证伴侣来源、初始版本和空记录，按开局范围和显式设置选版本。事务内查重、add，显式选择或非 V2 时才写控制行。 |
| `load` | `loadSave` | 只读 saves | 校验 ID 后读取，`readState` 迁移、核对主键并投影开局城市。缺档报 NOT_FOUND，坏档原错上抛。 |
| `loadGame` | `loadSaveGame` | 只读 saves、drafts、saveControls | 依次读取正式档、解析草稿并核对草稿 ID、宽松读取实例。保留 draft 属性，实例缺失时省略 instance。 |
| `save` | `saveCommands` | 读写时间线 6 表 | 读取当前档后执行独立命令。只有正式版本推进才重置撤回及控制行、写正式档并清草稿诊断。 |
| `delete` | `deleteSave` | 读写删除范围 17 表 | 事务内复核实例、正式修订号和 NPC 管理修订号，再清理关联数据。 |
| `deleteUnreadable` | `deleteUnreadableSave` | 读写删除范围 17 表 | 按物理键在同一事务内复查不可读状态、核对恢复保护，随后清理。 |

六段函数体去除一层类缩进、将 `this.database` 改为参数 `database` 后与原文相同。默认参数仍由公开入口处理。仓库主体从 1,280 行变为 1,171 行，内部模块 153 行。内部模块的 17 条不同导入路径均来自原仓库的直接依赖，无类引用、反向导入或新增打开连接的调用。核对了存储、图片、世界书及领域依赖，未发现回到仓库的运行时导入。

三个共享函数仅有一份实现，都接收调用方现有的 `IDBTransaction`。

- `readStoredState` 继续在读写事务中按原条件回写旧 schema、缺少开局城市字段或手机版本不同的记录。该写入不推进正式版本，后续冲突会一起回滚。两条只读入口继续使用 [readState](../../../src/services/storage/saveReadOperations.ts)。
- `storedInstance` 只提取字符串实例 ID，其他情况返回 null，继续供删除、草稿和其他持有实例依据的操作复用。替换提示 `replacedMessage` 也只有一个定义。
- `deleteRecords` 依次删除草稿、工作流诊断、按 saveId 索引匹配的回执、撤回、纸条、书帖键范围、控制行、正式行。备份导入继续通过原参数接收这个函数。

## 事务、竞争和恢复边界

**结构**　时间线依次为 saves、drafts、turnReceipts、turnUndo、saveControls、workflowInspection。两条删除路径都在其后加入 oracleNotes、phoneBookPosts、historyMetadata、historyPayloads、theaterIndex、theaterBodies、theaterVersions、imageCollections、imageFiles、imageJobs、imageVersions。与[第一步逐表审计](01-save-repository-transactions.md#新建-v22-的-17-个对象存储和-10-个索引)对照，17 个对象存储、10 个索引及其键路径均未改动。建库、升级和各表定义文件没有差异。

**完成与失败**　沿用 [transaction](../../../src/services/storage/idb.ts) 等待工作函数和事务 complete，单个请求成功不足以报告成功。异常时等待中止并传播原错。兼容保存和两条删除仍用 [inspectionTransaction](../../../src/services/storage/updateInspection.ts)，保留可选诊断的局部失败处理。只有原事务中止、诊断请求受阻、信号未取消并符合原异常条件时，才按既有规则去掉诊断表再执行。两条删除原样传递 AbortSignal。没有新增锁、额外事务或等待条件。

**创建与草稿**　初始 revision、turnNumber 都须为零，journal、appliedCommands 为空。并发同键创建在同一读写范围内串行查重，保留 INITIAL_VERSION、DUPLICATE_SAVE。[创角](../../../src/ui/creation/model.ts)继续在正式档创建之后另读草稿，按需另开 `saveDraft` 事务。后者涉及 saves、drafts、saveControls、oracleNotes、workflowInspection，沿用正式版本、草稿版本和来源检查，未随本次迁移。读档只投影，写事务中的同步规范化随所在事务提交或回滚。

**兼容保存**　`commitCommands` 继续判断重复和冲突。推进版本时清空撤回记录及 records，设 legacy_write，清 storyOrigin、lastUndo 和输入，更新 epoch，先写控制行、再写正式档、最后清草稿诊断。保留原草稿、回执和回合诊断。完整回合仍走 `commitTurn`。

**普通删除**　先在世界书附属库按 saveId 和主库名预取世界观键，失败沿用空键集。进入主库事务后按实例、正式版本和管理版本复核。清图片、手动历史、小剧场、剧场版本后调用 `deleteRecords`。主库提交后先通知剧场再通知图片，仅在预取非空时另行清理原键，避免同 ID 重建后误删新一代。清理失败不回滚主库。主库失败时没有成功通知和附属清理。

**不可读删除**　按真实存储键调用 `rawRecords` 和 `listRecord`，不存在或恢复为可读时拒绝。历史元数据或载荷、剧场索引或正文、图片文件或集合任一残留都保留对应恢复保护，原始下载不会解除保护。依次清图片、剧场版本、共用记录，再于提交后按相同顺序通知。不套用普通删除的实例或修订号条件，也不访问世界书附属库。

**跨标签与导入**　`loadGame(saveId)` 读取当前实例。旧实例不能凭旧依据删除新档，带实例的世界书版本读取同样会拒绝旧身份。列表收到覆盖导入的跨页通知时会撤销既有删除确认；普通手动编辑另有提交时冲突路径。[第三步凭据](03-backup-comparison.md)及[第四步导入](04-backup-import.md)仍按原顺序规范化、消费、申请会话、取锁，在写事务内复核八类快照后调用共享删除。覆盖回滚、世界观退出及通知逻辑未动。

## 对照方法与证据

1. [干净主线普通 CI](https://github.com/WJT111222/HeiJinWangChao/actions/runs/52155596338) 在开发基准通过 457 个文件、10,337 项测试，双端核心 250 项，历史库 Chromium 与 WebKit 各 60 项，存档恢复 65 项通过、11 项既有条件跳过。
2. [测试先行提交](https://github.com/WJT111222/HeiJinWangChao/commit/18c48133c8a4743d1e454a6916d7ff02e43ec7c2) 相对基准只增加测试。[拆分前对照](https://github.com/WJT111222/HeiJinWangChao/actions/runs/52169081166) 的 [npm run check](https://github.com/WJT111222/HeiJinWangChao/actions/runs/52169081166/job/161320160249) 通过 458 个文件、10,348 项。原有 457 个文件仅 workflow-inspection 增加 1 项，另有新的 save-lifecycle 10 项。[双端存档专项](https://github.com/WJT111222/HeiJinWangChao/actions/runs/52169081166/job/161320160365) 通过 75 项、原有条件跳过 11 项。两种浏览器历史库各 60 项通过。
3. 初审版保留上述对照用例，另直接调用拆出的 `readStoredState`，在调用方的写事务内观察旧档回写，主动抛错后复查原始值。[初审提交 5d1187b475d3f394a8337774d75397589b8c6560](https://github.com/WJT111222/HeiJinWangChao/commit/5d1187b475d3f394a8337774d75397589b8c6560) 对应 3 个提交、6 个文件、+506 / −126。[普通 CI #52171845076](https://github.com/WJT111222/HeiJinWangChao/actions/runs/52171845076) 用时 27 分 59 秒，10/10 必跑门禁通过，14 个作业成功、3 个按调度跳过、0 个失败。[工程检查](https://github.com/WJT111222/HeiJinWangChao/actions/runs/52171845076/job/161328698914) 使用 Node 24.22.3，458 个测试文件、10,349 项通过。这组数字仅适用于初审提交。

| 证据 | 验证内容 |
| --- | --- |
| [save-lifecycle](../../../src/tests/save-lifecycle.test.ts) | 两连接竞争、非法初始版本、控制行已写后中止、只读范围和最后请求成功后中止。不可读档逐表保护，正常删除在最后一次请求后取消、全库比对及同名跨档隔离。记录通知顺序，模拟同键重建和附属库清理失败。 |
| [workflow-inspection](../../../src/tests/workflow-inspection.test.ts) | 提交后再产生带诊断的草稿，兼容写入后核对撤回、控制行、回执、原始诊断和幂等重放。 |
| [backup-ui](../../../e2e/backup-ui.spec.ts) | 桌面、手机各走五组同键覆盖，分别从默认国内档、显式 V2/V3、已导入 V2/V3 出发。建档后刷新，取消删除，再从另一标签覆盖。验证旧实例冲突、旧确认禁用、原始数据和重读一致，重新选择删除后刷新。五种输入与同一输入重复五轮分别计数。 |
| 既有专项 | saveRepository、city-night、global-worldbook-storage、global-geography-storage 覆盖创建、版本选择、历史投影和并发写入。save-backup、两组 snapshot-comparison、turn-undo、history-recovery-protection、unreadable-saves 等覆盖实例、修订号、损坏档、导出、恢复和回滚。双端核心含连续正式回合及重开读档。 |

## 复审补验

初审时缺少以下两条末笔请求成功后中止的直接验证，以及同一输入的双端连续五轮记录。复审补丁只修改两份既有测试和本报告。复核原 PR 正文及仓库报告时，两者均指向上文分支和初审提交，无法从这两处追溯转交材料中的其他版本、文件名或统计。补验提交、完整差异和对应的普通 CI 运行以 [PR #492 正文](https://github.com/WJT111222/HeiJinWangChao/pull/492) 的独立记录为准。

| 入口 | 中止时机与核验结果 |
| --- | --- |
| [兼容保存](../../../src/tests/saveRepository.test.ts#L122) | 完成两回合并生成仅有草稿诊断的待结算草稿。在正式档写入后的末笔 `workflowInspection.delete(saveId)` 成功事件内中止。复读原始导出，正式档、草稿、回执、撤回、控制行和诊断均与保存前严格相等。 |
| [不可读删除](../../../src/tests/unreadable-saves.test.ts#L250) | 在关联清理后的末笔 `saves.delete(saveId)` 成功事件内中止。前后逐表比对主库全部原始键和值，核对未发送剧场、图片成功通知。 |

两例都经公开入口执行，观测到请求成功后事务中止、请求方收到 `TRANSACTION_ABORTED`，操作期间各只开启一笔事务。两份文件合跑 64/64 通过。Node 24.22.3 下另行执行 `npm run prompts:check`，6 个文件、141/141 通过。

独立稳定性复验只选取 [同版本覆盖后旧删除确认失效，重读后可删除 · 已导入 V3](../../../e2e/backup-ui.spec.ts#L334)，保留既有取消、跨页覆盖、旧实例冲突、确认失效、重读、删除与刷新后原始记录为空的断言。先 desktop 再 mobile，每端单独执行 `--repeat-each=5 --workers=1 --retries=0 --forbid-only --trace=on`。两端均为 Chromium，手机使用仓库 mobile 配置。与五种输入各执行一次的用例分开计数。

| 项目 | 第 1 至 5 轮耗时（秒） | 通过 / 失败 / 跳过 |
| --- | --- | --- |
| desktop | 15.7、14.5、14.7、12.2、13.0 | 5 / 0 / 0 |
| mobile | 11.1、10.6、11.0、10.2、10.3 | 5 / 0 / 0 |

复验在初审提交加两项测试的工作区执行，生产目录和浏览器用例与初审提交一致。Playwright 浏览器下载被执行环境拒绝（HTTP 403），按现有 `CHROMIUM_PATH` 配置使用系统 Chromium 154.0.8037.57。逐轮日志与从各自 trace 提取的失效确认截图随交付材料保留，未提交到仓库。

## 复核与限制

首版新增场景在复核时发现把覆盖通知误当成手动编辑，点击已经失效的确认按钮会等待超时。按 App 实际分支改为同时检查按钮禁用、提示文本、仓库冲突及数据不变，原手动编辑用例未动。[首轮运行](https://github.com/WJT111222/HeiJinWangChao/actions/runs/52168689340) 因同 PR 更新被调度器取消，未计为通过。未增加重试、时限或跳过项。

初审使用 GitHub 普通 CI，复审补验使用独立检出和锁文件安装。测试使用合成存档及 Mock，未模拟物理断电或穷举所有跨页时序。附属库晚清理以受控键和实际同 ID 重建验证，不保证两个库原子提交。未启动严格全量。

未改界面、正式结算、备份文件、存档格式、提示词、模型请求、依赖、工作流或历史预期。后续拆分未实施。需要回退时整体反向撤销该 PR 的代码、测试及文档即可，无需转换玩家数据。
