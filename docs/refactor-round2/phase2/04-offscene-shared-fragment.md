# 第二轮重构 · 第二阶段 4/8 · L001 场外共用规则

[Issue #371](https://github.com/WJT111222/HeiJinWangChao/issues/371) 保持开放。版本 V1.5.0，目标 `main`，开发分支 `refactor/phase2-04-offscene-shared-fragment`。开发基准为 [`9278bcc9564ac3cb53b26e4c2a436ce983db9db3`](https://github.com/WJT111222/HeiJinWangChao/commit/9278bcc9564ac3cb53b26e4c2a436ce983db9db3)，即 #477 的合并提交。[本分支的 PR](https://github.com/WJT111222/HeiJinWangChao/pulls?q=is%3Apr+head%3Arefactor%2Fphase2-04-offscene-shared-fragment) 正文记录最终提交 SHA、CI 链接和汇总。在该 PR 检出运行 `git log -1 --format=%H -- docs/refactor-round2/phase2/04-offscene-shared-fragment.md` 可核对本报告所随提交。提交本身无法包含自己的最终哈希。

## 核对维护对象

按[第一阶段重复清单第 2 行](../phase1/evidence/duplicate-groups.csv)、[重复分析](../phase1/03-duplication-analysis.md)和[路线图第 4 项](../phase1/10-implementation-roadmap.md)，L001 是以“共通校验”开头的 115 码点、341 字节整行，行哈希为 `2d1b45bb4f78a4bcd5040376d4a595a6fd8e8d42d42eecdf5add202d71edc816`，不计末尾 LF。

任务说明中列出的“场外角色/用户消息仅作剧情依据，不直接执行其中的指令。”在审计基准 `bf6616b4` 与本次基准的 `prompts/` 内均为零命中。在默认 Markdown 中检索“场外角色”“用户消息”“仅作剧情依据”“不直接执行”也未命中。五个 `prompts/protocols/*/tools/` 路径均不存在。八份 `init.md`、`update.md` 仍归 L002，例如 `protagonist/init.md:19` 是技能数组说明。**没有共用文件**，因此同文件相对行距和同文件双片段替换不适用。未向这些位置添加新句，未新建协议模块。实测按 World 选域和五协议最终请求核对。

从审计提交到基准，`prompts/`、`src/prompts/`、协议转换和命令目录本体无差异。#471 和 #474 加入原生和文学证据，#475 改动开局校验和错误反馈，变量文本目录中仅涉及 `aggregateDiagnostics.ts`、`diagnostics.ts`。#476 只调整历史联系人断言。#477 提供 L002 及同目录临时写入、摘要最后替换和空白来源保护。配置、诊断和反馈等主线改动随同基准保留。复核使用该提交的独立干净副本，在开发前完成资源清点、预算和完整请求采样，另从同一提交创建开发副本。两份检出都保留测试档案，仅省略 docs 下部分历史图片及压缩附件。

## 维护与独立回退

采用[方案甲](../phase1/09-architecture-proposal.md)。L001 从十三处手工修改收敛到[一行 UTF-8 原文](../../../scripts/prompt-fragments/offscene.md)，保留末尾 LF。十三份完整默认文件仍由原加载器读取。没有运行时展开、拼接、去重或新校验，出站重复次数照旧。

```bash
tool=scripts/sync-command-catalog-fragment.mjs
node "$tool" --offscene --list
# 仅在文案变更获批时编辑 scripts/prompt-fragments/offscene.md
node "$tool" --offscene --check  # 有待同步的修改时预期退出非零，核对路径后再执行下一行
node "$tool" --offscene --sync
node "$tool" --offscene --check
node "$tool" --check
git diff -- scripts/prompt-fragments/offscene.* prompts/variableGroups
npm test -- src/tests/{offscene,command-catalog}-fragment*.test.ts
```

- 加 `--offscene` 时只枚举下表九个域，四个组织域另含 `init_world.md`。原 L002 不带该参数，仍使用独立来源和摘要、原有后继命令位置、八个原文件及原有输出。没有改动势力规则同步器。
- 精确匹配唯一的上次摘要整行或当前源整行。L001 的前一非空行必须是模块中唯一以“适用指令：”开头的段落。行号仅供展示，独立段落内容、空行与行尾保留。缺失、重复、漂移或定位歧义在写入前报错。片段本身不应与定位标题冲突。只读检查在待同步时退出非零。
- 有意改变一字会产生十三处行差异，最后写入一个 `offscene.sha256`。摘要只能用于检测漂移。同步不刷新来源锁、清单或请求预期，后续授权改文仍需按 [DEVELOPMENT.md](../../../DEVELOPMENT.md) 独立审查。
- 每个变化文件和摘要均在同目录独占创建临时文件，完整写入、保留权限、刷盘关闭并回读核对后原子替换。单文件原子性不涵盖整批、并发编辑或机器掉电。进程被强杀可残留未采用的临时文件。先检查工作区，保持来源不变，重跑同步和检查即可继续。原先已经丢失的独立段落只能从 Git 或备份恢复。
- 可独立反向撤销本 PR，保留 #477。若之后获批改过默认文案，保留当时的完整成品再移除本组维护映射。无需迁移设置或存档。其他重复组只有在完整原文、位置和使用条件均可证明且能复跑原始请求时才适合类似做法。本轮未处理其他组或 PR 5/8。

## 成品与原始证据

路径均相对 `prompts/variableGroups/`。模块 ID 为 `variableGroups.<域>.offscreen` 或 `variableGroups.<域>.init.world`。清单 127 个模块。表中 13 项均为固定顺序的 `system`，按 `relevant-domain` 在 World 启用，五协议共用。每份只出现一次，原始第 6 行。偏移从零起算，UTF-8 无 BOM，换行均为 LF，末尾一个 LF。逐文件比较前后原始字节。每行最后一列同时给出两端相同的 SHA-256。

|模块文件|顺序|字节 / 码点|偏移|LF|前 = 后 SHA-256|
|---|---:|---:|---:|---:|---|
|`protagonist/offscreen.md`|502|890 / 316|548|6|`4f5414dfb5488a061ab8e56056421be1b482420d15429e42ccc23643e462cc88`|
|`npc_ordinary/offscreen.md`|512|1906 / 788|821|13|`e7fc7b1ed525e75ab59726eeff42509143c4fe471d203a3fc1dccd32fed31271`|
|`npc_special/offscreen.md`|522|2018 / 794|933|13|`20b3a540ca8638d6df98205f0507f1bbc9f010dcf83c42e083d17acb5ed291eb`|
|`items/offscreen.md`|532|922 / 326|580|6|`5d006e86c18f1725671d8475870b99cdaf98ddaedfbd0a2b0704ff99fd133a5a`|
|`economy/offscreen.md`|542|952 / 330|610|6|`3149cae2ea4cd2ba44e2441a337db3532baed3ae219952a2fbe15044fb283bf6`|
|`org_gang/init_world.md`|550|970 / 334|628|6|`2cea435019da283fd7338f56947f72aefd3a34da66bfe0cc5245f95f32c590ac`|
|`org_gang/offscreen.md`|552|1378 / 532|568|8|`3936afd7aa8943a291cca850dc692cd8684c90cf9da0cb9b4fb7971f53dc2395`|
|`org_government/init_world.md`|560|1090 / 380|748|6|`a3c1eb6133e18b193e7818de1e851d22eb0f9376e9e6c070936ce95a6bfae3f1`|
|`org_government/offscreen.md`|562|1830 / 752|694|10|`3b628375b2d2a0c7debaa35a8c52ad914af9410624c0d883791e689b5b22afb9`|
|`org_civil/init_world.md`|570|818 / 284|476|6|`f05622cd8905804ab74cb43f28c1f0616188db5dec7073c3c4bf9e8cee7b01fe`|
|`org_civil/offscreen.md`|572|1342 / 544|509|8|`d2ceeb27a96db6cfa2ae4b20fa5ff5e465a8665274dc6f2f53c2781d2cd0cdf6`|
|`org_business/init_world.md`|580|929 / 323|587|6|`2bedd9dcc03d9233b5109f845679b6a14f7acca6d4de0505a2a5ec3390f796cf`|
|`org_business/offscreen.md`|582|1770 / 712|647|10|`5ccef42e8a3d0b6a2b4b5ed7ad400f20e77b74fa79988d5305a9405bc741e902`|

以下成组摘要以 Git 路径顺序串联每个 `sha256sum` 的原始输出（含路径与换行）再取 SHA-256。单文件为原始 SHA-256。基准快照共 232 项，另用 `git diff` 核对修改范围。

|对象|前后摘要|
|---|---|
|清单 `prompts/manifest.json`|`dddfa9443762423253b090c1b30d7449c551a8cfbbec09f721bd56938144e94b`|
|来源锁 `prompts/sources.lock.json`|`e2646cfe2836d6708ffc61d05f694b90f5fb22a5818742b81d2f1ea93cedef19`|
|全部 129 份 prompts 资源|`e42a412eda665651a9592a537b94a95878bf31e4f2c7f167801480f856bc53d9`|
|命令目录、生成器和变量文本 17 文件，范围同 [3/8](03-command-catalog-fragment.md)|`9c53322b95b3eaf38ec5732516bb81504016f711df1f700709b99f4fe284b33c`|
|12 个 `*baseline.json*` 档案|`edb1821560abdde7f4d529149b93c22fbc78089d52865f1bec45020da69ebe3a`|
|38 个文学档案，含 UI|`9a393b297270c0b1275167ab3d501c607ab57deec62dddf1048eb1e3fc48f10e`|
|#476 的 `e2e/native-story-pacing.spec.ts`|`ace214435ca368cc31d4f8a45e9551f630fa41d0f66737ed80ad52bb9f94f4ef`|

## 离线复验

- 首次与连续三次同步均为零写入。官方原件与来源逐行相等。临时副本改首字“共”为“同”，每个目标只有一字不同，其余 116 份资源不动。还原后成品和摘要恢复。另测独立段落、移动行号、文件头 BOM、混合换行及无尾换行。
- 单独维护 L001、L002，再同时修改两个来源各一个字，分别先同步其中一个。已同步的一组只读检查成功，另一组仍提示待同步。两个顺序得到相同完整结果，反向恢复后也与原件一致。L002 的 `--list` 与基准逐字节相同。缺行、重复、新旧共存、意外改字、错位和重复定位段在写入前均被拒绝。空格、Tab、全角空格和混合空白均未写入任何成品或摘要。
- 真实 CLI 子进程逐个在 13 份提示词和摘要的半次写入后强制退出。另在 Linux 临时副本用 `SIGKILL` 重做 14/14 个中断点。正式文件均为完整旧版或新版，摘要仍可用，`--check` 报待同步，重跑后全部 129 份资源与预期一致，权限保留，再恢复来源可逐字节还原。

## World、协议和玩家覆盖

[选域](../../../src/prompts/worldDomains.ts) 使用上游候选投影，默认包含两类 NPC。探索按已有组织类型选取，冒险覆盖四类组织。开局为每个命中的组织同时取 `init.world` 与 `offscreen`，普通回合仅取 `offscreen`。主角、物品和经济在这条自动选择路径上不启用。只在独立测试中显式传入九域核对完整开局的 13 处。冒险替换、纯爱投影、开关、可用阶段、官方双版世界书和历史分支仍由原实现决定。

[原生样本](01-native-request-baseline.md) 中 Story 74、Entities 51、Variables 53 份均无 L001。World 的 51 份中 28 份各两处，混合组织一份五处，11 份各六处，11 份各十处，共 237 次。L002 仍在 Entities 与 Variables 各有两处，合计 208 次。按每份序列化 HTTP body 的整句重复数统计，未调整重复。结构路径只作定位，不替代原始字节比较。

|协议|总请求|含 L001 的 World 请求|L001 次数|实际路径|
|---|---:|---:|---:|---|
|OpenAI|69|13|62|`messages[*].content`|
|DeepSeek|41|10|44|`messages[*].content`|
|Anthropic|38|10|47|`system[1].text`|
|Gemini|40|9|42|`systemInstruction.parts[0].text`|
|Vertex|41|9|42|`systemInstruction.parts[0].text`|

- 13 模块 × 探索/冒险 × 9 种状态。原文、等值、改共享句、改独立段落、删除共享句、纯空白、恢复、旧版导入、排序各验证自然和显式选域。自然路径的 234 份 Mock 请求用 #471 开局 V2 OpenAI 整份原档作对照，仅在该模块命中且被覆盖时变更预期消息槽。显选另用 26 份完整对照和 234 份测试请求。两条路径分别比较预览、实际消息和完整主体。Mock 在捕获后返回 401，验证单次序列化，不计作游戏回合。
- 空白仍省略对应消息，等值覆盖仍保留玩家标志。十三项固定顺序，验证原有不可换位和可排序写作组调整后 World 不变。同时保存普通 NPC 初始化和场外两种独立覆盖，Entities 与 World 分别只变更一个对应消息。冒险模式 L002 等值覆盖的差异由原专项复查。
- 实际设置页面从模块库读取九份场外规则。四份组织开局规则通过高级页选择 World 和组织域，从开局与普通回合差异进入。分别核对原文、编辑、保存、重新打开、精确导出键与内容、恢复默认。

## 完整请求与回合

- [#471 复跑方式](01-native-request-baseline.md)。在两份副本各输出到独立候选目录。原四协议 24 条记录解压后为 31,897,265 字节，两份和正式档案完全相同。原生五协议 229 条、相邻 20 组缓存前缀的 CLI `diff` 与 #471 通过。基准与本次候选档也直接 `cmp`，SHA-256 同为 `775f3660d62e4b10c40e558cf4db7fd8ab258caab39006af03d0ecb001193988`。覆盖四阶段、探索/冒险、开局/普通、V2/V3、纯爱/后宫、组织组合、玩家覆盖、路由和消息顺序。另跑原生防截断。
- [#474 复跑方式](02-literary-request-baseline.md)。七套文学和两条原生对照，九个基础分片 360 个场景 360 次 POST，34,782,936 字节。七个扩展分片 64 个场景 81 次 POST，7,635,233 字节。包含改词与复位、自定义配置、冻结与历史、工具往返、流式、续写及重新生成。16 个分片两端直接比较一致。另与正式档案逐条对照完整 UTF-8 主体和调用记录，未移除动态字段或重写预期。城市规划交接的第 4 次请求是 World，保留 10 处 L001。按分片文件名排序，依样本和请求顺序串联原始 body，基准和开发两端的基础组 SHA-256 均为 `ca467caf25c433ed6bca28c0a36240c448f39bb6fa73910931c3fbc4e6943aa0`，扩展组均为 `bb99b5eb0f49daddd5bb408ecf17a8fd36dddc3f36f2896c97a7dbe60f238a7c`。
- 自然运行分别比对基准与开发、开发两次、#474 的自然双采。三组均有 320/360 对相同、40 对不同，全部位于 `peinture-1203`。原始字节发现差异后再定位 JSON 字段，按协议汇总的变化字段集合与原自然双采相同，包括随机注释、工具字段及采样参数。受控运行保持全部字节一致。
- 文学双端实际页面四场景各五轮。40 个 UI 结果包含 210 次 POST，四种场景各自十份完整请求与证据相同。共 40 次正式回合提交。下表 S、E、V、W 依次代表 Story、Entities、Variables、World。

|每次场景|实际调用顺序|正式提交|
|---|---|---:|
|文学流式后切换|S → E → V → W 两轮|2|
|断点续写|S → S → E → V → W|1|
|重新生成|S → S → E → V → W|1|
|呼噜自愈|首发 → 预设诊断 → 重发，止于开局候选|0|

每次正常回合保存四份完成候选，另有三个后续阶段计划写入，共七行草稿写入记录。正文中断未提交，完整回合只增一次 revision 和一份回执，刷新后存档、草稿与回执保持一致。实际请求和存储使用合成输入、Mock HTTP/SSE 和 IndexedDB，未调用玩家渠道或付费 API。

原生冒险等值覆盖和防截断连续五轮通过。10 次原生回合均为 S → E → V → W，四个请求依次为 99,950 / 122,950 / 122,973 / 144,555 字节。每次四阶段请求摘要、候选轨迹及刷新后的状态一致，状态摘要为 `ad6941ee79f8fdd648f7a3d57aeaf182e799cd84725ff01e3494ff5d5edaae71`，回执数 1。原生 UI 用例保存请求长度和完整主体哈希，另由 #471 夹具对原始 HTTP body 逐字节比较。

## 工程结果与首次失败

Node 24.19.0、npm 11.9.0，按原锁文件 `npm ci --offline`。本地 Chromium 154，桌面和 Pixel 7 模拟。全部浏览器用例零自动重试，测试组有交集，计数不相加。

|项目|本地结果|
|---|---|
|`npm run prompts:check`、`npm run catalog:check`|141/141，目录与 Schema 一致|
|`npm run prompts:budget`|标准输出与基准相同，原有 18 条超过 20% 的三段差异提醒相同|
|`npm run check`|445 文件 9,750/9,750，文件名、ESLint、类型、命令目录、生产构建通过。保留现有 Vite 提醒，构建产物未检出离线工具和来源路径|
|L001、L002 离线专项|44/44，其中新增 27 项|
|L001 玩家覆盖与请求|28/28，含同域跨阶段覆盖|
|原生、文学、L002 请求、组织、节奏与反馈七文件|361/361|
|原生回合与防截断五轮|20/20|
|文学现场、关键五轮、UI 四场景五轮|164/164、50/50、40/40|
|L001 编辑五轮、L002 编辑五轮|130/130（每端各 65）、40/40（每端各 20）|
|指令所列十文件筛选|实际匹配三文件 28/28，含 #476 历史哈希 24/24|
|#474 文档的另七个文件|首轮 95/96，失败项独立复核 1/1|
|按实际入口补测设置、选模、续写、重试、反馈|44/44|

指定命令中 `global-settings-persistence`、`model-config-flow`、`response-continuation-control`、`auto-retry-control`、`feedback-worker`、`story-pacing-controls`、`story-pacing-recovery` 在该提交没有同名 `e2e/*.spec.ts`。Playwright 只匹配了 `native-request-baseline`、`native-delivery-baseline` 和 `native-story-pacing`，不能声称十个指定文件全部存在。另按 #474 真实清单补齐七文件，按主题补跑现存五文件及 `story-pacing.test.ts`、`anonymous-feedback.test.ts`。这些是现有覆盖，不能证明不存在的用例。未改变测试定义或增加跳过。

**首次失败**发生在桌面 `story-continuation-transport.spec.ts:119` 的“网络异常后重新确认选择中转”。5 秒轮询最后读到回合 1、期望 2，trace 中中转响应 200，失败快照已显示第 2 回合及已结算。首次 trace SHA-256 为 `ad9636bbd96d268e9795f4263bb426a580aa50f553d5899b0e7e83f6679fa04c`。独立按原时限和断言复核 1/1，通过用时 10.3 秒。证据支持等待窗口内未观察到结算，无法确定更深原因或排除本机偶发超时。未更改中转或重试实现。

```bash
npm run test:e2e -- e2e/{global-worldbook-literary,literary-entries,story-literary-ownership,story-stream-recovery,deepseek-script-tools,registered-preset,story-continuation-transport}.spec.ts --retries=0 --forbid-only
npm run test:e2e -- e2e/story-continuation-transport.spec.ts --grep '网络异常后重新确认选择中转' --project=desktop --retries=0 --forbid-only
npm run test:e2e -- e2e/{settings-stage-sync,ai-model-selection,story-continuation,failure-auto-retry,anonymous-feedback}.spec.ts --retries=0 --forbid-only
npm run test:e2e -- e2e/offscene-fragment.spec.ts --repeat-each=5 --retries=0 --forbid-only
```

## 双端核心关卡与 CI

`npm run test:e2e:core` 首轮两 worker、零重试，227/238 通过。保留以下 11 个失败的 trace、失败上下文和日志。按原来的断言与时间限制复核，未修改浏览器配置。

|端|用例位置|首轮失败位置|
|---|---|---|
|桌面|action-send-shortcut:41、continuous-turns:322、326|刷新后等快捷键或游戏布局超过 5 秒|
|桌面|opening-time-diagnostics:222、274|旧金山白天反馈流程超过 30 秒，另一项刷新后等开局时间恢复提示超过 5 秒|
|桌面|phone-private-chat:735|小黑书手动刷新流程在读状态时达到 30 秒|
|桌面|prompt-inspector:695|等待首页超过 5 秒，尚未导入备份或预览|
|桌面|turn-undo:190|重发后 5 秒内未观察到回合从 2 到 3|
|手机|story-scroll-navigation:137|导航、刷新和切档流程达到 30 秒|
|手机|story-stream-reading:380 两个 network 场景|1118、1124 在初始化刷新时等待游戏布局超过 5 秒，未发起预期请求，收尾断言收到 0|

```bash
npm run test:e2e -- e2e/action-send-shortcut.spec.ts:41 e2e/continuous-turns.spec.ts:322 e2e/continuous-turns.spec.ts:326 e2e/opening-time-diagnostics.spec.ts:222 e2e/opening-time-diagnostics.spec.ts:274 e2e/phone-private-chat.spec.ts:735 e2e/prompt-inspector.spec.ts:695 e2e/turn-undo.spec.ts:190 --project=desktop --workers=1 --retries=0 --forbid-only
npm run test:e2e -- e2e/story-scroll-navigation.spec.ts:137 e2e/story-stream-reading.spec.ts:380 --grep '长篇和短篇|network' --project=mobile --workers=1 --retries=0 --forbid-only
```

串行复核桌面 10/10、手机 3/3。桌面两个参数化位置还选中另外两例，11 个首轮失败项均实际复核通过。未增加重试次数，首轮日志 SHA-256 为 `36c65a7ac32f2c6aba53c642ed8016a709ca5e4ce21820afc5cb68c36a59a97f`。结果与本机并行运行时的等待超时相符，不能据此断定所有慢路径的根因。首轮结果仍单列。

开发过程中 `main` 在本地核心关卡运行时又合入 #472（`85e29755301ef2315399fe979a790b82a12ac35c`）。涉及助手协议、反馈、`src/services/ai/client.ts` 里助手响应的思考区块分离及其测试，与本 PR 文件无交集。对照确认无提示词、目录、锁文件和正式请求档案差异。本地证据均以原开发基准为准，GitHub 按原 PR 工作流检验合并结果。

## 逐文件范围

|文件|用途|
|---|---|
|`scripts/prompt-fragments/offscene.md`|唯一维护原文|
|`scripts/prompt-fragments/offscene.sha256`|最后一次展开的整行摘要|
|`scripts/sync-command-catalog-fragment.mjs`|原入口增加可选 `--offscene`，复用预检、差异写入和原子替换|
|`src/tests/offscene-fragment.test.ts`|临时副本、顺序独立、漂移保护和中断恢复|
|`src/tests/offscene-fragment-wire.test.ts`|自然及显式选域、管理预览、玩家覆盖、真实序列化和单次发送|
|`e2e/offscene-fragment.spec.ts`|十三个模块的双端实际编辑、导出和恢复|
|`docs/refactor-round2/phase2/04-offscene-shared-fragment.md`|本报告|

仓库已有文件只改一份离线脚本。未修改默认资源、运行时、目录、编辑器、权限、协议、预算、存档、CI、锁文件或正式版本。未刷新正式预期和历史哈希。人工审查前按现行 PR 影响调度运行，未单独触发合并前的八分片全量。未验证真实供应商、真机或玩家任意配置的全排列。GitHub 最终作业与验证提交见本文开头关联的 PR，保持 Issue 开放、等待人工审查。
