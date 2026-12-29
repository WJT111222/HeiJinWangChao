# 第三阶段 08 · 人物管理、变量与记忆维护事务

关联 [#371](https://github.com/WJT111222/HeiJinWangChao/issues/371)，开发分支 `refactor/phase3-08-save-management-memory`，目标 `main`。基准 `81b260a5737ce1f0c95178b128784b8be11a2eb6`，树 `674c067b87ec71152f7070a3fcf0383db9c71197`。已核对 #494 的合并提交是该基准的第一父提交，#496 获批候选为第二父提交，候选与合并提交同树。

## 变更边界

- `src/services/storage/saveRepository.ts` 从 968 行变为 655 行。按 TypeScript AST 比对，含静态 open 在内的 49 个公开方法签名逐字相同。13 个目标入口按原参数顺序传入原连接，其他类成员原文不变。保留原有 async 声明，包括非 async 的 loadVariableSnapshot 在错误键上同步抛错。其余入口的事务前解析失败仍通过 Promise 拒绝传播。
- 新增 `saveManagementOperations.ts`（342 行）。8 个入口、VariableSnapshot、variableBasis、variableSnapshot、recoverOpeningGuide 在此维护。VariableSnapshot 由原路径导出。原 `saveManagement.ts` 仍只承担既有摘要、原始导出等职责。
- 新增 `saveMemoryOperations.ts`（62 行）。5 个入口共用原有 readState、readStoredState、readControl、writeControl 和 assertMemoryLineage。没有引入新连接、仓库反向引用、额外缓存或调度层。两模块递归静态相对导入检查共访问 318 个 TS/TSX 文件，没有指回三个入口文件的边。
- 迁出方法体把 `this.database` 换为连接形参后，语法标记逐一相同。三个辅助函数原文相同。保留 `commitTurn`、草稿、撤回、备份、日记、记忆调度和模型层原文。没有修改提示词、基线、界面、依赖及 CI。
- 正式版本 V1.5.0。主库 `heijinwangchao` 物理版本 22。首建结构与历史 V21 样本的 17 个仓、10 个索引、键路径及属性对照见 save-database-lifecycle。存档 Schema 17、普通备份最高 10、原始导出 1。沿用原升级路径。

## 事务对照

以下为基准和拆分后共同的顺序。组内对象存储按发起事务的参数顺序列出。前两列分别为原公共方法及新模块函数，除避免与领域函数同名的两处之外，内部函数沿用同名。

| 分组 | 模式 | 对象存储 |
| --- | --- | --- |
| 快照 | readwrite | saves、drafts、saveControls |
| 编辑 | readwrite | saves、drafts、saveControls、workflowInspection |
| 时间线 | readwrite | saves、drafts、turnReceipts、turnUndo、saveControls、workflowInspection |
| 记忆读 | readonly | saves、saveControls |
| 记忆写 | readwrite | saves、saveControls |

表中“读三项”依次读取存档、草稿和控制行。一般路径用 readState 在内存中投影并校验草稿保存版本。标记“兼容读”的路径使用 readStoredState，可能在读取存档后立即补写旧格式、缺开局城市或旧手机版本，仍在同一事务内。“保存草稿”只在对应分支执行，沿用 persistDraft，先读诊断，再写规范化草稿，有当前或先前草稿诊断时按原归属更新诊断。诊断存在时还可能回读控制行和草稿。

| SaveRepository 入口 | 内部函数 | 分组 | 读写顺序及提前返回 |
| --- | --- | --- | --- |
| loadVariableSnapshot | 同名 | 快照 | 读三项，缺 epoch 时才写新控制行，返回含实例与时间线的快照 |
| savePlayerVariables | 同名 | 编辑 | 读三项，核对完整依据，无变化返回，有变更时再读控制行，写存档、保存草稿、写控制行 |
| updateSystemShop | 同名 | 编辑 | 读三项并 checkShopView，应用兑换、补货或转换，再读控制行，写存档、保存草稿、写控制行 |
| removeListEntry | removeSaveListEntry | 编辑 | 读三项，复核实例、两种版本及草稿指纹，处理引用并核对待处理聊天，再读控制行，写存档、保存草稿、写控制行 |
| setNpcImportance | setSaveNpcImportance | 时间线 | 兼容读三项，核实例后判重放。新操作写存档、保存草稿、写控制行 |
| setOpeningTimeZone | 同名 | 时间线 | 读三项，按 saveId 数回执。none 返回，repair 和 change 再读控制行、写存档。仅 change 且有草稿时重置场景并保存草稿，最后写控制行 |
| setManualPartner | 同名 | 编辑 | 读三项，核实例、创建时间、两种版本、草稿和行动窗口。伴侣段未变返回，否则再读控制行，写存档、保存草稿、写控制行 |
| setHaremGenderPreference | 同名 | 时间线 | 兼容读三项，核实例、修订号、草稿版本与回合，按关系模式协调候选，写存档、按条件保存草稿、写控制行 |
| loadMemoryStatus | 同名 | 记忆读 | 读存档、控制行，缺失时 paused 为 false，不建行 |
| loadMemoryContext | 同名 | 记忆写 | 读存档、控制行，缺失时写新控制行，返回同一视图下的状态、saveId、epoch 和暂停标志 |
| checkMemoryLineage | 同名 | 记忆读 | 先读存档，再读控制行核验时间线 |
| saveMemoryCompression | 同名 | 记忆写 | 事务前解析批次及结果，事务内先读控制行核时间线，再兼容读最新存档，应用压缩、写存档 |
| saveNpcSummary | 同名 | 记忆写 | 事务前解析批次及结果，事务内先读控制行核时间线，再兼容读最新存档，核人物来源、应用总结、解析整档并写存档 |

## 并发、失败和通知

1. 变量管理器和浮生变量操作共享快照与保存入口。首个等待前捕获依据、编辑数据副本、已知信息及原人物和地点 ID。variableBasis 只对正式状态调用 withoutDiaryData，完整草稿、实例和 epoch 仍在依据内。先禁止编辑日记与自动开关，再合入最新日记和设置，保持自动开关缺失时的省略。按原条件保留正文来源，动态变化时才换 momentEditVersion。管理版本与正式修订号分别处理。
2. 变量保存、删除、开局时区、伴侣、私密偏好在 reserveStageSession 后使用浏览器必需锁。人物重要性仍使用可选锁。事务中检查会话，finally 释放。商城的 StageGuard 属于 systemShop 工作流，事务不二次加锁。已有正文时保留 afterStoryTurnId 处理。商城单独构造 epoch，其他变更沿用 advanceSaveEpoch。变量、删除、商城及伴侣变更清除 lastUndo 和 lastNpcManagement，人物重要性写入新的管理回执，偏好变更只清 lastUndo。时区保持既有单独处理。
3. 人物重要性先核实例，再查 operationId，核对请求签名、管理版本、人物身份与选择。命中时返回 replayed，不再次执行管理写入。旧档兼容补写仍可能发生在重放判断之前。新操作核正式和管理版本、草稿版本与回合后再应用。人物管理不追加正式回合、撤回点或推进世界时钟。
4. 时区弹窗传入完整比较依据。复制草稿后在浏览器锁内、数据库事务前处理 change 的原始指引。只有未截断、无已有指引、重新解析且时间窗口有效时才计算前后哈希，只有来源匹配才更新。事务中仍核实例、可选 epoch、整档及草稿指纹和回执。
5. useMemoryMaintenance 读取状态。memoryMaintenance 工作流仍持有原 `heijin.memory:${saveId}` 锁，模型执行在数据库事务外。checkMemoryLineage 保留独立入口，写回时仍直接在写事务内调用 assertMemoryLineage。撤回、替换、人物管理和变量变更可使旧批次以 MEMORY_TIMELINE_CHANGED 拒绝。即便 epoch 相符，仍要核对人物身份及来源。合法的跨连接正式提交或日记修改须保留，写回不会自行推进回合、正式修订或草稿版本。
6. 所有入口经 idb.transaction 等待工作完成和事务 complete。错误路径等待中止，移除取消监听。只有变量保存检测到人物或地点移除、列表删除对应类型时才在提交和锁返回后通知图片。可选诊断普通请求失败沿用局部处理，只有整笔已中止、诊断请求被中断、没有主动取消且错误类型符合原条件才去掉诊断仓重做。正式写入失败和末笔成功后主动中止均不新增业务重试。

## 等价性证据

开发基准副本校验 1,577 个 src 原文件的 Git 对象，仅额外放入两份公共入口测试。依赖使用相同锁文件和 Node 24.22.3。受控探针在各自独立的源码副本中固定时间、随机源和 UUID，使用 fake-indexeddb 和可记录的 Web Locks。每一步前后独立读出主库 17 仓全部键值。记录返回值、异常类型、错误码和消息、同步与异步区别、事务参数、请求及事件顺序。保留字段顺序与 undefined，不比较错误堆栈中的源码位置。

- 每版 14 组 140 步，含准备和其他业务操作。13 个目标入口共 95 次调用，48 成功、47 预期异常（1 同步、46 异步）。目标调用 93 笔事务、343 个请求。37 对会话、38 对进入和释放的锁，另有一次锁请求未获准。7 对取消监听，2 次提交后图片通知。
- 两版记录各 5,093,638 字节，cmp 完全相同。SHA-256 均为 `7e0f887352d47d4ecbc18f9896a2fb6d16742524194572262ca9ce71e212446b`。复审包中 probe/controlled-steps.tsv 为按操作检索的请求清单，原始文件为 controlled-base.json 和 controlled-dev.json。
- save-management-memory-atomicity 在相同原始记录的副本先观察正常成功序列，再于末笔真实请求 success 事件中中止事务，核对成功事件、abort 和调用方拒绝的先后关系，验证 17 仓回滚、通知、会话、锁及监听。中间请求错误通过锁定版本的 fake-indexeddb 队列注入，未替换生产事务。可选诊断普通失败和中断各测读写两种情况，另测主动取消。
- save-memory-concurrency 用两条实际仓库连接测试四种时间线过期和两种合法并发写回。save-management-memory-operations 直接向两模块传入单一连接，核对每次的事务范围、顺序与额外打开次数。

## 本地验收和证据归属

| 验收 | 实测结果 |
| --- | --- |
| 相同公共入口及关联测试 | 两版均 54 文件、1,056 项通过。文件哈希清单、用例名称及结果一致。基准 333.72 秒、开发 187.14 秒，机器负载不同，耗时不作性能比较 |
| 新增公共入口测试（已计入上一行） | 原子性文件 39 项，跨连接记忆文件 6 项。原子性含 33 条末笔成功后中止、4 个可选诊断分支、1 个主动取消、1 个同步与异步错误对照 |
| 事务事件复核 | 独立取证副本固定 UUID、在断言后导出 33 个正常对照、33 个末笔中止及 15 个队列请求失败。两份 81 行记录各 44,987 字节，SHA-256 均为 `9374bda63a44cd0b2143dd043b0da202cf3135d4fcfa90e901757ed9b8aeed1c`。失败注入归在对应测试内，不叠加为独立用例 |
| 两模块直测 | 开发版独跑 2/2。直接使用传入的连接，未额外开库 |
| npm ci、独立 npm run prompts:check | 锁定安装成功，提示词 6 文件 141/141 |
| npm run check | 477 文件 10,580/10,580，含新增的 47 项。命名、ESLint、势力同步、预算、命令目录、TypeScript 和内含的 npm run build 均通过 |
| 关联 Playwright | 8 个指定文件，桌面 43 项通过，手机 31 项通过。memory-maintenance 的 7 项和 npc-memory 的 5 项原本仅桌面运行，手机共 12 项条件跳过。另跑 mobile-archives 与 mobile-batch2 中 4 个手机记忆场景，4 项通过 |
| npm run test:e2e:core | Chromium 双端各 125 项，250/250，24.5 分钟，0 重试 |
| 类型检查器公开签名 | 分别展开每个方法的声明和推断返回类型，49 行输出各 4,100,788 字节，SHA-256 均为 `6ddaaa7cd918bca2710d2144b2448a2622b8432286a674c5173cee4d454ea1cc` |

测试使用合成档案和 Mock 响应。关联浏览器用例覆盖另一标签在变量编辑期间归档日记或关闭自动写作、撤回时两类总结在途、刷新后的暂停与手动恢复、正式重发、人物选择、管理冲突及待输入草稿。浏览器使用项目的 desktop 和 mobile 两种 Chromium 配置，移动视口不等同于 iPhone WebKit。

### 最终提交上的双端五轮

`--list` 已核实 `e2e/npc-importance.spec.ts:92` 为“双标签页管理CAS与待输入草稿持久化，操作不发请求也不推进时间”。保留原断言、时限和设备条件，补查刷新后的回合、人物选择、草稿 ID、版本及待输入状态。上表关联回归中的各一次不计入五轮。逐轮结果必须绑定包含本文件的最终提交，统一追加到本 PR 正文及交付报告，避免为了补写结果改变被测提交。复验命令如下。

```bash
CI=1 npx playwright test e2e/npc-importance.spec.ts:92 --project=desktop --workers=1 --repeat-each=5 --trace=on --reporter=list
CI=1 npx playwright test e2e/npc-importance.spec.ts:92 --project=mobile --workers=1 --repeat-each=5 --trace=on --reporter=list
```

复验时为两端指定不同的 --output 目录保存原始 Trace。正式结果以本 PR 普通 CI、单独的双端五轮日志、截图和 Trace 对照为准。本轮不调度严格全量。

## 首次异常、限制与回退

- 定向 ESLint 首查发现门面仍导入两个同名领域函数，已去掉无用导入。原子性测试首次 25/26，选中在场人物被原有 NPC_REMOVAL 拒绝。改用离场人物验证实际删除及回滚。模块直测首次 1/2，把人物总结误认为改写人物原始记忆。按 applyNpcSummary 的实际路径核对完整存档和 memories.npcSummaries 后通过。
- 外置探针首次校准 V16 时缺旧币制数据，并误选了在场人物。改用已有旧币制夹具与离场人物。第二次校准显示在 fake-indexeddb 中，记忆保存前已取消可能报 InvalidStateError 11，写入待决时取消报 AbortError 20，变量保存预先取消为 AbortError 20。保留真实错误，不将特定引擎错误码推广至所有浏览器。没有据此修改产品。
- 首次日志、事件序列、逐步键值和散列随交付包保留。受控结果限于所列合成路径，未模拟真实用户数据、外部模型或物理设备断电。构建的 Vite 配置兼容及包体积提示仍保留，未调整依赖或分包。
- 单独回退时反向撤销本 PR 的业务提交和测试、文档，在回退分支复跑相同公共入口测试、工程检查和浏览器关卡。没有数据库或存档格式迁移，无需倒退玩家数据。后续若有其他提交引用新模块，先核实导入关系。
