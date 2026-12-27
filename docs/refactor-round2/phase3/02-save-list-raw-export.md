# 第三阶段第二步 · 存档列表与原始数据导出

关联 [#371](https://github.com/WJT111222/HeiJinWangChao/issues/371)。分支 `refactor/phase3-02-save-list-raw-export`，目标 `main`。基准 [4e24e2bd1a2e5b54941e476deec1c76894f246ed](https://github.com/WJT111222/HeiJinWangChao/commit/4e24e2bd1a2e5b54941e476deec1c76894f246ed) 已包含 #485。上一步的[事务表](01-save-repository-transactions.md)使用更早的行号，下文行号以本步基准为准。

[本报告的远端验收附表](https://github.com/WJT111222/HeiJinWangChao/pulls?q=is%3Apr+head%3Arefactor%2Fphase3-02-save-list-raw-export)放在该分支的 PR 正文。最终提交、逐文件增删、必需 CI、双端核心、两种浏览器历史库和八分片逐项结果在最终提交产生后记录于附表，避免写回这些数据改变被测 SHA。可按分支复查[严格验收运行记录](https://github.com/WJT111222/HeiJinWangChao/actions/workflows/full-regression.yml?query=branch%3Arefactor%2Fphase3-02-save-list-raw-export)。

## 基准与调用关系

正式版本 V1.5.0。主库 `heijinwangchao` 物理版本 22，17 个对象存储、10 个索引，单档 `schemaVersion` 为 17。普通备份 `heijin-backup` 最高 V10，按内容写 10、9、8、7、6 或 1。原始恢复包 `heijin-raw-save` 固定 V1。未改库结构、键路径、历史样本、打开与升级过程、任何格式或版本常量。

拆分前先核对生产调用点和相关类型。原文件 `src/services/storage/saveRepository.ts` 的 `list` 在 890 行，`exportRaw` 在 913 行。两者原先直接申请只读事务。拆分后保留公开 async 方法、参数和返回类型，向同目录的 `saveReadOperations.ts` 传入现有连接，原始导出另传调用方的物理键。内部函数直接返回原事务 Promise，公开方法仍将同步异常转换为拒绝。

| 基准中的函数或常量 | 拆分后唯一实现 | 调用方及边界 |
| --- | --- | --- |
| `readState` 157 | saveReadOperations | 仅在内存中迁移、核对主键及规范化城市。供 listRecord、读档、正式写入前读取、备份、比较、记忆、撤回状态等复用。构造器照旧把同一函数交给剧场和日记子仓库。 |
| `readStoredState` 166 | saveRepository | 在原写事务中调用 readState，有条件地回写版本、城市或手机数据。列表及原始导出均不走这里。 |
| `listRecord` 175 | saveReadOperations | 仅隔离单条投影失败。供列表和 deleteUnreadable 在各自事务中调用。 |
| `rawRecords` 190 | saveReadOperations | 同一个 store 或 index 先 getAllKeys 再 getAll，按序配对。用于列表、原始导出、readSnapshot、deleteUnreadable。 |
| `readSnapshot` 196 | saveRepository | compareBackup 只读比较及 importBackupWithVersion 写入前复核。仍依次取主档、草稿、回执、撤回、控制、纸条、图片版本和剧场索引，不拿原始导出代替。 |
| `storedInstance` 210 | saveRepository | loadGame、诊断、结算、删除和草稿等路径只读实例，接受字符串或返回 null。列表原有的非空字符串筛选独立保留。 |
| `storedEdition` 216 | saveReadOperations | 列表、exportBackup、compareBackup 仅解析控制行里的版本偏好。比较仍在原调用处处理 V2 默认值。 |
| `workflowTimelineStores` 76 | saveReadOperations | 沿用 turnUndo 的 timelineStores 加 updateInspection 的 workflowInspectionStore。原始导出和仓库其余读写共享同一份范围。 |
| `unreadableSaveSummary`、`serializeRawSave` | saveManagement | 前者供 listRecord 处理安全元数据。后者在 UI 取得原始结果后处理 JSON，保留 undefinedFields 和 RAW_EXPORT_FORMAT。 |
| `rawWorkflowInspection` | updateInspection | 原始导出和 readWorkflowInspection 共享可选诊断读取，原始导出直接保留值，不校验业务归属或填补内容。 |

### 调用入口与事务终点

- App 的 querySaveList 丢弃过期结果，列表成功后由界面按更新时间排序并更新删除授权。SavedGallery 和 PromptInspector 各自调用 list 并筛选可读档。SaveCard 和 MobileHomeScreen 把 storageKey 传给 useRawSaveExport，读档失败入口传所选存档 ID。saveKeyText 仅作显示和界面标识。原有下载文件名 `heijin-raw-save.json`、提示与界面逻辑未变。
- **列表**通过 listSaves 在一次 readonly 事务申请 saves、saveControls、theaterVersions、imageVersions。读取顺序仍为主档、控制行、图片版本、剧场版本，返回顺序跟随主档物理键。按原键关联，不按摘要或内部 ID 串档。可读项保留 status、storageKey、saveId、title、revision、turnNumber、schemaVersion、updatedAt。管理版本为 0 仍保留，城市 ID 显式 null 仍保留。城市快照、动态编辑版本、实例、官方版本、图片及剧场版本按原条件出现。控制行不要求完整撤回链或正文来源。不可读项保留物理键、安全标题和可用的字符串 ID、有效日期，单档错误不会吞掉 IDB 故障。
- **原始导出**通过 exportRawSave 调用 inspectionTransaction。通常一笔 readonly，申请 saves、drafts、turnReceipts、turnUndo、saveControls、workflowInspection。按传入键依次取主档、草稿、回执、诊断、撤回、控制。回执与撤回沿用 saveId 索引，返回各自真实主键。无诊断则省略该字段。原始值保持结构化克隆，不经过迁移、JSON 往返或默认值补全。手动收藏、图片、剧场、纸条、世界书及手机缓存均不在包内。
- **失败边界**沿用 idb.transaction 等待工作函数和 complete。业务请求失败或事务中止仍拒绝，不提供部分数据。未选择记录为 INVALID_KEY，主档不存在为 NOT_FOUND。optionalRequest 局部诊断失败可只省略诊断。仅原事务已中止、诊断请求被中断、未取消且异常种类匹配既有条件时，原机制才去掉诊断表重读一次。序列化不支持的值在事务外报 RAW_EXPORT_FORMAT。
- **写路径**仍由仓库单独发起。deleteUnreadable 在写事务中重新读主档并判断仍不可读，随后核查关联收藏、剧场和图片。普通备份仍走可读取状态和兼容草稿，确认凭据、实例与版本比较以及导入前重新读取均保留。没有把读事务结果当成后续写操作的锁。

## 机械对照

按 wc -l 统计，saveRepository.ts 从 1,517 行到 1,450 行，新增 saveReadOperations.ts 84 行。另两份测试为 unreadable-saves.test.ts、workflow-inspection.test.ts，文档仅本篇。未改其他存储模块、存档结构、玩家配置、提示词、模型请求、游戏机制、UI、依赖和 CI。

用 TypeScript 解析基准及拆分后源码，49 个公开方法签名一致，除 list 和 exportRaw 外的 57 个类成员原文一致。原顶层 15 个函数各保留一份，迁移函数除 export 修饰符外原文相同。两段事务体仅变动缩进和连接引用。追踪新模块本地静态 TypeScript 导入及导出路径（含类型），未发现回到仓库或自身的路径。新模块不持有仓库实例，不打开数据库。连接生命周期仍由上一步的 saveDatabaseConnection 和原调用方管理。

## 验收方法与本地结果

使用 Node 24.19.0、npm 11.9.0 和原 package-lock.json。独立工作树因磁盘限制省去 docs 下部分历史图片和 zip，历史数据库夹具与正式请求档案均保留。首次 npm ci 无法使用默认缓存目录，改用独立可写缓存按同一锁文件安装。没有更改依赖、断言、超时、重试或跳过条件。

| 检查 | 结果 |
| --- | --- |
| 同一批测试跨版本比较 | 原实现上 unreadable-saves、workflow-inspection、saveRepository、save-snapshot-comparison 共 113 项通过。新增 7 项后，在原生产实现和拆分实现上各通过 120 项。 |
| 存储相关 | 直接引用 services/storage 或 SaveRepository 的测试，加上 assistant-save-tools、storage-environment、backup-status 和 turn-changes，共 225 个文件，4,588 项通过。 |
| 备份、恢复、删除、撤回和并发 | 10 个文件 262 项通过。含删除前记录变为可读、历史收藏保护、覆盖确认失效、事务中止回滚、结算回执及撤回。 |
| 工程 | npm run check 通过。457 个文件 10,322 项通过，含 ESLint、提示词同步与预算、命令目录、TypeScript 和 Vite 生产构建。预算的 18 条字数差异提示与上一步留存结果一致。仍有 Vite 配置导入与大分块提示。 |
| 提示词专项 | npm run prompts:check 单独通过 6 个文件 141 项。正式请求及历史哈希未更新。 |

上述组别有重叠，不累加。新增测试沿用 fake-indexeddb 和既有夹具，在公开入口观察以下行为。

1. 同时放入当前档、缺少开局城市的 V14 档以及未来版本坏档。严格比较列表字段、缺失属性、顺序、一次只读事务和四仓请求次序。损坏控制行里的有效实例和版本仍可用，缺控制行的档仍可读取。内存投影为 V17 后原始行仍为 V14。
2. 日期与同值 ISO 字符串作为独立物理键。核对原始撤回、控制、诊断、二进制值及 undefined，不可表示的值仅在序列化时报错。原有误导性 saveId、复合键、无效选择、缺档、草稿与回执隔离测试仍在。
3. 列表和导出各自在最后一个请求成功时中止事务，均拒绝并保留 TRANSACTION_ABORTED，各只开一笔事务。
4. 对原始导出的诊断读取分别注入同步抛错、异步请求错误和诊断请求中断伴随事务回滚。前两种各一笔事务，后一种按原条件两笔，第二笔只有五仓。对照完整结果仅省去诊断字段，撤销注入后读回结果完整一致。

### 浏览器和远端验收

本地用系统 Chromium 跑生产包历史库 40 项通过，另将首次打开、V4 样本和旧纸条关键用例各跑五轮，共 20 项通过。双端执行 `save-list-read-recovery` 和 `unreadable-saves`，25 项通过，7 项按原有桌面专属条件跳过。另跑手机首页异常 ID 的实际下载，1 项通过。桌面下载核对坏档、草稿及关联回执，手机票面核对真实键与内容声明不同，均解析浏览器下载的文件并对照导出前后的数据库。截图另存，不更新历史证据。

沿用 #485 的验收口径。PR「自动测试」运行双端核心关卡及变更影响分析选中的专项。「全量与发布验收」用分支和完整提交指定目标，选 release 严格阻断和国际矩阵，核对目标 SHA 与工作流 SHA、八分片、构建、历史库、跨标签及连续回合、备份与并发、iPhone WebKit 和最终汇总。历史库每种浏览器的全版本组和五轮关键组分开统计。[远端验收附表](https://github.com/WJT111222/HeiJinWangChao/pulls?q=is%3Apr+head%3Arefactor%2Fphase3-02-save-list-raw-export)按运行编号列出通过、跳过、失败和耗时，不用本地结果或前次 PR 代替。

## 风险与回退

没有使用玩家数据库、物理手机或真实掉电环境。异常注入覆盖指定时机，不能穷举任意损坏组合及所有跨页调度。原始 V1 仍有 JSON 表达范围限制。只读事务结束后其他标签仍可修改数据，删除及备份覆盖需保留各自写事务内的复核。独立反向撤销本次提交即可恢复原文件布局，不需要降库或重写存档。后续可单独评估备份比较和确认凭据的职责边界，本步未实施。
