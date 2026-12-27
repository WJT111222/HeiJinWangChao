# 第二阶段 6/8 · 冒险模式人物与实体、开局场外世界阶段显式版本迁移

[主线基准 fc8223619dc97f8ac65dd567ef2ca130f3df6bc1](https://github.com/WJT111222/HeiJinWangChao/commit/fc8223619dc97f8ac65dd567ef2ca130f3df6bc1) 已合入 #479。开发分支 `refactor/phase2-06-adventure-stages`，目标 `main`。V1.5.0，[Issue #371](https://github.com/WJT111222/HeiJinWangChao/issues/371) 保持开放。最终提交、GitHub 差异统计、核心关卡和 CI 作业链接由[本分支的 PR](https://github.com/WJT111222/HeiJinWangChao/pulls?q=is%3Apr+head%3Arefactor%2Fphase2-06-adventure-stages) 正文记录，避免写入提交自身的 SHA 后又改变 SHA。

## 六个位置，三个玩家模块

按[模式审计](../phase1/04-mode-differences.md)、[旧替换表](../phase1/evidence/replacement-adventure.csv)、[第二阶段路线](../phase1/10-implementation-roadmap.md)及[正文规划先例](05-adventure-story-explicit.md)核对。以下路径相对各自目录，均为完整 UTF-8 稿。行号只供复核。

|原模块 ID|相对路径|旧行号及参数|行数|探索 / 冒险字节|
|---|---|---|---:|---:|
|`stages.opening.entities`|`opening/entities.md`|44 A03、45 A04|48|4,824 / 4,857|
|`stages.regular.entities`|`regular/entities.md`|44 A03|46|4,656 / 4,671|
|`stages.opening.world`|`opening/world.md`|44 A07、47 A08、52 A09|63|7,407 / 7,395|

- 三个共同正文位于 [scripts/prompt-fragments/stages](../../../scripts/prompt-fragments/stages)。[modes.json](../../../scripts/prompt-fragments/stages/modes.json) 保存五对原文，`A03` 在两个人物模板各有一个槽。联系人和场外建档说明、开局归属、场外事件规则及末尾段落全部保留。实查第一、三份比任务说明的行数长，未按行截取。
- [prompts/stages](../../../prompts/stages) 下三个原文件仍是探索成品与可编辑默认稿。[src/prompts/adventureStages](../../../src/prompts/adventureStages) 下三个同路径文件是冒险成品。这六份只作输出，使用原来的三个模块 ID。没有新增 `.adventure` 注册项，清单仍为 127 项。
- [adventureText.ts](../../../src/prompts/adventureText.ts) 对三个 ID 直接返回 `?raw` 整稿。原五条规则的六个 `replace` 绑定全部移除。`stages.regular.world` 未增加分支或产物。基准与审计均只有 A01～A15 共 25 个绑定，A01、A02 沿用 #479，A05、A06 和 A10～A15 仍有 17 个原运行时绑定。未发现 A16～A20，未补造或提前迁移。
- 三份冒险静态资源合计 16,923 B 原文，随选择器所在分块加载。这个体积不代表压缩后的包增量。共同模板、参数和槽位处理只用于离线生成和测试。运行时没有增加文本查找、模型调用或验证。

## 维护及故障恢复

获准改字时，共同段落只改相应模板，模式差异只改 `modes.json` 的 `exploration` 或 `adventure`。从仓库根目录运行，审阅源和成品差异。本文所述迁移没有刷新清单、来源锁或正式基线。

```bash
tool=scripts/sync-command-catalog-fragment.mjs
node "$tool" --stages --list
node "$tool" --stages --sync
node "$tool" --stages --check
node "$tool" --planning --check
node "$tool" --offscene --check
node "$tool" --check
```

[离线脚本](../../../scripts/sync-command-catalog-fragment.mjs) 共用 #479 的读写路径。按每份模板规定的槽位次序一次展开，保留其余字符，参数中的 `$&` 按原字面写回。写入前检查整组来源与目标路径。检查和列举不写文件。只有内容不同的文件会在原目录写入随机临时文件，保留权限，刷盘、回读比较后原子改名。

[隔离测试](../../../src/tests/adventure-stages-sync.test.ts) 从删除六稿开始重建，连续三次同步各写 0 份。每份共同稿变化只更新两版。分别改变每个模式参数，A03 更新同模式两个人物稿，A04 只更新开局人物，A07、A08、A09 各只更新开局场外，复位后恢复全稿。独立对照四份规划稿及普通场外稿。末份来源丢失、空白、错序、重复、缺槽或参数空白时不提前写入其他稿。

逐个模拟六个写入位置的短写及进程强退。短写被回读发现并清理临时文件。原子替换按文件生效，强退后可能同时存在完整旧稿和完整新稿，也可能留下未改名的随机 `.tmp`。检查会报告未同步，重跑从来源恢复，不读取临时残片或残缺产物。它不提供跨六文件的事务或并发编辑锁。

## 选择、覆盖及恢复

[composer](../../../src/prompts/composer.ts) 和[浮生当前稿读取](../../../src/assistant/settingsTools.ts) 的调用位置未动。仍按回合和阶段选择，文学投影及纯爱普通 NPC 专用处理不改写这里的三个稿。只有无覆盖的冒险存档选择冒险整稿。其后照旧计算模板摘要、展开占位、生成原角色和消息。探索和浮生默认原文读取基础稿。模型路由、候选交接、阶段失败与恢复、数据库和存档格式未改动。

- [原文与历史顺序](../../../src/tests/adventure-text.test.ts) 重放旧替换，含锚点删除和重复输入。测试夹具按审计编号保留 15 条规则、20 个模块、25 个绑定及等值覆盖分组，另由 #471 的独立 CSV 和请求档案核验。
- [覆盖专项](../../../src/tests/prompt-overrides.test.ts) 验证原 ID 下等值、自写、空串和纯空白，旧方案、未知键保留、导出再导入、模式切换及恢复。等值覆盖仍按玩家稿，空白仍省略消息。[浮生专项](../../../src/tests/assistant-settings-tools.test.ts) 分开比较默认稿、当前稿和等值覆盖。
- 三项均为常驻 `system` 模块，固定顺序 300，原本没有独立开关。保留越权排序拒绝、其他可排序组及整阶段关闭行为。`adventure-mode`、`disabled-stage-turns`、`issue-194-legacy-recovery`、`drafts` 等复核无模式旧档、旧候选、开关、刷新、回滚和重放。没有增加第二份玩家配置。

## 独立采集与完整 HTTP 比较

在独立检出的干净基准及开发副本中使用 Node 24.19.0、npm 11.9.0 和同一锁文件。只用合成存档和 Mock HTTP/SSE。按[原生](01-native-request-baseline.md)及[文学](02-literary-request-baseline.md)流程，将采集结果写到仓库外的新目录，按同一场景及请求序号比较未经改写的 UTF-8 字节，再核对完整记录。前 3 行另与正式档案逐份核对。下列 SHA-256 为按采集顺序拼接 body 的摘要，文学按分片文件名字典序。摘要仅作索引。

|样本|请求数|每侧原始字节|两侧共用 SHA-256|
|---|---:|---:|---|
|原生五协议、开局及普通四阶段|229|27,157,738|`ad69648f5cc09d41697de9e8bf83671ac47be730e089938728e540c98fe760fb`|
|七套文学与两条原生对照|360|34,782,936|`ca467caf25c433ed6bca28c0a36240c448f39bb6fa73910931c3fbc4e6943aa0`|
|文学扩展 64 场景，含工具往返和城市交接|81|7,635,233|`bb99b5eb0f49daddd5bb408ecf17a8fd36dddc3f36f2896c97a7dbe60f238a7c`|
|三目标及普通场外对照交叉采样|3,200|418,625,248|`70bb70797dfee5b768979aa65742574018ed0fa046fcb64b2f4ac39b682c26a0`|

3,870 个受控请求没有字节差异。包括字段顺序、消息边界、换行、角色和工具定义。原生 20 组前缀、激活结果、模块、候选状态和缓存标记一致。交叉采样以 `organizationDomainFixture` 和 `prepareStage` 固定候选，覆盖每个模块 × 五协议 × 两玩法 × V2/V3 × 纯爱/后宫 × 空及混合组织 × 十种覆盖条件。每个模块各 800 例，含上游人物及现场候选已就绪的场外请求。两侧各用 `captureNative` 一次出站后返回模拟 401，未写入输入状态。此处只验证组装和发包，实际成功结算由下列浏览器组另证。

另在两侧各自然运行 360 组。320 组相同，其余 40 组全部在 `peinture-1203`。按协议比较自然变化的 JSON 路径集合，与 #474 已存的两次自然采集相同。保留这些随机差异，未过滤字段或用自然样本替代受控断言。

## 工程和浏览器验收

使用锁文件离线安装，Chromium 154 桌面和 Pixel 7 模拟，Playwright 零重试。各组有重叠，不相加当作独立用例数。

|检查|本地结果|
|---|---|
|`npm run prompts:check`、`prompts:budget`、`catalog:check`|提示词 141/141。预算 stdout 和 stderr 分别逐字节相等，18 条原有字数差异提示未变。命令展示 Schema 与运行时匹配|
|22 文件专项|630/630，含 L001、L002、A01/A02、阶段稿、原生及文学、候选恢复、缓存前缀、管理中心和浮生|
|`npm run check`|修正下述测试类型错误后全量通过，452 文件 10,181/10,181，含 ESLint、类型检查和生产构建|
|原生开局、普通、默认及等值规划、原生防截断、V2/V3|干净基准 10/10。改后两端各 5 轮共 50/50。取实际落盘的 100 份 body、11,799,570 B 和 20 份回合记录与同端改前样本逐份比较，一致|
|[三个旧方案目标](../../../e2e/prompt-manager-v2.spec.ts)|双端初测 2/2，再各连续 5 轮共 10/10。实际导入含首尾空白的旧文本，逐项核对唯一入口、原文和恢复默认后的完整磁盘稿|
|管理中心、旧备份、冒险开局及 World 恢复|18/18，含旧候选只重试 World、重复操作及跨标签竞争|
|文学现场采集及关键五轮|`literary-request-baseline` 164/164，另跑 `@literary-key` 50/50|
|文学实际 UI 五轮|`literary-turn-baseline` 与 `literary-hulu-baseline` 40/40，210 份 body 共 23,210,120 B 及回合证据与正式档案相同|
|[文学基线文档](02-literary-request-baseline.md)列出的十文件浏览器组|126/126，含五协议、本地日期、词条、工具、流式与断点|

原生普通回合按 Story → Entities → Variables → World 各一次。20 份记录各有七次草稿写入、四个阶段候选、一次 revision 增量及一份回执，刷新后的正式状态与改前对应。开局另测三种城市方案的四阶段顺序。文学组每端每轮的流式切换覆盖两回合八次出站，续写和重新生成各为两次 Story 加其余三阶段各一次。合计 40 个已提交回合、280 次草稿写入，每回合增加一份回执。呼噜呼噜每轮原有三次自愈相关请求另计，不计入这 40 个回合。

核心关卡以 `npm run test:e2e:core -- --workers=1` 串行复核，含探索真实创角连续十回合与冒险浪潮 1124 连续三回合、每回合四次请求及刷新后完整存档对照。本地最终计数、GitHub 必需关卡、iPhone WebKit 和调度器未选作业在 PR 正文按最终提交分别列出。

### 首次失败与验证边界

第一次 `npm run check` 在 10,181 项测试已通过后停在 `src/tests/adventure-stages-sync.test.ts` 第 119 行，TS2339。临时文件清理断言使用 `readdirSync` 递归读目录时未指定编码，类型包含 Buffer，不能直接调用 `endsWith`。指定 `encoding: 'utf8'` 后原样保留不得残留临时文件的断言，重新通过 16/16 离线专项及完整检查。保留 Vite 配置加载、分块体积等构建提示。未修改时限、重试、基线、预算或业务逻辑。

未使用玩家渠道、付费模型或真机。Mock 能证明请求与程序内的候选、事务结果，不能保证真实服务响应。仓库按 GitHub 影响分析调度专项，本项不单独触发合并前全量八分片。

## 文件与回退

- 维护与成品共八个文件，包括 `scripts/sync-command-catalog-fragment.mjs`、`scripts/prompt-fragments/stages` 的三个模板和参数表，以及 `src/prompts/adventureStages` 的三个生成稿。
- 生产选择仅改 `src/prompts/adventureText.ts`。原 ID、角色、开关、世界书、纯爱、文学和破甲词、候选与存档链路无其他改动。
- 测试包括 `src/tests/fixtures/adventureContracts.ts`、`src/tests/{adventure-stages-sync,adventure-text,assistant-settings-tools,prompt-overrides}.test.ts` 和 `e2e/prompt-manager-v2.spec.ts`。本文件为验收说明。
- 独立回退时只还原本 PR 的单个开发提交，恢复原六个替换绑定并移除本次离线来源和冒险稿。随后复核 `--planning --check`、原生与文学基线、`npm run check` 及双端核心。无需改动 #477～#479，无需回滚玩家数据。
