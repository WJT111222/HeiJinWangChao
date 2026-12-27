# SaveRepository 事务边界审计

审计基准为 [58b0b48c](https://github.com/WJT111222/HeiJinWangChao/blob/58b0b48c063a1c4be556aefdb00ece5a1f0a9af1/src/services/storage/saveRepository.ts)。表内行号均指拆分前的该文件。按 TypeScript 类声明核对了 49 个公开方法（含静态 open、实例 close）、3 个私有方法及私有构造器。列出生产调用入口或上层封装，未发现生产直调的单独注明。仓库内直接调用 transaction 22 处、inspectionTransaction 23 处，调用点数量不等于每次操作实际执行的事务数。列出的范围是申请的对象存储，某条分支可能只访问其中一部分。[拆分和验收记录](01-save-database.md) 另列测试证据。

## 连接与结构

| 方法（基准行） | 调用方 | 事务、成功条件及释放 |
| --- | --- | --- |
| `open` 331 | `App.tsx` 305 经 `openSaveDatabase`，`OracleConsole.tsx` 41、115 直接打开 | 默认 `heijinwangchao`，传入的 factory 与库名优先。请求物理版本 **22**。只有新建或低版本才运行独占 `versionchange` 事务。打开请求成功、未被阻塞拒绝、图片元数据检查及构造成功才交付。首次及同版本 `upgradedFrom` 未定义，升级时为原物理版本。 |
| 私有构造器 323 | `open` 成功回调 | 同一连接交给 `books`、`images`、`history`、`theaters`、`diaries`。构造器不提交存档。其余公开属性为 `upgradedFrom`。 |
| `close` 423 | App 的 effect 清理或打开完成时已取消，OracleConsole 的 finally | 直接调用连接 `close()`，不再接受新事务，不主动 abort 既有事务，也不等待物理关闭。主动关闭不触发替换通知。 |

### 新建 V22 的 17 个对象存储和 10 个索引

下表按首次创建时的调用顺序排列。`—` 表示外部键或无索引，全部仓库不自增，全部索引非唯一、非 multiEntry。末列为现存存档夹具中首次观察到该结构的版本。库版本与单档 schemaVersion、备份版本相互独立。

| 对象存储 | keyPath | 索引名及 keyPath | 首见 |
| --- | --- | --- | --- |
| imageCollections | — | — | V8 |
| imageFiles | [saveId, id] | saveId → saveId | V8 |
| imageJobs | [saveId, id] | saveId → saveId，subject → [saveId, target.kind, target.id, slot] | V8 |
| imageVersions | — | — | V8 |
| theaterIndex | [saveId, id] | recent → [saveId, updatedAt, id]，saveId → saveId | V6 |
| theaterBodies | [saveId, id] | saveId → saveId | V6 |
| theaterVersions | — | — | V7 |
| historyMetadata、historyPayloads | 各 [saveId, id] | 各 saveId → saveId | V5 |
| saves | saveId | — | V1 |
| drafts | saveId | — | V1 |
| workflowInspection | — | — | V14 |
| turnUndo | [saveId, turnId] | saveId → saveId | V3 |
| saveControls | saveId | — | V3 |
| phoneBookPosts | — | — | V13 |
| oracleNotes | saveId | — | V12 |
| turnReceipts | [saveId, turnId] | saveId → saveId | V2 |

### 打开、阻塞和失败边界

- **创建和升级**。V0（不存在）及 V1–V21 均由一次 `factory.open(name, 22)` 直接进入目标版。记录升级前是否有 theaterIndex 和 saveControls，按上表顺序调用图片、剧场、历史、存档等创建逻辑。按缺失情况执行，不逐版重放。V4、V9–V11、V15–V21 的现存样本没有首次出现的新仓库，仍按原结构进入同一升级路径。V22 直接打开，更高版本按浏览器 VersionError 拒绝。没有按版本逐档调用 `migrateSave`。
- **图片**。`images/library.ts#checkImageStores` 仅在旧版低于 V8 时允许补建缺少的图片仓库或索引。升级中结构不兼容走原 STORAGE_SCHEMA。打开成功后另开四个图片仓库的只读事务检查元数据，没有行读取，也不等待该只读事务完成。此时若检查或构造抛错，关闭连接并拒绝，已经完成的升级不会回滚。
- **既有行处理**。缺 theaterIndex 时按原逻辑成组创建剧场两仓。新建 theaterVersions 且升级前有 theaterIndex 时，`theaters.ts#createTheaterVersionStore` 按 saveId 索引的 nextunique 键游标为各档添加随机版本。新建 oracleNotes 且升级前有 saveControls 时，`oracleNotes.ts#createOracleStore` 扫描旧控制行，仅将能解析且绑定正确的纸条移入新表并移除旧行对应字段，无法识别的原样留存。游标请求在同一升级事务内排队，表、索引及行写入一起提交或撤销。两个步骤的请求完成顺序由 IndexedDB 调度。
- **错误**。factory 不可用时报 STORAGE_UNAVAILABLE。同步异常及游标回调异常由 progress.abort 记录并尝试中止，事务记录第一个非 AbortError 请求故障及步骤，abort 记录事务错误。打开请求 error 才向升级诊断回调交付信息，拒绝优先保留 STORAGE_SCHEMA，否则沿用请求错误。普通打开失败不虚构升级诊断。`saveDatabaseOpen.ts` 保有应用层提示与原 300、1000 ms 延迟策略，阻塞、结构错误、旧版本及取消路径不继续重试。直接调用仓库没有这一层重试。
- **并发**。升级被旧连接阻塞时立即以 STORAGE_BLOCKED 拒绝，底层请求仍排队，旧标签释放后可能完成升级。迟到成功只关库，不交付仓库。正常连接收到 versionchange 时先 close 再执行可选 onSuperseded。App 使列表失效、撤下仓库并提示换页。未新增异常断连监听、主动重连或升级路径。

## 业务事务

共用规则见 `src/services/storage/idb.ts`、`updateInspection.ts` 和 `src/workflows/stageGuard.ts`。下文 RO 对应 readonly，RW 对应 readwrite。每次进入 `transaction` 时才申请事务。`request` 在单个请求 success 时返回结果，**业务操作成功还须工作函数完成并收到事务 complete**。工作函数异常时尝试 abort，等待终态后抛出原错误。信号仅在传入的事务中接入 abort。事务中止撤销该笔所有写入，不撤销已完成的另一笔事务、一次性凭据消耗或内存改动。事务内的异步存储调用复用传入的 tx，模型、计时、跨库及异步摘要等步骤在相应事务外执行。

- 下列 SaveRepository 业务方法表中涉及 `workflowInspection` 的事务均经 `inspectionTransaction`。可选诊断请求的局部错误可被吸收。仅当首笔已中止、诊断请求中断、信号未取消且错误类型符合原条件时，另开一次同模式、不含诊断表的事务重做。业务请求失败仍沿用原错误处理。
- `timelineStores` 为 saves、drafts、turnReceipts、turnUndo、saveControls，`workflowTimelineStores` 再加 workflowInspection。`historyStores` 为 historyMetadata、historyPayloads，`theaterStores` 为 theaterIndex、theaterBodies，`imageStores` 为上表前四仓。
- 同页 `reserveStageSession` 防止工作流重入。跨页 `withBrowserLock` 按 `heijin.turn:${saveId}` 非等待申请，已占用时报忙。未进入回调的锁 API 异常按原逻辑处理。浏览器缺少 Web Locks 时，必需锁拒绝，非必需锁仍执行。无锁操作仍受同库重叠事务的读写调度约束，读事务不为随后操作预留写权。各行只列实际复核的依据，不代表所有写入都有同一种版本比较。
- `readState` 在内存迁移投影，`readStoredState` 还会在 schema、开局城市字段或手机数据版本需要时在原 RW 事务中回写，后续中止时一起回滚。管理版本指 npcManagementRevision。

### 世界书、管理、撤回、记忆与读档

| 方法（基准行） | 生产调用方 | 事务范围和模式 | 等待、完成条件、失败和跨标签边界 |
| --- | --- | --- | --- |
| `prepareWorldview` 426 | `storyStage`、`variableStage`、`worldStage`、`turnCoordinator`、`PromptInspector` | `saves, drafts, saveControls` 续用 RO，其余 RW | 续用先算正文哈希。事务内核对正式版本、草稿指纹和所传实例，续用还核对来源，首次捕获可补建控制行。主库完成后才读或捕获世界书，失败不回滚控制行。未发布的重试快照还受本实例 WeakMap 和草稿依据约束。 |
| `retireWorldviews` 471（私有） | `importBackupWithVersion`、非重放的 `commitTurn` | 附属库 `turnWorldviews, mainSettings, releases` RW | 主库提交后、外层锁释放前按存档和主库名称清理快照并释放引用。等待清理结束，捕获并忽略清理失败，主库提交仍生效。 |
| `loadVariableSnapshot` 478 | `VariableManager`、`assistant/actions/variables`、`refreshSystemShop` | `saves, drafts, saveControls` RW | 同读正式档、草稿及控制行，草稿与正式版本不符则失败。缺少 epoch 时先写控制行，返回的快照供后续单独写事务复核。 |
| `savePlayerVariables` 493 | `VariableManager`、`assistant/actions/variables` | RW `saves, drafts, saveControls, workflowInspection` | 锁必需，传入取消信号。先复制编辑稿，事务内复核去日记后的完整依据，沿用最新日记。无变化直接返回，否则同写正式档、适用草稿、控制行并轮换 epoch，完成后按需通知图片变更。 |
| `updateSystemShop` 544 | `systemShop` 的兑换、注意力转换与补货 | RW `saves, drafts, saveControls, workflowInspection` | 调用方用 StageGuard 持锁，补货请求在写事务前结束。事务中重读实例、正式与管理版本、回合和草稿版本，任一失配拒绝。商城状态、适用草稿和控制行同写。 |
| `removeListEntry` 571 | `useListRemoval` | RW `saves, drafts, saveControls, workflowInspection` | 锁必需。重核实例、正式与管理版本、草稿指纹和实时删除条件，同写状态、适用草稿与控制行。人物或地点删除完成后才通知图片变更。 |
| `setNpcImportance` 609 | `ui/game/npcManagement` | RW `workflowTimelineStores` | 锁非必需。实例匹配后，相同操作号须再核对请求签名、管理版本、人物身份和选择才可重放。新操作核对正式、管理和草稿版本及回合，同写状态、适用草稿和控制回执。 |
| `setOpeningTimeZone` 648 | `OpeningTimeZoneDialog` | RW `workflowTimelineStores` | 锁必需。哈希与规划恢复在开事务前。事务内比对实例、所传 epoch、正式档和草稿指纹并查回执。无变化返回，否则同写正式档和控制行，实际更换时按需重置草稿。 |
| `setManualPartner` 685 | `usePartnerSelection` | RW `saves, drafts, saveControls, workflowInspection` | 锁必需。核对实例、创建时间、正式与管理版本、草稿指纹及可操作时点。伴侣段未变直接返回，否则同写状态、适用草稿与控制行。 |
| `setHaremGenderPreference` 722 | `App` | RW `workflowTimelineStores` | 锁必需。比对实例、正式版本、草稿版本与回合。偏好、重算后的适用草稿和控制行同写，轮换 epoch。 |
| `undoStatus` 754 | `TurnUndoControl`、`assistant/actions/workflow` | RO `saves, saveControls, turnUndo` | 核对撤回链、快照键与当前日志末项，断链时可用数为零。没有预留恢复点。 |
| `recentStoryActions` 761 | `storyStage`、`GameScreen`、`PromptInspector`、`assistant/storyTools` | RO `saves, saveControls, turnUndo` | 去日记后的状态指纹失配则报冲突。链与正文后缀不符返回空映射，仅返回窗口内能核对的操作。 |
| `turnComparison` 782 | `useTurnComparison` | RO `saves, drafts, saveControls, turnUndo` | 同读正式档、撤回链及必要草稿，不消费快照。去除日记数据后的状态指纹变化返回 stale，比较助手内指定解析及数据异常返回 corrupt，其他错误抛出。 |
| `saveUndoInput` 795 | `TurnUndoControl` | RW `saves, drafts, saveControls` | `readStoredState` 后要求草稿指纹相同、等待行动且记忆暂停。输入单独写控制行，不改绑定草稿。相同依据的输入没有独立版本，按事务先后写入。 |
| `undoTurn` 807 | `TurnUndoControl`、`assistant/actions/workflow` | RW `workflowTimelineStores` | 锁非必需，传入取消信号。核对所传实例，相同操作号还须匹配撤回后版本与草稿回合。新撤回核对版本、可选管理版本与草稿，`restoreSnapshot` 同事务消费末快照、推进并发版本与 epoch。清回执、写控制行、恢复正式档和新草稿、处理诊断同笔完成。失败中止时快照也恢复，非重放成功后才通知图片变更。 |
| `loadWorkflowInspection` 857 | `GameScreen`、`assistant/diagnostics/settlement` | RO `saves, drafts, saveControls, workflowInspection` | 诊断读取核对归属、草稿代次与版本。无数据或正式档缺失、所传实例或正式版本不符返回空结果，按当前日志筛选回合。 |
| `loadMemoryStatus` 871 | `useMemoryMaintenance` | RO `saves, saveControls` | 同读状态和暂停标志，缺控制行时返回未暂停，不创建时间线。 |
| `loadMemoryContext` 880 | `MemoryMaintenance.run` | RW `saves, saveControls` | 同读状态与 epoch，必要时创建控制行。返回后才可发起总结请求，保存是另一事务。调用方默认持独立的 `heijin.memory:${saveId}` 锁。 |
| `checkMemoryLineage` 889 | `MemoryMaintenance` 只在 Pick 类型引用，未见生产直接调用。`turn-undo.test.ts`、`history-saves.test.ts` 有调用 | RO `saves, saveControls` | 读取正式档并核对 saveId 与 epoch，失败抛错。该次读取不锁定后续保存。 |
| `create` 896 | `ui/creation/model.createProfileSave` | RW `saves, saveControls` | 在同一事务查重并 add，显式选择版本或非 V2 时同写控制行。已有相同 saveId 时报 DUPLICATE_SAVE，调用方另行加载比对。创建开局草稿另开事务。 |
| `readOfficialEdition` 913 | `App`、`GameScreen`、`OfficialWorldbooks`、`PromptInspector`、`faultInbox` | RO `saves, saveControls` | 核对存档存在及可选实例，未指定版本按 V2 读，不写回。 |
| `readWorldbookBinding` 924 | `assistant/worldbookTools` | RO `saves, drafts, saveControls` | 正文哈希在事务前。事务内核对存档及实例，仅草稿与来源均匹配才返回冻结引用，不打开附属库。 |
| `setOfficialEdition` 940 | `OfficialWorldbooks` | RW `saves, saveControls` | 不持生成锁。事务内核对存档存在、实例及预期版本，相同版本不写，变化时仅写控制行，保留已绑定正文来源。 |
| `load` 952 | `createProfileSave`、`storyStage`、`variableStage`、`worldStage`、`turnCoordinator`、`legacyContinuation`、`MemoryMaintenance` | RO `saves` | 读并投影存档，缺档或主键不符抛错。与调用方另发的 `loadDraft` 分属两笔事务。 |
| `loadGame` 959 | `App`、`ImageSettings`、`PromptInspector`、`useListRemoval`、`useNpcManagement`、`useSystemShop`、`usePrivateChat`、`blackbook`、`phoneChat`、`groupChat`、`turnCoordinator`、`assistant/actions/workflow`、`assistant/session` | RO `saves, drafts, saveControls` | 正式档、草稿及实例在同一事务读取，解析草稿并核对主键，不回写迁移结果。写方仍须另行核对依据。 |
| `saveMemoryCompression` 973 | `MemoryMaintenance.run` | RW `saves, saveControls` | 请求后另开可取消事务，`assertMemoryLineage` 核对 saveId 与 epoch，从 `readStoredState` 最新状态应用批次后写存档，不写草稿。 |
| `saveNpcSummary` 986 | `MemoryMaintenance.run` | RW `saves, saveControls` | 请求后另开可取消事务，同笔核对时间线并使用最新状态，应用 NPC 总结、解析后写存档。时间线失配阻止旧结果写回。 |

世界书附属库 `heijinwangchao-worldbooks` 的边界可在 `worldbookLibrary.ts` 第 454–545 行核对。首次捕获先用 RO 事务读取 `mainSettings, enabled, books, summaries, releases`，完成后验证哈希，再用 RW 事务在 `turnWorldviews, mainSettings, releases` 内核对版本、更新快照与引用。续用或待重试来源在 RO 事务读取 `turnWorldviews`，完成后核对摘要。主库和附属库没有共同提交点，未发布快照可能残留，后续捕获按原逻辑整理。

### 列表、备份、正式结算、纸条与草稿

| 方法（基准行） | 实际生产调用方 | 事务范围和模式 | 等待、完成条件、失败和跨标签边界 |
| --- | --- | --- | --- |
| `list` 998 | `App`、`ImageSettings/SavedGallery`、`PromptInspector` | RO · saves、saveControls、theaterVersions、imageVersions | 单事务依次取键和值，返回同一读视图的摘要。仅单条存档解析异常转为不可读，IDB 故障向外抛出。结果不锁定后续操作。 |
| `exportRaw` 1021 | `useRawSaveExport` | RO · workflowTimelineStores | 按物理主键及 saveId 索引取原始记录，缺少正式行则失败。写下载文件在事务外，不含手动历史、小剧场及图片。 |
| `exportBackup` 1037 | `useBackupExport` | RO · saves、drafts、saveControls、workflowInspection、theaterStores、theaterVersions、imageStores | 所选多档共用一个只读事务，逐档取可读状态、兼容草稿、版本、诊断、小剧场及可选图片。普通不兼容草稿可略去，涉及待处理聊天或动态的草稿冲突、正式档读取或容量错误会使整批导出失败。文件序列化在事务外。 |
| `compareBackup` 1068 | `BackupImportDialog.compare` | RO · workflowTimelineStores、oracleNotes、theaterStores、imageStores | 先规范化输入，再同事务取本地快照及附属差异。完成后在 WeakMap 绑定一次性凭据并分类。比较结束即释放读事务，用户确认期间其他标签可写。 |
| `importBackup` 1139 | 未见生产直调，`save-backup.test.ts` 使用 | 委托 `importBackupWithVersion` | 等下行完整操作返回，仅提取 state，无独立事务。 |
| `importBackupWithVersion` 1144 | `BackupImportDialog.run`、`importBackup` | RW · workflowTimelineStores、oracleNotes、phoneBookPosts、theaterStores、theaterVersions、imageStores | 输入规范化后取出并消耗凭据，核对来源与覆盖许可。页内会话及可用的浏览器锁内重读快照，变化即 `IMPORT_CONFLICT`。同事务处理附属内容、清理旧记录、写入新实例与 epoch、状态、可选递增版本草稿和诊断。事务中止不退还凭据。完成后另清世界观并通知。UI 多档逐份导入，单档失败不撤销此前成功档。 |
| `deleteUnreadable` 1196 | `App` | RW · workflowTimelineStores、oracleNotes、phoneBookPosts、historyStores、theaterStores、theaterVersions、imageStores | 按物理键在写事务内复查仍不可读，历史、小剧场、图片文件或集合有残留即拒绝。清理图片、剧场版本及关联记录同事务，支持 signal，完成后通知。没有版本或实例比较。 |
| `save` 1222 | 未见生产直调，`save-backup.test.ts` 等使用 | RW · workflowTimelineStores | 独立命令入口。读最新状态，交给 `commitCommands` 处理 turnId 与预期版本。版本变化时清撤回链、正文来源、输入及草稿诊断，推进 epoch 并写控制与正式档。没有组合调用 `saveDraft`。 |
| `commitTurn` 1242，预读 1258 | `generateAndSettleTurn`、`GameScreen` | RO · turnReceipts、saveControls | 页内会话及可用的浏览器锁覆盖预读和后续写入。先在事务外算请求及正文摘要。已有回执跳过世界观恢复，否则取得来源，读事务完成后按匹配摘要在另一库恢复世界观。此处尚未正式提交。 |
| `commitTurn` 内部 `commit` 1265 | 同上 | RW · workflowTimelineStores | 重读正式档、草稿、可选实例与回执。回执命中核对请求摘要、日志与当前草稿，成功返回 replayed。新结算重验草稿指纹、版本、候选和正文来源，同事务按条件更新撤回记录、控制信息（含可选日记任务）、诊断、状态、下一草稿及回执。配额错误中止后原有分支另开写事务重验，先舍弃撤回点，再次超额且有日记请求才另试省略日记任务。非重放完成后另清世界观。 |
| `delete` 1386 | `App` | RW · workflowTimelineStores、oracleNotes、phoneBookPosts、historyStores、theaterStores、theaterVersions、imageStores | 先在世界书库取旧键。主库事务内核对实例、正式和 NPC 管理版本，同删关联记录、手动历史、图片及剧场，支持 signal。完成后通知并仅清理预取键。外库取键或清理失败由原有 catch 吸收，不能回滚主库。 |
| `appendPhoneExchange` 1409 | `phoneChat`、`groupChat` | RW · saves、drafts、saveControls、workflowInspection | 调用方通过 StageGuard 持锁。库内核对实例、正式与管理版本、草稿指纹、联系人和回合依据，`persistDraft` 写待处理聊天与诊断，支持 signal。正式聊天结算在后续事务。 |
| `changeMoment` 1432 | `GameScreen` | RW · saves、drafts、saveControls、workflowInspection | 页内会话及必需浏览器锁。核对实例、正式版本、动态编辑版本和草稿指纹。删除本人动态同时写状态与草稿，其他操作更新待处理项。草稿失败会回滚同一事务中的状态更新。 |
| `bindTurnAction` 1467 | `GameScreen` | RW · saves、drafts、saveControls、workflowInspection | 页内会话及必需浏览器锁。核对草稿指纹、可选实例与可绑定状态，同写控制信息、绑定行动后的草稿及诊断，后续生成在事务外。 |
| 私有 `oracleSnapshot` 1487 | `readOracleNote`、`editOracleNote` | 沿用调用方 RW · saves、saveControls、oracleNotes | 读取正式档，必要时初始化控制行，再取纸条、实例及 epoch。只等本事务请求，后续冲突也会回滚初始化。 |
| `readOracleNote` 1497 | `OracleConsole`、`PromptInspector`、`storyStage` | RW · saves、saveControls、oracleNotes | 等 `oracleSnapshot` 和事务完成，读操作可能写控制行。快照返回后不持续锁定纸条。 |
| 私有 `editOracleNote` 1501 | 以下三项 | RW · saves、saveControls、oracleNotes | 同事务取快照、核对 saveId、实例、epoch 及纸条版本。冲突报 `REVISION_CONFLICT`，否则应用编辑并写入新版本，等事务完成返回。 |
| `writeOracleNote` 1511 | `OracleConsole` | 委托 `editOracleNote` | 新纸条或空内容及历史同写，沿用上述版本比较与回滚。 |
| `clearOracleNote` 1518 | `OracleConsole` | 委托 `editOracleNote` | 清纸条与记入编辑框历史同写，沿用上述版本比较与回滚。 |
| `clearOracleHistory` 1525 | `OracleConsole` | 委托 `editOracleNote` | 清历史、保留纸条，沿用上述版本比较与回滚。 |
| `saveRecoveredStory` 1531 | `storyStage` | RW · saves、drafts、saveControls、oracleNotes、workflowInspection | 调用方持阶段锁。有租约时先在事务外恢复世界观并计算摘要。事务内核对草稿指纹和恢复授权，必要时同写来源、消费一次性纸条并保存替换草稿及诊断。支持 signal。 |
| `saveDraft` 1554 | `ui/creation/model`、`GameScreen`、`turnCoordinator`、`storyStage`、`variableStage`、`worldStage` | RW · saves、drafts、saveControls、oracleNotes、workflowInspection | 有需发布的租约时先在事务外核对世界观并计算摘要。写入时比较正式版本、初建条件或草稿版本、可选 basedOn 指纹及租约。正文来源更新、符合条件的一次性纸条消费、草稿与诊断在同一事务，支持 signal。方法自身不取浏览器锁。 |
| `loadDraft` 1592 | 创角、上述协调器与阶段、`legacyContinuation`、`TurnUndoControl`、`usePrivateChat` | RO · drafts | 草稿缺失返回 undefined，解析或主键不符抛 `CORRUPT_DRAFT`。允许读取过期草稿。和单独调用 `load` 的正式状态不共享事务。 |
| `deleteDraft` 1604 | `TurnUndoControl`、`usePrivateChat` | RW · drafts、saveControls、workflowInspection | 两处调用方均在 `withHeldStageLock` 内先调用 deleteDraft 再另开事务读回。写事务核对草稿版本、可选指纹与实例。有控制行时清来源、推进 epoch。存在待处理聊天或动态，或传 expected 且为普通回合时重置草稿并保留待处理项，否则删除草稿并清草稿诊断。 |

## 三种恢复操作如何与结算相接

- **撤回**使用 `turnUndo.ts#restoreSnapshot` 消费结算产生的自动快照。检查与消费在撤回写事务中进行，`undoStatus` 只是先前读数。结算中的 `recordUndo`、回执与新草稿在同一笔写事务内。无上一回合、开局初始化未完成、单个快照超过预算或配额回退时，原有分支会清除自动链而不新增快照。撤回后旧分支的回执全部退役。撤回不回到原 revision，也不删除手动收藏。
- **备份覆盖**先只读比较，再经确认写入。`readSnapshot`（218）比较 timelineStores 五类、oracleNotes、imageVersions、按 saveId 取的 theaterIndex 原始行（快照中称 theaters）。这八类与导出文件、界面差异预览的范围不同。`deleteRecords`（243）在调用方事务内清草稿、诊断、回执、撤回点、纸条、对应 phoneBookPosts、控制行与正式档。一般删除另清手动历史，导入不清手动历史。导入创建新实例，旧页此前持有的实例依据无法通过相应的写入比较。
- **历史节点恢复**从公开属性 `history` 进入 `history/repository.ts`，与撤回、备份导入各有提交点。手动收藏先 RO 读 saves、drafts、saveControls、oracleNotes，事务外编码，再 RW 复核并写入。收藏写入、预览读取、恢复写入的范围均为 workflowTimelineStores、oracleNotes 和 historyStores。收藏及预览使用普通 transaction。预览 RO 完成后解码。恢复消耗一次性确认，在必需的锁内先解码再用 inspectionTransaction 复核当前状态与所选来源，同笔清纸条、自动撤回点和回执，换实例并写正式档、新草稿、控制和适用诊断，完成后通知图片。中止不会部分切换时间线。

## 范围说明

- 删除存档时，附属库先 RO 读 turnWorldviews 键，主库完成后在 turnWorldviews 与 mainSettings 的独立 RW 事务中按键清理。与结算后的整档清理范围不同。跨库操作不能依赖主库回滚。
- 上述范围以 SaveRepository 本身及其调用的内部事务为界。构造器交付的五个子仓库共用连接，但独立调用其方法会另开事务。没有把附属仓库对外的所有 API 计入这 49 项。表中调用关系为静态代码核查，未对每个方法逐一注入故障或穷举标签页调度。
- 可复查的边界用例见 `src/tests/` 下的 `saveRepository`、`workflow-inspection`、`turn-commit`、`turn-undo`、`history-saves`、`save-backup`、`save-snapshot-comparison`、`stage-concurrency` 等测试，以及 `e2e/storage-upgrade.browser.ts`。已提交和已通知、同库和跨库、诊断请求失败和整个事务中止分别判定。
