# 第三阶段第一步 · 存档库打开与升级拆分

关联 #371。分支 `refactor/phase3-01-save-database`，目标 `main`，开发基准 `58b0b48c063a1c4be556aefdb00ece5a1f0a9af1`，已含 #483、#482、#484。正式版本 V1.5.0。

[本分支 PR 的远端验收附表](https://github.com/WJT111222/HeiJinWangChao/pulls?q=is%3Apr+head%3Arefactor%2Fphase3-01-save-database) 记录最终 base、head、文件数、增删行、双端核心关卡、两种浏览器历史库及必需 CI 的实际结果。采用附表以免把被测提交自身的哈希写入该提交，产生另一个未经核对的版本。

## 审计先于拆分

[事务清单](01-save-repository-transactions.md) 按基准声明行记录 49 个公开方法、3 个私有方法、私有构造器及内部提交边界。核对了每个事务的申请范围、完成信号、失败回滚、跨标签竞争和调用方。数据库仍为 `heijinwangchao` V22。17 个对象存储、10 个索引、键路径、升级顺序和历史版本路径详见清单。没有改变单档格式或历史样本。

最需要保留的三个边界如下。

1. 升级事务原子提交。`blocked` 先拒绝本次调用，底层请求稍后仍可能成功，届时只释放连接。正常连接被替代时先关闭，再通知页面。普通打开成功后还需检查图片元数据，这一步的失败不能撤销已完成的升级。
2. 正式结算先预读回执和控制行，异步恢复世界书在写事务外。随后在写事务内重新核对，将状态、下一草稿、回执与适用的撤回点一起提交。只有事务 complete 后才报告成功。诊断请求和配额错误保留原有处理分支。
3. 备份对比的读事务在玩家确认前已经结束，覆盖时另开写事务复核。撤回、历史节点恢复和备份覆盖各自有独立的并发依据和写事务。跨库清理与主库提交也没有共同回滚点。

## 改动范围

| 路径 | 职责 |
| --- | --- |
| `src/services/storage/saveRepository.ts` | 以 `wc -l` 计从 1,625 行变为 1,517 行（按编辑器计末尾空行则为 1,626 和 1,518）。保留原 open 参数、默认库名、私有构造器、close、全部业务事务及版本常量原导出路径。 |
| `src/services/storage/saveDatabaseConnection.ts` | 新增 131 行。持有原物理版本常量、打开请求、升级事务、既有建仓及游标辅助函数的调用、诊断收集、阻塞与连接释放。 |
| `src/tests/save-database-lifecycle.test.ts` | 新增独立的 fake-indexeddb 生命周期测试。 |
| `docs/refactor-round2/phase3/01-save-repository-transactions.md` | 逐方法事务表、数据结构、升级路径及跨库边界。 |
| `docs/refactor-round2/phase3/01-save-database.md` | 本报告。 |

数据库模块在原 onsuccess 的 try 内同步调用传入的构造函数回调。构造异常仍关库并传出原错误，连接层无需反向导入 SaveRepository。既有 `saveDatabaseOpen.ts` 继续负责外层提示、延迟和取消，纸条及剧场辅助函数仍可引用其诊断接口。没有新增运行时检查、重试、迁移或存档业务依赖。

将原 open 与拆分后函数体逐行对照，除缩进和构造回调外内容一致。按 TypeScript 类成员核对，open 签名保留，其他成员原文相同。`close` 到文件末尾逐字节相同。静态相对导入检查未见从新模块回到仓库或自身的循环。未改动应用入口、提示词、文学预设、世界书、模型请求、游戏规则、历史哈希、玩家配置、界面、依赖或 CI。

## 验收记录

独立工作树使用 Node 24.19.0、npm 11.9.0 和仓库锁文件离线执行 `npm ci`。拆分前运行下列 17 份既有存储测试，404 项通过。随后在原实现上运行新增的前三项测试，3 项通过。在原生产构建上 Chromium 历史库 40 项通过。

```bash
npm test -- src/tests/{saveRepository,save-database-open,save-database-upgrade-diagnostics,image-storage-upgrade,save-backup-upgrade,storage-history,save-backup,save-snapshot-comparison,storage-snapshot-comparison,history-saves,history-recovery-protection,turn-undo,turn-commit,stage-concurrency,workflow-inspection,storage-environment,unreadable-saves}.test.ts
npm test -- src/tests/save-database-lifecycle.test.ts
npm run prompts:check
npm run check
npx playwright test -c scripts/browser/playwright.config.ts --project=chromium
npx playwright test -c scripts/browser/playwright.config.ts --project=webkit
npm run test:e2e:core
```

| 检查 | 拆分后结果及证据 |
| --- | --- |
| 存储定向 | 上述 17 份和新增文件合跑，18 份、408 项通过。新增第四项验证构造抛错后连接关闭且错误对象原样传出。 |
| 生命周期 | 新建后对照 V21 样本全部 store 及 index 元数据。同版再开只观察到首次建库的 oldVersion 0，存档原始行和读回值相同。主动关闭不通知，版本变化回调恰好一次，回调时旧连接开启事务已报 InvalidStateError。同版本异常图片结构释放连接且无升级失败诊断。 |
| 历史升级与失败 | `storageHistory` 有 25 份存档库样本覆盖 V1–V21。逐行对照原始数据及旧纸条例外，核对剧场版本回填。V3/V7 旧连接占用、排队写入、升级中止，V19–V21 结构异常回滚，建索引抛错、异步请求失败和打开错误提示均在专项内。 |
| 结算与恢复 | 涵盖同档并发与撤回、历史恢复、备份导入导出、旧确认失效、100 回合重开及幂等重放、草稿或回执写入失败整笔回滚。`stage-concurrency` 覆盖锁缺失、拒绝和作用域释放。 |
| 浏览器 | 本地系统 Chromium 跑生产包，40 项通过。按工作流另跑首次打开、V4 样本和旧纸条 4 项各五轮，20 项通过。两端双标签专项见下。WebKit 采用仓库 Actions 的独立浏览器作业。 |
| 工程 | `npm run check` 一次通过，457 个文件、10,315 项单元和集成测试全部通过。含文件名、ESLint、提示词同步及预算、命令目录、TypeScript 和 Vite 生产构建。预算输出 18 条三段专属字数差异超过 20% 的提示，未修改门槛。 |
| 请求抽查 | `npm run prompts:check` 6 个文件、141 项通过，含正式请求基线。全套 Vitest 另含原生与文学完整请求、历史哈希和旧存档回归。未重录预期。 |

双标签专项使用 `e2e/save-backup-upgrade.spec.ts` 和 `e2e/turn-undo.spec.ts`，筛选 `真实双标签|跨标签|另一个标签|无 Web Locks`，桌面、手机分别执行 7 项。本地 14 项通过。两端均核实 V3 旧页关闭后写入失败、旧版本重开失败、覆盖后存档和草稿保留，阻塞期间记录不变，释放后重试可导入。另验证旧确认不能多退一层、生成期间拒绝撤回和无 Web Locks 时仅一次撤回成功。

核心关卡与 GitHub CI 的同提交结果见页首验收附表。双端核心共 250 项，保留原有断言、时限和零重试参数。历史数据库专项包含首次建库、历史存档、世界书与图片库、跨页、诊断与失败回滚，不能把浏览器测试总数解读为不同存档版本数。

## 边界与下一步建议

历史样本覆盖 V1 至 V21，不能代表每种外部损坏组合。未在物理 iPhone、实际用户数据、真实磁盘故障或所有浏览器进程调度下穷举。应用保留旧的阻塞与错误语义，未引入修复流程。验证使用存档夹具和 Mock，无真实付费模型调用。

后续若单独拆分，建议先研究只读列表和原始导出，两者分开保留各自的错误语义。把备份比较和写入间的再核对、正式结算和撤回的共同写入范围作为后续审查重点。本步没有实施这些变更。独立回退时反向撤销本 PR 提交，原仓库重新持有连接代码，无需降库或改写存档。
