# 第三阶段第三步 · 备份导入前比较与一次性确认

关联 [#371](https://github.com/WJT111222/HeiJinWangChao/issues/371)。从 [e6746f1c](https://github.com/WJT111222/HeiJinWangChao/commit/e6746f1cb830eb83ec4f9af5a71ca387360a6c58) 建立独立工作树和分支 `refactor/phase3-03-backup-comparison`，目标 `main`。审计依据为 [#485 的事务清单](01-save-repository-transactions.md)、[#486 的读取职责](02-save-list-raw-export.md) 和本步基准源码。

正式版本 V1.5.0。主库 heijinwangchao V22、单档 schemaVersion 17、普通备份最高 V10、原始导出 V1 均不变。本次不改数据库结构、迁移、游戏规则、界面、提示词、模型请求、历史档案、依赖或 CI。

## 从选文件到提交

| 调用位置 | 基准职责和本步归属 |
| --- | --- |
| `ui/home/BackupImportDialog.tsx` | 选文件后逐条比较，持有原凭据。相同项不可导入，多份时默认只勾新档。逐份调用 importBackupWithVersion，失败单列，重新比较保留已成功项。未改界面。 |
| `services/storage/saveRepository.ts` | 原 76–126 行的类型和规范化、165–176 行的 readSnapshot、893–954 行的比较及 971–978 行的消费检查迁入同目录 backupComparison.ts。原公开入口、参数、返回类型与类型导入路径继续使用。importBackup 仍委托 importBackupWithVersion 并只返回 state。 |
| `backupComparison.ts` | 仓库模块初始化时调用一次 createBackupComparison，共享一个私有 WeakMap。compareBackup 接收原仓库实例与已有连接，prepareImport 同步处理确认。readSnapshot 是比较与写入前复核的唯一读取实现。内部模块不导入 SaveRepository，不打开连接。另行创建的比较器不能向仓库的私有表签发凭据。 |
| 正式写入 | 从 reserveStageSession 开始仍由仓库管理。比较结果不持有锁，不延长只读事务到用户操作之后。 |

### 四个独立范围

1. **只读比较**。inspectionTransaction 通常开一笔 readonly。申请 timelineStores 的 saves、drafts、turnReceipts、turnUndo、saveControls，另含 workflowInspection、oracleNotes、theaterIndex、theaterBodies、imageCollections、imageFiles、imageJobs、imageVersions，共 13 仓。申请范围大于实际读取范围，比较不遍历 imageJobs。idb.transaction 等待业务函数及 complete。诊断沿用 optionalRequest，只有原事务已回滚、诊断请求被中断、未取消且错误符合原条件时才剔除诊断表再执行一次。没有新增重试。
2. **确认快照**。readSnapshot 按 saves → drafts → turnReceipts → turnUndo → saveControls → oracleNotes → imageVersions → theaterIndex（快照名 theaters）读取。回执、撤回和剧场索引用 saveId 索引，其他按主键。saveReadOperations.rawRecords 先取真实键再取原值并按序配对。snapshotComparison.sameSnapshot 逐类比较数量、位置、键和值。原有稀疏数组、二进制视图、未知原型和循环引用语义保留。诊断、图片正文、剧场正文和剧场版本不额外绑定到本机快照。
3. **比较结果与展示**。无主档且八类皆空返回 new。无主档但有残留返回 overwrite-orphaned，仅计数 drafts、turnReceipts、turnUndo、saveControls，其他附属记录单独残留时四项可全为零。坏档可识别的关系模式仍要匹配，按原条件可显式恢复时返回 overwrite-unreadable。可读档按原有绑定条件核对，完全相同返回 same，有差异返回 overwrite，均含本机摘要。五类结果都附凭据。differences 顺序为仅差异时出现的 officialEdition、inspection、images、theaters，然后是必有的 state、draft。界面仍按原优先级显示图片、剧场、版本、诊断、草稿或进度说明。
4. **写入复核**。先保留阶段会话并按原条件申请浏览器锁。原 readwrite 范围比比较多 phoneBookPosts 和 theaterVersions，共 15 仓。session.check 后在这笔写事务内重读上述八类并调用 sameSnapshot，变化即 IMPORT_CONFLICT。之后才按原顺序处理图片与剧场及旧档身份、计算草稿版本下界、deleteRecords、写入正式档、新实例与控制记录、可选版本和草稿、诊断与资源版本。事务中止回滚同笔写入。提交后仍由仓库 retireWorldviews，按原时序通知剧场和图片，finally 释放会话。跨库清理不在主库回滚范围内。

### 规范化和消耗时点

- 两个入口仍先执行 GameStateSchema.parse、normalizeOpeningCity、可选 officialEditionSchema、assertPartnerSources、compatibleDraft、可选 safeWorkflowInspection 和 matchInspection、可选 parseTheaters、normalizeBackupImages（含 imageSources），最后计算 incomingFingerprint。指纹仍包含 state、draft 或 null、theaters 或 null、inspection、officialEdition，图片单独用 sameValue。没有改写备份输入或原始快照。
- 比较先读快照。明确提供剧场才按原方式比较按 ID 排序的副本与本机正文。提供图片时依次检查版本记录是否存在、集合及锚点、文件数量和各文件数据。仅 inspection 非 undefined 时读本机诊断。事务完成后签发凭据。解析本机正式档与草稿使用结构化克隆，迁移仅在内存里进行。正式内容按完整指纹比较，草稿区分缺失、损坏及内容变化，世界书比较双方缺省均回退 v2。
- 凭据为冻结空对象，JSON 为 `{}`。按对象身份关联仓库实例、saveId、规范化指纹、图片与本机快照，不持久化。独立比较发不同对象。规范化抛错时尚未读取凭据。成功后同步 get 并立即 delete，再依次检查实例、saveId、指纹、图片和明确覆盖。前四项不符报 IMPORT_CONFIRMATION_INVALID，非空快照未明确覆盖报 SAVE_EXISTS。误投其他仓库、锁不可用、冲突、写入失败均不返还。允许用户重新比较取得新凭据。

## 拆分前后对照

使用 Node 24.19.0、npm 11.9.0 和原锁文件。空间受限，本地独立检出略去部分历史截图及压缩日志，保留历史数据库、请求基线及实际运行资源。在临时目录按同一锁文件执行 npm ci，逐文件比对后复用相同依赖文件，测试及构建缓存独立。

- 按 wc -l，saveRepository.ts 从 1,450 行变为 1,318 行，新模块 169 行。TypeScript 语法树对照确认 49 个公开方法签名、另外 57 个类成员原文不变。原 11 个顶层函数各保留一份。类型、指纹和规范化未改，比较体和消费步骤仅换依赖引用，从会话申请到正式导入方法结尾的 3,030 字节完全相同。沿本地静态 TypeScript 导入及导出（含类型）追踪 285 个文件，未发现回到仓库或新模块的路径。
- 先在原生产代码上运行相同测试，再对拆分版本执行。save-backup、save-snapshot-comparison、storage-snapshot-comparison、save-backup-upgrade、workflow-inspection、backup-status、global-worldbook-storage、unreadable-saves、image-generation、theater 共 10 文件，两次均 282 项通过。原有记忆、管理、草稿、关联记录、Web Lock 回调前另一连接写入、配额及回滚等用例未放宽。
- 补测跨实例误用、复制与重放、独立凭据、规范化失败、覆盖授权、会话和锁失败、回滚后失效、多份隔离及重开。逐仓验证新增、删除、重建与同键内容变化，检查拒绝后全库未改。覆盖图片版本未变时集合外的文件数量与内容、等值副本、剧场逆序与缺省、六字段顺序以及备份输入不变。
- 新增 backup-ui 双标签用例先在原生产实现跑通桌面和手机。经真实下载及文件选择导入第 6 回合，核验同档、取消、第 8 回合确认后另一页更新到第 9 回合、拒绝时原始数据完整、重新比较后明确覆盖、实例更换和刷新读回。沿用 POST 拦截及零请求断言，无付费模型调用。

## 工程和浏览器验收

| 组别 | 结果 |
| --- | --- |
| 存储、会话并发、回合提交、撤回、历史、原生及文学请求 | 8 个文件 431 项通过。含原生 229 份完整请求、20 对缓存前缀和文学既有档案。 |
| npm run prompts:check | 6 个文件 141 项通过。 |
| npm run check | 457 个文件 10,335 项通过。ESLint、类型检查、势力提示词、预算、命令目录及 Vite 生产构建通过。18 条字数差异提示与上一步逐行一致，保留构建工具原有提示。 |
| Chromium 桌面及手机五轮 | 跨标签确认和损坏主档恢复各自两端五轮，共 20 项通过，0 跳过，0 失败。 |
| Chromium 双端专项 | backup-ui、save-backup-upgrade、unreadable-saves、save-list-read-recovery、history-saves 共 59 项通过、11 项原有设备条件跳过、0 失败。跳过来自 backup-ui 的 4 项桌面或手机限定和 unreadable-saves 的 7 项桌面限定。 |

以上分组有重叠，不相加。本地对照和拆分后验收未出现测试失败。未改时限、重试、跳过条件或正式基线。新增用例和断言见上述浏览器文件 backup-ui 及单元文件 save-backup、save-snapshot-comparison、theater。

[本分支 PR 正文](https://github.com/WJT111222/HeiJinWangChao/pulls?q=is%3Apr+head%3Arefactor%2Fphase3-03-backup-comparison)作为远端验收附表，按实际 HEAD 登记最终提交、文件统计、必需 CI、双端核心和[严格全量验收](https://github.com/WJT111222/HeiJinWangChao/actions/workflows/full-regression.yml?query=branch%3Arefactor%2Fphase3-03-backup-comparison)。后者用 release 严格阻断、完整 SHA 和国际矩阵，核对基础设施与目标提交、历史库、八分片、三轮稳定性、WebKit 和汇总。通过后只更新 PR 正文，避免改变已测提交。

## 风险与回退

使用合成数据和真实浏览器，未使用玩家数据库或实机掉电测试。确定性故障注入不穷举所有损坏组合或跨标签时序。比较后仍可能有并发更新，原快照之外的记录没有新增比较条件。独立反向撤销本次提交即可恢复旧模块布局，无须变更数据库或存档。正式导入写事务、备份导出、删除、撤回、结算、跨库清理和其他职责留在原处。
