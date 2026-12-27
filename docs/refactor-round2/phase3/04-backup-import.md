# 第三阶段 04 · 备份正式导入写事务与覆盖回滚

关联 [#371](https://github.com/WJT111222/HeiJinWangChao/issues/371)。基准为 [6fb04296fbd9d7dfcb19fc9c71bf1c6590e02d73](https://github.com/WJT111222/HeiJinWangChao/commit/6fb04296fbd9d7dfcb19fc9c71bf1c6590e02d73)，已合入 #487。独立分支 `refactor/phase3-04-backup-import`，目标 `main`。正式版本 V1.5.0，数据库 heijinwangchao V22，存档 schemaVersion 17，普通备份最高 V10，原始导出 V1。上述版本、对象存储、索引和格式均未变。

## 边界与调用顺序

沿用 [事务清单](01-save-repository-transactions.md)、[列表与原始读取](02-save-list-raw-export.md)、[备份比较与凭据](03-backup-comparison.md)。仅将原 saveRepository.ts 内申请会话至 finally 释放的代码迁到同目录 [backupImport.ts](../../../src/services/storage/backupImport.ts)。

1. `BackupImportDialog` 对每份候选分别比较，使用勾选行和该行确认凭据调用 `importBackupWithVersion`。单份失败按行处理。原 `importBackup` 仍委托该方法并只返回 state。
2. [saveRepository.ts](../../../src/services/storage/saveRepository.ts) 保留同步的 `backupComparison.prepareImport(this, entry, confirmation, options)`。规范化失败保留凭据，成功后先取出再立即删除。仓库实例、saveId、指纹或图片不符仍报 `IMPORT_CONFIRMATION_INVALID`，已有数据且未明确覆盖仍报 `SAVE_EXISTS`。后续任何失败均不返还凭据。沿用 #487 的模块私有 WeakMap 和冻结空对象，未加入新的凭据签发路径。
3. 仓库将现有连接、准备结果、共享删除函数及私有世界观清理回调传给 `importPreparedBackup`。它同步申请同页会话，进入 `withBrowserLock`。Web Lock 名为 `heijin.turn:${saveId}`，沿用 `ifAvailable: true`，占用时拒绝，保留无锁 API 时原有分支。锁回调开始后才开写事务。
4. 每次进入事务回调先 `session.check()`，再复读并比较原始快照。任何冲突都在恢复或删除前抛出 `IMPORT_CONFLICT`。复核始终位于同一笔覆盖写事务内。
5. 等待事务 complete 后，仍在锁内调用原 `retireWorldviews`，保留该私有方法对清理失败的处理。退出锁后先通知小剧场，再发图片时间线的页面事件和跨标签存储通知，最后返回结果。已取得的会话在 finally 中释放，包括锁失败、冲突和事务异常。没有改变通知本身的异常处理。

## 读写范围与回滚

| 范围 | 实际存储及边界 |
| --- | --- |
| 比较时的只读事务 | 沿用 [backupComparison.ts](../../../src/services/storage/backupComparison.ts) 的 13 个存储，即下列写事务范围去掉 phoneBookPosts 和 theaterVersions。 |
| 导入时的 readwrite 事务 | 按传入顺序为 saves、drafts、turnReceipts、turnUndo、saveControls、workflowInspection、oracleNotes、phoneBookPosts、theaterIndex、theaterBodies、theaterVersions、imageCollections、imageFiles、imageJobs、imageVersions 共 15 个。沿用原常量，未加入手动历史收藏。 |
| 两次共用的八类快照 | readSnapshot 依次读 saves、drafts、turnReceipts、turnUndo、saveControls、oracleNotes、imageVersions、theaterIndex。回执、撤回和剧场索引按 saveId 索引读取，其余按主键。sameSnapshot 仍比较物理键和结构化原始值。图片文件和剧场正文等没有额外纳入冲突条件。 |

- 快照匹配后，若提供图片则清理旧集合、版本、文件和任务，恢复规范化后的图片及其来源并生成版本。若提供小剧场则先清空该档索引与正文再逐条写入。显式空集合与字段缺失仍有区别。缺失且本机有对应记录时沿用 createdAt 身份检查和原错误。
- 在删除前记住旧草稿的有效修订号。原 `deleteRecords` 依次清理草稿、诊断、按索引找到的回执、撤回、纸条、该档键范围的书帖缓存、控制记录和正式存档。它与普通删除、不可读删除共用，只有一份实现。
- 添加正式存档，写入新控制记录、instanceId、epoch 及有值的官方世界书版本。若带草稿，其 draftRevision 取传入值和有效旧值的较大者加一。按原条件写入工作流诊断。图片缺失时省略 imageVersion，小剧场缺失时保留值为 undefined 的 theaterVersion。
- 普通删除或写入失败时由 [idb.ts](../../../src/services/storage/idb.ts) 中止并等待事务结束后传播错误，失败不发成功通知。请求成功不能代表事务已提交。可选诊断仍遵循 [updateInspection.ts](../../../src/services/storage/updateInspection.ts) 的局部错误处理，只有原事务已回滚且满足既有诊断中断和错误条件时，才沿用禁用诊断的再次执行。没有新增重试或拆成先删后写两笔事务。

## 等价性证据

- 基于基准提交和当前工作树的 TypeScript 语法树逐项比对，49 个公开方法签名不变，除 `importBackupWithVersion` 外其余 58 个类成员原文不变。仓库原 9 个顶层函数均保留唯一实现。从申请会话到方法结束的原 3,030 字节只移除一层缩进并将 `this.database`、`this.retireWorldviews` 换为传入依赖，逐字节比对一致。按 wc -l，仓库从 1,318 行变为 1,280 行，新模块 64 行。
- 从新模块沿相对 TypeScript 导入与导出递归检查 289 个文件，含类型依赖及入口，未发现返回仓库或新模块的路径。新模块没有打开连接。复用单一 readSnapshot、deleteRecords 和 retireWorldviews，不改其他调用方。
- 在基准生产代码上先运行新增测试，再用相同文件校验拆分版。两次均为 10 文件 284 项通过。覆盖 save-backup、save-snapshot-comparison、storage-snapshot-comparison、save-backup-upgrade、workflow-inspection、backup-status、global-worldbook-storage、unreadable-saves、image-generation 和 theater。
- [新增对照](../../../src/tests/save-snapshot-comparison.test.ts) 从公开入口覆盖损坏主档及关联记录。让最后一次 theaterVersions 写请求成功后分别中止或完成事务。中止分支断言 `TRANSACTION_ABORTED`、全库原始键值不变、解锁且无成功通知。成功分支依次观察写请求成功、事务完成、锁回调退出、小剧场存储通知、图片页面事件和存储通知，核对通知时会话仍占用、草稿修订号 12 → 13、新实例和 epoch、返回版本与数据库值一致、旧记录清除和其他档保留。两条分支均验证会话可重新取得且旧凭据不可复用。
- 原测试继续覆盖新建、同档、明确覆盖、拒绝未授权覆盖、残留数据、八类快照逐类变化、锁回调前另一连接写入、并发导入、删除及写入失败、配额不足、多档独立、附件与旧备份兼容。上述晚期中止和通知顺序采用 fake-indexeddb、可控锁及事件记录。世界观清理的位置由源码对照核实。

## 本地验收

Node 24.19.0，npm 11.9.0。工作区最初完整检出时磁盘空间不足，改用独立稀疏工作树，省去 docs 中的大型历史证据，保留源码、测试及基线。使用同一 package.json 和锁文件在独立临时目录执行 `npm ci --offline --no-audit --no-fund`，安装 163 个包，核对工作树依赖与安装产物一致。使用系统 Chromium 和仓库的桌面、手机配置，模型相关测试使用 Mock。

| 检查 | 结果 |
| --- | --- |
| 存储与请求基线 | 11 文件 493 项通过。包括会话并发、提交、撤回、历史收藏、导入后重开再提交与幂等重放、下一回合消息投递、冒险模式、原生 229 份完整请求及 20 对缓存前缀、七套文学预设与对照档案。 |
| `npm run prompts:check` | 6 文件 141 项通过。 |
| 双端连续五轮 | [跨标签确认](../../../e2e/backup-ui.spec.ts)和[损坏主档恢复](../../../e2e/history-saves.spec.ts)各在桌面、手机连续五轮，20 项通过，0 跳过、0 失败、0 重试。 |
| `npm run check` | 457 文件 10,337 项通过。ESLint、提示词预算、命令目录、TypeScript 和生产构建均通过。18 条字数差异提示与 #487 的本地记录逐行一致，保留原有 Vite 配置、动态导入和包体积提示。 |

除上述工作区空间问题外，本次本地对照、浏览器和工程检查未出现测试失败。未修改基线、超时、重试或跳过条件。

各组测试有重叠，不能相加。实际页面从下载文件导入新档，检查同档提示和取消后原始数据。另一标签将第 8 回合更新到第 9 回合后，旧确认失败且逐档原始导出与更新后完全相同。重新比较并明确覆盖后，检查恢复内容、新实例身份和刷新后重读。损坏档路径检查原始导出、手动收藏保护及标准备份恢复。

[分支 PR 正文](https://github.com/WJT111222/HeiJinWangChao/pulls?q=is%3Apr+head%3Arefactor%2Fphase3-04-backup-import)登记最终提交、差异统计、普通 CI、双端核心、Chromium / WebKit 升级及[严格全量验收](https://github.com/WJT111222/HeiJinWangChao/actions/workflows/full-regression.yml?query=branch%3Arefactor%2Fphase3-04-backup-import)的实际运行和结果。严格全量遵守协调方的串行队列，只有明确获准才触发，并按最终 HEAD 绑定 release 和国际矩阵。未运行的项目不计通过。

## 风险、范围和回退

使用合成档案，未在玩家设备上模拟断电、物理磁盘损毁或穷举所有并发时序。世界观缓存清理和通知属于提交后的外部操作，无法回滚已提交的正式数据。此次保留其现有失败处理。未改其他删除、导出、撤回、结算、数据库升级、提示词、模型请求、界面、游戏逻辑、依赖或 CI。未实施后续拆分。独立反向撤销本次提交即可恢复原有文件布局，无需迁移或重写玩家数据。
