# 第三阶段 06 · 草稿管理与候选恢复

[Issue #371](https://github.com/WJT111222/HeiJinWangChao/issues/371) · `refactor/phase3-06-save-drafts` → `main`。开发基准为 [b921374866033e5f5f615f9ced94ea261498bd20](https://github.com/WJT111222/HeiJinWangChao/commit/b921374866033e5f5f615f9ced94ea261498bd20)，存储目录 Git 树为 `363d5d9d1febcf9551f8694da473c501680179d3`。[主线普通检查](https://github.com/WJT111222/HeiJinWangChao/actions/runs/52294175313) 成功。主线已包含 #485、#486、#487、#491、#492 及并行的 #490、#488、#489、#493。

## 职责和依赖

[SaveRepository](../../../src/services/storage/saveRepository.ts) 从 1,171 行变为 1,058 行。五个公开异步方法继续接收原参数，使用原连接调用 [saveDraftOperations.ts](../../../src/services/storage/saveDraftOperations.ts) 的五个同名函数（158 行，含三个私有来源函数）。默认参数仍在仓库入口求值。用 TypeScript 语法树比较了含静态 open 和 close 的全部 49 个公开签名，文本、顺序均相同。五个入口逐项转交原参数。把 `this.database` 对应到传入的 `database` 后，迁出方法体的词法单元逐个相同，三个辅助函数的原文相同，类内其余成员未改。

内部模块复用第五步的 `readStoredState`、`storedInstance`、`replacedMessage` 和现有控制行、纸条、诊断、锁及领域函数。它不接收仓库实例，不打开新的主库连接，不保存共享可变状态。沿相对路径静态遍历 TypeScript 导入未发现回到仓库或新模块的依赖。版本仍为 V1.5.0，主库 `heijinwangchao` V22、存档 V17、普通备份最高 V10、原始导出 V1。建库、索引、键路径、存档和草稿格式未改。

## 主库事务对照

下表为拆分前和拆分后共同的边界。每次正常调用只开一笔主库事务。写操作复用 `inspectionTransaction`，读取复用 `transaction`。两者都等工作返回且收到 complete 后才报告成功。请求失败或业务异常走原中止路径，等事务终态后传出错误。事务中已成功写入的记录一起回滚。

|仓库行 → 内部行|主要调用方|对象存储及模式|请求顺序与冲突边界|
|---|---|---|---|
|bindTurnAction 990 → 42|GameScreen|saves、drafts、saveControls、workflowInspection，readwrite|解析依据与行动，trim 后长度 1 至 100000。先占用同页会话，再以 required 和 ifAvailable 请求 heijin.turn:存档ID。事务内先 session.check，读正式档和当前草稿，比完整指纹和可选实例，再判待输入或正文停止后可重绑。写控制行，持久化草稿。锁回调等待事务，finally 释放会话。|
|saveRecoveredStory 1038 → 67|StoryStage 持原执行锁|saves、drafts、saveControls、oracleNotes、workflowInspection，readwrite|解析原稿，按租约预计算。事务内读正式档、草稿，比完整指纹，重新授权所选旧通知，重生成、验证收悉与其余事件、验证更新，再写恢复依据、可选来源、纸条、草稿和诊断。透传取消信号。|
|saveDraft 1047 → 86|创角、各阶段、TurnCoordinator、GameScreen|同上，readwrite|解析新稿和可选依据，预处理来源。读正式档核对 baseSaveRevision，读草稿，区分初始和更新。检查关系命令，发布或复核来源，最后持久化。沿用传入信号。|
|loadDraft 1051 → 125|创角、阶段生成、旧续写、协调器、撤回与手机聊天|drafts，readonly|按 saveId 取一次。缺失返回 undefined，损坏或错键报 CORRUPT_DRAFT 并保留原值。允许读过期草稿供后续检查，不访问正式档。|
|deleteDraft 1055 → 137|TurnUndoControl、usePrivateChat|drafts、saveControls、workflowInspection，readwrite|读草稿，核对版本、可选完整依据和可选实例，再读控制行。仅有控制行时清来源、推进 epoch 并写回。按下述分支重置或删除。上层原有持锁和后续独立读稿不变。|

- 绑定继承 turnId，重新冻结待处理私聊，保留动态，draftRevision 加一。按原顺序清 input、取消 memoryPaused、删除 lastUndo 和 storyOrigin。已有候选时不能借此改写行动。正式 revision 不推进。
- 初始写入要求库中无稿，草稿、正文和执行版本为零，未请求阶段，variables 和 world 的请求版本为零，无四阶段候选或待处理动态。保留原有判断字段。更新先比旧版本，提供 basedOn 时还比完整指纹，防止同版本不同时间线的迟到写入。随后调用 `validateDraftUpdate(old, draftForStorage(next))`，保留执行尝试、候选依赖、旧通知授权约束和后续关系命令检查。
- 前三个入口的 `readStoredState` 会在旧 Schema、缺失开局城市或手机版本变化时按原条件回写。此写入同属当前事务，后续草稿冲突也会撤销它。候选保存不执行正式结算。
- 私聊或动态待处理，或传了 expected 且为普通回合时，重置为新 turnId 的空输入普通草稿，草稿版本加一，保留基准版本、开关和待处理项。否则物理删除并清理草稿诊断，保留正式回合诊断。无控制行时不补建。

## 来源、纸条与诊断

`prepareWorldview` 和按实例维护的 pendingWorldviews WeakMap 仍在仓库中。旧候选与失败重生成所用的未发布快照保持隔离。租约存在且有依据时，正文版本变化或新增末条正文失败会走发布路径。专用旧通知恢复先用预演的替换稿计算摘要，在写事务内基于实存草稿重新裁定。普通保存不能创建这一授权。

1. `checkStoryPublication` 核对 saveId、turnId、baseRevision、storyRevision、draftRevision，在主库写事务前恢复附属库 turnWorldviews 快照并计算正文摘要。摘要不在主库写事务内等待。
2. `checkStoryLease` 在事务内读控制行，比实例及 epoch。未发布新正文时沿用对 generation 和 worldviewHash 的核验。冲突或来源失效沿用 DRAFT_CONFLICT 或 worldbook.unbound。
3. `publishStoryOrigin` 先核租约，再按已交付 ID 消费匹配的一次性纸条，保留历史，写入 owner、generation、instance、worldviewHash、sourceHash。普通保存只在正文就绪且版本变化时传入纸条 ID。失败不能消费，新纸条不受旧请求影响。
4. `persistDraft` 先读旧诊断并收集候选详情，写投影后的规范草稿，按需单独写诊断，保留正式回合历史。诊断关联原有 owner、代次及草稿版本。可选请求局部错误沿用既有处理。只有诊断请求被中断、事务确已中止、非用户取消且错误符合原分支时，才移除 workflowInspection 再做一次。主业务失败和末笔成功后的主动中止不走该分支。

世界书绑定与版本读写、工作流诊断读取、手机交流、动态、撤回输入和正式撤回、提交仍在原路径。助手无这五个方法的直接调用。AiConnections 的同名 loadDraft 是设置页局部函数。未改 AI 传输、协议解析、调度、诊断实现、提示词、玩法、界面或备份。

## 拆分前后实测

使用 Node 24.22.3、npm 11.9.0、锁文件及 npm ci。保留独立干净基准，在另一份基准副本只覆盖测试。生产改动前后核实 16 个测试文件哈希相同。两边各通过 332/332（21.57 秒、30.61 秒）。[模块直测](../../../src/tests/save-draft-operations.test.ts) 在开发版另过 1/1，直接传已有连接调用五个函数，检查重置、拒绝旧恢复依据、物理删除及正式档不变。

- [草稿契约](../../../src/tests/save-draft-contracts.test.ts) 9 项覆盖双连接初建和更新竞争、错键与损坏隔离、同版本不同内容且有无 basedOn、实例冲突、绑定和会话释放、删除与重置、私聊和动态、旧档补写成功后冲突回滚及后续成功。
- [世界观](../../../src/tests/worldview-source.test.ts) 验证失败发布、原纸条换新、旧 epoch、重生成消费及历史保留、generation 或摘要不符时下游尝试失败。结合 oracle-note-history、worldbook-edition-turn 和 issue-194-legacy-recovery 覆盖来源丢失、旧通知选择、收悉和普通保存不能伪造授权。
- [诊断](../../../src/tests/workflow-inspection.test.ts) 在原有读写故障外，实测 saveDraft 诊断读取同步或异步报错仍只用一笔事务。诊断中断且整笔中止时两笔，第二笔仅去掉诊断库。用户取消和主草稿写失败各一笔且没有落稿，撤除注入后可正常保存。
- 同批还包括 saveRepository、save-lifecycle、drafts、stage-concurrency、turn-coordinator、turn-commit、turn-undo、save-backup、history-saves 及下表专项。分别覆盖过期读、旧响应与备份替换、撤回及历史恢复、阶段依赖和提交。
- 独立受控脚本使用合成存档、fake-indexeddb、固定时间和确定性 UUID。开局 17 步、普通回合 19 步、旧通知恢复 8 步，共 39 次成功、5 次预期 DRAFT_CONFLICT。比对每步前后主库 17 个对象存储的全部原始键值、操作返回或错误、请求和事务顺序。包括三次重开读档。排除取证事务后记录主库 45 笔、世界书库 17 笔，57 笔完成、5 笔按预期中止。两份记录各 461,765 字节，cmp 相同，SHA-256 均为 `f20542d1c7ce65ea993285279fc7536401daa58cc2b3cdc7d21a388519b3b149`。未对附属库做全库键值快照。

### 末笔请求成功后中止

[save-draft-atomicity.test.ts](../../../src/tests/save-draft-atomicity.test.ts) 的 8 项写入和 1 项读取在两版分别通过。故障注入在真实 IDBRequest 的 success 事件内调用 abort，核对 success → abort → Promise 拒绝，错误为 TRANSACTION_ABORTED（事务已回滚）。比较整个主库所有对象存储的原始键和值，核对无图片或剧场通知、无额外主库事务。移除注入后由测试显式再调用，核对成功请求序列一致，最后一笔 success 后收到 complete。涉及发布时另计主库写入前的 turnWorldviews 只读事务。

|测试行|操作|实测末笔请求|
|---|---|---|
|94|读取草稿|drafts.get|
|100|正常绑定并更新控制行|drafts.put|
|109|初次保存|drafts.put|
|114，两个参数|发布来源、发布且先消费一次性纸条|drafts.put|
|126|旧通知恢复并发布来源|drafts.put|
|157|候选含诊断详情|workflowInspection.put|
|162|物理删除并清理仅有的草稿诊断|workflowInspection.delete|
|172|重置并保留待处理私聊|drafts.put|

另在隔离副本补测两种组合，两版各 2/2。旧通知恢复消费纸条后在 drafts.put 成功时中止，原纸条和来源一起回滚。存在正式诊断时物理删除草稿，末笔变为 workflowInspection.put，中止回滚，成功时只留下原正式回合诊断。临时脚本随证据提供，未计入仓库用例总数。

## 双端实际交互

Playwright 1.64.1 和本地 Chromium 154.0.8037.57，桌面与 Pixel 7 模拟各自先用 --list 确认只选中 [persistent-workflow-acceptance.spec.ts 第 84 行](../../../e2e/persistent-workflow-acceptance.spec.ts#L84) 的「variables 待继续：常驻按钮执行剩余阶段，保存期不可取消，正式结算一次且刷新不请求」。基准各 1 轮通过。开发版每端单 worker、repeat-each=5、retries=0、forbid-only、trace=on。使用 Mock，未调用付费模型。

|项目|第 1 至 5 轮耗时（秒）|通过 / 跳过 / 失败|
|---|---|---|
|desktop|11.4、10.6、9.2、11.2、17.7|5 / 0 / 0|
|mobile|12.9、11.0、10.7、19.0、12.4|5 / 0 / 0|

逐轮核对网络、保存中和结算后截图、结算记录及刷新前后真实 loadGame 结果。只补发 variables 和 world 各一次（122,933 和 135,816 字节）。草稿版本依次观测到 5、8、9，正式提交后新回合为 0。提交前正式档未变，回合、修订和日志长度各从 1 到 2，已提交 turnId 属于原草稿。刷新后整份读档结果相同，零新增 POST。逐字节对比各端基准，响应一致，实发请求各差 40 至 46 字节，全部位于对应存档真实的 draft.turnId、state.createdAt、state.updatedAt 字节区间中，区间外差异为零。该浏览器场景使用自然 ID 与时间。

## 工程检查与首次失败记录

- 单独运行 `npm run prompts:check` 通过 6 文件 141 项。随后 `npm run check` 一次通过，含文件名、ESLint 零警告门槛、组织提示词同步、两组预算、467 文件 10,453 项单元及集成、命令目录、TypeScript 和生产构建。Vitest 290.19 秒，Vite 构建 10.93 秒。保留 Vite 关于未来配置加载器和大分块的警告，未调整构建。
- `npm run test:e2e:core` 通过 250/250（桌面、手机各 125，25.7 分钟），无跳过或重试。
- 新测试在基准生产代码上首次搭建时，末笔中止组 5 项未通过。3 项的预期事务序列漏了附属库 turnWorldviews 只读，2 项的诊断夹具误用 commands 分组。补上实际读取及正确的 entities 分组后 9/9 通过。诊断取消用例的第一版预计 TransactionInactiveError，实测 fake-indexeddb 在已中止事务上访问存储抛 InvalidStateError（11）。两版均精确断言实测错误。额外临时副本首次稀疏检出缺少 Vite 所需的 AUTHOR.txt，补齐原有 docs/tavernhelper-compat 后执行。所有修正只涉及新测试或取证环境。
- 另按用例标题选取 9 个 spec 的 19 个相关场景，双端 38 项。覆盖创角、保存中取消、阶段失败后继续、续写、禁用阶段、跨标签迟到响应、备份替换、历史恢复、撤回和舍弃。首次桌面 12 过 7 超时、手机 19 过，合计 31 过 7 超时。保留首次日志、错误现场和 trace。下表是同一批超时用例在无构建并行的情况下，按原时限、零重试单 worker 隔离对照。秒数包含该用例全部步骤。

|桌面用例|首轮等待点及现场|基准秒|拆分后秒|
|---|---|---:|---:|
|action-recovery:141，variables|5 秒轮询最后为 pending，失败页面已显示主角与现场生成失败|12.6|12.0|
|action-recovery:141，world|同上，页面已显示场外与网络生成失败|11.2|10.9|
|action-recovery:166|5 秒内未观测到提交入口，页面仍显示场外与网络保存中|8.3|9.1|
|disabled-stage-turns:88|30 秒用例总时限耗尽，预计第 4 回合，实读 3，页面正生成人物与实体|12.7|13.9|
|opening-life:68|5 秒内未定位到结算提示，现场仍在打开游戏界面|10.8|10.2|
|turn-undo:257|5 秒轮询最后为 1，页面快照已显示本回合已结算|8.4|7.3|
|turn-undo:274|5 秒轮询世界阶段仍 pending，快照显示场外与网络生成中|8.2|7.0|

同 7 项恢复项目默认双 worker，在无并行构建时再测，两版均 7/7（55.9 秒和 55.6 秒）。首次专项与类型检查和生产构建时间重叠，现场显示渲染或阶段等待超时，部分最终页面已达到目标。对照支持本机负载影响等待窗口的解释，无法单独证明其为唯一原因。未发现新的存储行为差异。未改原时限、重试、断言、跳过条件或调度。复核结果不改写首轮统计。

## 验收边界与回退

真实页面采用合成存档及 Mock HTTP/SSE，未使用付费模型。fake-indexeddb 的确定性中止覆盖请求成功到提交之间的窗口，未模拟真实硬件断电。双端连续五轮是 Chromium 项目，不代表 iPhone WebKit。最终提交、普通 CI 的实际作业、设备、跳过原因与链接以本次 PR 正文及交付证据为准。未启动严格全量。

独立回退时撤销本步单一提交，恢复原仓库内实现并一并撤销本步模块、测试增量与报告。没有数据库或持久化格式变更，无需迁移或重写存档。回退后可在基准副本叠加本步的公开入口测试复跑，不加载仅开发版存在的模块直测。未实施下一步。
