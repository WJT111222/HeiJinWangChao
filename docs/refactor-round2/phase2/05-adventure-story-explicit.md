# 第二阶段 5/8 · 冒险模式正文规划显式版本

目标 `main`，分支 `refactor/phase2-05-adventure-story-explicit`。[Issue #371](https://github.com/WJT111222/HeiJinWangChao/issues/371) 保持开放，V1.5.0。完整交付由本文和 [PR #479 验收附录](https://github.com/WJT111222/HeiJinWangChao/pull/479) 组成。附录记录推送后才能确定的最终 SHA、CI 和核心回归结果。本文随修正一并提交，在该分支上执行 `git log -1 --format=%H -- docs/refactor-round2/phase2/05-adventure-story-explicit.md` 可复核对应提交。

## 版本核对

- [主线基准 `03f351a807b599bd13923016d56027c8c9f90c78`](https://github.com/WJT111222/HeiJinWangChao/commit/03f351a807b599bd13923016d56027c8c9f90c78) 未变。修正前本地新检出、远端开发分支、`refs/pull/479/head` 和 GitHub PR 的 head 均为 [`ac8b575da9ae0afbc475a0a359a8785152f19744`](https://github.com/WJT111222/HeiJinWangChao/commit/ac8b575da9ae0afbc475a0a359a8785152f19744)。原 PR 共 1 次提交，14 文件，+567 / −35。`git diff --stat origin/main...HEAD`、PR 正文和 GitHub 的文件统计一致。[原 CI](https://github.com/WJT111222/HeiJinWangChao/actions/runs/52002919024) 有 10 个成功作业和 6 个按调度未触发的作业，另有 1 项外部 Workers 构建成功。
- 现有本地共享对象库及新检出均未解析到 `a1da8f36`，远端同名短 SHA 查询返回 HTTP 422、`No commit found`。上次环境断开，原临时目录已经不可用，不能断言从未有过该对象。原 PR 正文和仓库报告都没有这个编号。复审材料所列的两组 12 文件统计和 20 项检查无法从该 PR 重现，具体来源未能证实。没有可补推的该版本。修正直接追加到 `ac8b575d`，不改写历史。
- 修正后累计差异以同一个主线基准计算，为 19 个文件，+1,070 / −41。单看追加提交为 7 个文件，+523 / −26。本轮未改运行时代码、四份成品、协议、世界书、清单、来源锁、既有基线、依赖或版本。

## 结论与范围

按[审计](../phase1/05-adventure-replacements.md)、[逐条对照](../phase1/evidence/replacement-adventure.csv)与[第二阶段路线第 5 项](../phase1/10-implementation-roadmap.md)只处理 A01、A02。冒险模式官方规划现在按模块 ID 返回两份已展开的 Markdown。选择入口、原有加载及声明、候选、正式结算、界面、数据结构和其他 13 条冒险变换原样保留。对照以本次主线实发为准，包含 #472 已合入的助手协议与 #475 开局诊断。

|场景|原始默认稿|无覆盖的冒险稿|改前 = 改后 UTF-8 字节 / 码点|
|---|---|---|---|
|A01 开局|[planning.opening](../../../prompts/planning/opening.md) 第 106 行，Step 8 第 3 项|[opening.md](../../../src/prompts/adventurePlanning/opening.md)|探索 10,727 / 3,873，冒险 10,784 / 3,892|
|A02 普通|[planning.regular](../../../prompts/planning/regular.md) 第 120 行，Step 11 第 3 项|[regular.md](../../../src/prompts/adventurePlanning/regular.md)|探索 16,917 / 6,265，冒险 16,992 / 6,290|

|稿件|改前 = 改后成品 SHA-256|
|---|---|
|探索开局|`2822f1dce59ffe8e5ccb5502a0784b93d2faff005c5faee7fdd0300b0695c93e`|
|探索普通|`b8024fcab4496993d2dba61cb337c7b94023be5ebbc3fe7df66a1734b29b53dc`|
|冒险开局|`bd6d295feada7a6f30f65fd516b5637d596d2ac46a62db412bbaf4d9aa14af5f`|
|冒险普通|`f7d4a78d16c3fedd5fcf465743e046a6ed069059ed8899937ac2d56d1bfab911`|

### 单源维护与生成

仓库中没有复审材料所列的 `prompts/story/story_planning*.md`。开局与普通回合的规划步骤各自不同，每种回合内恰有一处玩法差异。选择方案 A，沿用 [PR 3/8](03-command-catalog-fragment.md) 和 [PR 4/8](04-offscene-shared-fragment.md) 的离线入口与原子写入，保留运行时的完整资源加载。无需给玩家覆盖、提示词加载器或模型请求增加模板处理。

|回合|唯一共同来源|[模式参数](../../../scripts/prompt-fragments/planning/modes.json)|生成物|
|---|---|---|---|
|开局|[opening.md](../../../scripts/prompt-fragments/planning/opening.md)|`A01.exploration` / `A01.adventure`|`prompts/planning/opening.md` 和 `src/prompts/adventurePlanning/opening.md`|
|普通|[regular.md](../../../scripts/prompt-fragments/planning/regular.md)|`A02.exploration` / `A02.adventure`|`prompts/planning/regular.md` 和 `src/prompts/adventurePlanning/regular.md`|

只修改上表来源或参数。开局模板的 `[[A01]]` 与普通模板的 `[[A02]]` 仅供离线展开。四份完整稿都由命令生成，请勿直接编辑。仓库根目录执行以下命令即可查看映射、同步、只读检查和复核。

```sh
node scripts/sync-command-catalog-fragment.mjs --planning --list
node scripts/sync-command-catalog-fragment.mjs --planning --sync
node scripts/sync-command-catalog-fragment.mjs --planning --check
npm test -- src/tests/story-planning-sync.test.ts src/tests/adventure-text.test.ts
```

[离线脚本](../../../scripts/sync-command-catalog-fragment.mjs) 先展开所有内容，逐份比较，写入前检查全部目的路径。只读检查遇到漂移或缺件会失败。同步可重建缺件，需保留输出目录。每份变更先在同目录写完整的临时文件，刷盘、读回比对再重命名。原子性限于单文件，中途退出后可能同时存在新旧成品，重新同步可由来源确定性恢复。工具不从任何成品反推模板。未来若获批改动正文，仍须按原有流程复核模块摘要、来源锁及请求差异。

[离线测试](../../../src/tests/story-planning-sync.test.ts) 在隔离副本移除四份成品后重建，核对原字节，再连续同步三次，均写入 0 个文件。模拟第二次写盘仅写 8 个字符，第二份仍为完整旧稿，检查报告未同步，重跑从来源恢复。缺槽、重复槽、错用槽和混合空白参数均在写入前失败。另做六次单字改动，每次比较四份完整内容，恢复来源后均回到上表原始摘要。

|临时改动|变更稿件|变更稿 SHA-256 前 12 位|
|---|---|---|
|共同标题末字“链”改“列”|开局探索与冒险|`fa9704e2e46a`、`88d389de782d`|
|同一修改仅用于普通模板|普通探索与冒险|`a12e586e6096`、`b9002e1406a4`|
|分别将 A01、A02 的冒险参数首字改“甲”|每次仅对应冒险稿|`a2a9fb7d514a`、`c1892cbb0821`|
|分别将 A01、A02 的探索参数首字改“甲”|每次仅对应探索稿|`4270c05a11c4`、`68f719d699d8`|

### 合成位置与失败路径

此前 [composer.ts](../../../src/prompts/composer.ts#L126-L151) 和[浮生当前模板](../../../src/assistant/settingsTools.ts#L338-L355) 在文学投影和纯爱处理后调用 [adventureText](../../../src/prompts/adventureText.ts)。A01 在开局规划加入城市格局与人物处境，A02 在普通规划区分视野外客观变化与后续独立发展。过去靠 `String.replace` 命中原句首处，标点漂移会静默漏换，重复引用会错换。现按两个原 ID 直接返回完整稿，先于 A03–A15 循环。无需运行时搜索、解析标记、动态拼接、额外校验或额外模型调用。

- 两份整稿首次按审计表和基准原文逐字导出，并对照改前 HTTP 记录的模板摘要。本轮将共同段落归入唯一模板，分别生成探索与冒险稿。没有新增提示词模块或注册表字段。根目录 `prompts/` 的 127 项仍与文件一一对应。探索原稿仍是编辑器和原加载器的默认资源。原有文件缺失或摘要不符时的 `resource`、内置占位失败、配置不适用、请求失败及旧断点恢复分支未改。冒险稿按 Vite `?raw` 静态导入，缺失会在构建时暴露。
- 两份冒险稿共 27,776 B 原文，随选择器所在分块载入，探索和文学未使用时也有客户端体积成本。受控模型请求增量为 0 B。离线模板和参数不加载到游戏中。
- [历史测试夹具](../../../src/tests/fixtures/adventureContracts.ts) 保留 A01/A02 的原 `from/to`，只用于测试。与生产仍在使用的 A03–A15 依原序组成 15 条、20 模块、25 绑定。#471 等值覆盖样本集和逐项 CSV 断言保持不变。新测试另将整稿与旧变换的 UTF-8 结果比较，故意移除或重复输入锚点，验证显式选择与输入句子无关。未修改任何正式基线或历史 SHA-256。

### 优先级和玩家数据

1. [原选择器](../../../src/prompts/selection.ts) 按 Story 和回合种类选取唯一规划模块，角色 `system`，顺序 350，版本 `0.5.6-story-tags`。两项均固定、无单独开关、不可换位。其他阶段不增加规划。空组织、已有组织及纯爱或后宫仍按原有各模块决定。
2. [写作设置](../../../src/presets/settings.ts#L57-L62) 中文学预设开启时取玩家选择，否则才判断原生防截断。普通原生和防截断破甲均保留规划。[文学过滤](../../../src/prompts/literaryStory.ts#L17-L28) 在读取覆盖后、应用冒险稿前跳过两份规划，玩家等值或改写也跳过。冒险文学仍保留专属 `adventure.story` 投影及预设自己的脚本、词条、工具和顺序。续写等场景中防截断是否可用，仍按原 [runtime](../../../src/services/ai/runtime.ts) 决定。
3. [覆盖](../../../src/prompts/overrides.ts) 存在即优先，等值保存仍按玩家原文，空串和纯空白仍省略消息。已知占位照旧展开，未知玩家占位保留。删除对应覆盖恢复按模式选稿。未迁移存档或偏好。实测旧配置含未知键，保存或导入后规划选择不写回数据。V2/V3 官方书、旧版归档、冻结续写、重生成继续依各自的原路径处理。
4. 纯爱普通 NPC 的专门处理不适用于两份规划。仅未覆盖且为冒险时才进入显式选择，之后才算模板摘要、展开占位和组装消息。浮生 `prompt_read` 分页读取 `default` 仍返回基础稿，冒险 `current` 复现正式组装，等值覆盖优先。测试检查工具读取无写入和网络请求。

## 独立基准与 HTTP 逐字节验收

以 `ac8b575d` 为本次修正前版本，保留独立干净副本。Node 24.19.0、npm 11.9.0，按同一锁文件分别安装。根工作区已满，在临时目录检出，稀疏检出只排除部分历史文档二进制资源。开工前采集原始请求、预算及 183 项摘要，复核根目录提示词、四份规划、清单、包和锁文件、请求档案等逐文件一致。

两边以相同的时间、UUID、输入、偏好和世界书运行仓库捕获工具，分别输出到仓库外的新文件。先比完整原始 HTTP body，再比消息、方法、路径、工具往返、模块元数据、缓存前缀和请求序列。没有裁剪、反序列化后重写正文或重录预期。本轮生成测试使用本地合成数据和模拟 HTTP/SSE，未调用付费模型。

|组别|受控实测|改前 = 改后 body 总字节|按顺序拼接 body 的 SHA-256|
|---|---|---:|---|
|[#471 原生](01-native-request-baseline.md)|229 份，20 对相邻前缀|27,157,738|`ad69648f5cc09d41697de9e8bf83671ac47be730e089938728e540c98fe760fb`|
|补充 Story 交叉试验|1,280 份|125,691,504|`6f6a13730b110dba9a88c54b659d4a5bb27abe7b767f40a6021b5f7bc4cfdb8f`|
|[#474 文学及原生对照](02-literary-request-baseline.md)|360 场，360 份|34,782,936|`ca467caf25c433ed6bca28c0a36240c448f39bb6fa73910931c3fbc4e6943aa0`|
|#474 扩展|64 场，81 份|7,635,233|`bb99b5eb0f49daddd5bb408ecf17a8fd36dddc3f36f2896c97a7dbe60f238a7c`|

上表只计算模型请求体，按分片文件名排序和各文件内的记录、调用顺序取字节。摘要便于复核，实际逐份比较。各组有重叠，原生和交叉试验在模拟发送端记录请求体并返回合成错误，成功提交另由 UI 测试验证。

- [原生捕获](../../../scripts/capture-native-request-baseline.mjs) 按原方案与正式档案复核。开局、普通回合、探索、冒险、OpenAI、DeepSeek、Anthropic、Gemini、Vertex、V2/V3、工具与防截断路径均保留。Story 74、Entities 51、Variables 53、World 51。两次本地采样时 HEAD 均为修正前的 `ac8b575d`，含元数据的整档解压为 58,465,985 B，记录与前缀也与正式档案一致。旧四协议另由 `prompts:check` 核对。
- 临时扩展采用同一 [captureNative](../../../src/tests/fixtures/nativeCapture.ts) 和 `core/{玩法}/{回合}/{版本}/story/{协议}`。将 5 协议 × 2 回合 × 2 玩法 × 2 世界书 × 2 情感模式 × 2 组织状态 × 8 配置交叉。使用 `organizationDomainFixture` 的 0 / 3 已完成回合与空 / 全组织，调用 `prepareStage`。配置依次为原稿、等值、改写（含已知和未知占位）、纯空白、恢复默认、旧配置导入、直接读取旧配置、交换允许排序的两个写作模块。每例一次 Story，空白时无规划，其余各一，恢复后与原稿完全相同。临时交叉样本未写入正式预期。
- 文学 9 个基础分片和 7 个扩展分片同条件重采。七套预设 280 场未含规划，其中 140 场冒险仍有 `adventure.story`。两条原生对照各 40 场各有一条规划。扩展包含玩家编辑、恢复、自定义、历史恢复、工具往返、流式、续写、重生成和城市规划交接。既有断言和历史哈希保持原样。
- 上一提交的自然随机记录单列，本轮以正式受控样本重采和现有自然差异测试复核。基准与开发、开发的两次独立采样、正式留档两次采样均为 320/360 相同，40/360 有差异，均落在 `peinture-1203`。逐协议核对发生变化的 JSON 路径，与原留档随机范围相同。自然差异保留，未用其替代受控比较。

### 工程复核

- `npm run prompts:check` 141/141，`npm run catalog:check` 通过。`npm run prompts:budget` 两次标准输出均为 26,821 B，SHA-256 为 `2a83372df151518f157f4aa08b931935856c85005901e8425a89ad526d27e21d`。两侧均有 18 条三段专属字数差异超过 20% 的既有提示。
- 新旧离线同步和冒险文本 4 文件 77/77。原生、文学、规划、提示词、组织、纯爱、浮生及 [L002](03-command-catalog-fragment.md)、[L001](04-offscene-shared-fragment.md) 合计 15 文件 513/513。专项与全量有交集。
- `npm run check` 通过，451 文件 10,155/10,155，含类型、Lint 和生产构建。Vite 仍提示未来原生配置加载兼容及较大分块。未修改构建选项、依赖、CI 或正式预期。

### 双端真实流程

本地 Chromium 154 桌面和 Pixel 7 模拟，所有命令零自动重试，未修改时限。改前在独立副本上以同一测试驱动采集默认及等值两条路径。本轮通过 Playwright 保存原始 `native-1.body` 到 `native-4.body`、`native-round.json` 和世界书两条请求，由外部脚本逐文件与改前比较。

|场景|Story / Entities / Variables / World 字节数|改前 = 改后 `native-round.json` SHA-256|
|---|---|---|
|冒险普通，默认|100,025 / 122,950 / 122,973 / 144,555|`fa95f4bb1ceda715656fcedf83ea77436fdb6a74890c85cd3036be653a500f01`|
|冒险普通，玩家等值覆盖|99,950 / 122,950 / 122,973 / 144,555|`cdf5eb1283e57d5c5bef2e08ba825b02a5bfe7584aa0eb33ec5b2219e87c9300`|

- 20 个 UI 回合，80 份请求共 9,809,310 B。每回合 4 个模型请求，顺序同表。观察 IndexedDB 事务完成事件，草稿写入 7 次，其中候选 4 次，后续三个阶段各有一次执行计划写入。各阶段最终候选修订为 1 / 1 / 2 / 3，一次提交、一个回执、revision 加一。刷新后状态、下一草稿和回执与刚提交时深相等。两种配置最终状态 SHA-256 均为 `ad6941ee79f8fdd648f7a3d57aeaf182e799cd84725ff01e3494ff5d5edaae71`。
- 同组 10 次世界书测试，V2 冒险开局和 V3 冒险普通共 20 份 Story 请求，合计 1,990,260 B，与改前及 #471 正式记录逐字节一致。每份另有一次原有 GET 模型探测，由测试客户端应答，生成 POST 只发一次。10 次原生防截断测试各核对两条正式工具请求，保留 `wave_context_reference` 及 `actual_content`。

- 文学 UI 40 例的 210 份请求共 23,210,120 B，逐份对比正式 UI 档案，连同候选、工具和回执证据均相同。每端五轮，每轮切换用例 8 个请求、两次提交，续写和重生成各 5 个请求、一次提交，合计 40 次正式结算。每个提交回合仍为 7 次完成的草稿写入、4 个候选、一个新回执，刷新后与提交时一致。呼噜自愈每次 3 个请求，验证同一生成、V2 冻结及恢复到正文就绪，未算作正式结算。

|Playwright 组别|结果|
|---|---|
|[实际开局](../../../e2e/automatic-settlement.spec.ts)、[普通回合](../../../e2e/native-request-baseline.spec.ts)、原生防截断、[世界书](../../../e2e/worldbook-story.spec.ts)，桌面和手机|修正前 10/10，修正后双端各连续五轮 50/50|
|提示词管理中心、覆盖持久化、导入导出及排序，桌面和手机|8/8|
|实际冒险开局|每次按界面按钮生成，四阶段各请求一次，城市设定交接、一次提交及刷新读档相同|
|`@literary-key` 双端连续五轮|50/50|
|`literary-turn-baseline` 和 `literary-hulu-baseline` 单工作进程，双端各五轮|40/40|

浏览器组有交集。管理中心用例验证通用编辑、排序和方案流转。两份规划的旧配置、等值和空白覆盖另由 `prompt-overrides.test.ts`、交叉采样及真实回合验证。本地 `npm run test:e2e:core -- --workers=1` 与 GitHub 原配置的双进程核心结果分别记录，和 iPhone WebKit、完整 GitHub CI 链接一并见 [PR #479](https://github.com/WJT111222/HeiJinWangChao/pull/479)。未调整断言、重试、测试时限或 CI 调度。

## 首次失败与复核

本次首次离线安装因缓存缺 `marked@18.4.4` 报 `ENOTCACHED`，随后用 `npm ci --prefer-offline --no-audit --no-fund` 按原锁文件补齐，独立副本可完全离线安装。本轮离线、工程和浏览器定向组均首轮通过。核心关卡及远端作业见 PR 附录，单独列出首次失败与复核。

### 修正前历史记录

以下保留 `ac8b575d` 原验收的首轮情况，不计入本轮通过数。上次核心本地桌面 5 项超时，手机组收尾时环境断开，没有完整本地结果。该提交的远端核心 238/238。

1. 改前用独立测试驱动接通世界书样本。首轮双端 V2 实发 96,199 B，#471 是 96,210 B，首差在第 96,186 字节附近，实发 SHA-256 为 `09d2b52ee7b0c16105f75741a7cb46fb81f93220f55e52da97b512a957433e85`。测试的本地 URL 选中了 `max_tokens`，正式样本按原生 URL 发送 `max_completion_tokens`。改用基准相同的地址参数和注入式模拟客户端后，捕获器又把无正文的 GET 探测也计为模型请求。明确断言 GET 和 POST 的路径与次序，保留探测，只对唯一的 POST 比较整份请求。双端 2/2，V2 正确摘要 `939e57e968133743ea17cb8edd7b4dc4c5dbb233b5e34547e0df14715fe113b0`。两次问题都发生在未修改的主线副本。未改产品端点、发送逻辑或基准。
2. 主线 UI 首轮 10/12。手机 `stream-switch` 和 `regenerate` 在并行负载下触发 30 秒用例时限。跟踪显示已进入最终刷新后读档及结果收尾，前者已经产出与桌面相同的完整证据。后者在 `saved` 的 `page.evaluate` 读档处到时。两份原始 trace SHA-256 依次为 `41312eadb1b16b921d3efc17d25d03b2d7f28ea616914833272d529dc4f86c6b` 和 `d0d11481c9962ddc07fb14c522dfe077825f5edd611b83e919b9b7fa0ac4d6a0`。原时限单进程复核 2/2，24.3 秒和 11.6 秒，两个完整结果文件分别与桌面一致。
3. 仓库外的 1,280 项交叉脚本首次跨两个依赖目录加载，`fake-indexeddb/auto` 与 Vite 各有自己的 `IDBKeyRange` 构造器。`instanceof` 跨实例失败，在准备样本时从 `FDBObjectStore.js:151` 到 `saveRepository.ts:248` 抛 `DataError`。每个副本改用自己的整个依赖目录，采样脚本两份 SHA-256 相同，全部样本精确匹配。未改存档逻辑。

## 修改文件、风险与回退

|文件|用途|
|---|---|
|`src/prompts/adventureText.ts`|选择两份冒险规划稿，保留其余 13 项运行时变换|
|`src/prompts/adventurePlanning/opening.md`、`src/prompts/adventurePlanning/regular.md`|生成的冒险开局和普通回合整稿，修正前后文件不变|
|`src/prompts/README.md`、`docs/refactor-round2/phase2/05-adventure-story-explicit.md`|版本来源、维护和验收记录|
|`src/tests/fixtures/adventureContracts.ts`|只在测试中还原 A01/A02 的历史契约和完整审计顺序|
|`src/tests/fixtures/nativeScenarios.ts`、`src/tests/adventure-mode.test.ts`、`src/tests/native-request-baseline.test.ts`|只调整旧契约导入，沿用 15 条规则的原有断言和等值覆盖场景|
|`src/tests/adventure-text.test.ts`|逐字节比较历史展开及删除、重复锚点的选择|
|`src/tests/prompt-overrides.test.ts`|覆盖、导入、空白、恢复、七套文学与防截断|
|`src/tests/assistant-settings-tools.test.ts`|复用分页读，核对浮生读到的当前稿和默认稿|
|`e2e/native-request-baseline.spec.ts`|保留等值覆盖，加入默认路径及四份原始请求输出|
|`e2e/worldbook-story.spec.ts`|浏览器比较 V2 开局及 V3 普通的完整请求，进入现有 WebKit 专项|
|`scripts/prompt-fragments/planning/opening.md`、`scripts/prompt-fragments/planning/regular.md`|两种回合各一份共同正文|
|`scripts/prompt-fragments/planning/modes.json`|A01、A02 的两种模式参数|
|`scripts/sync-command-catalog-fragment.mjs`|复用既有入口和原子替换，增加 `--planning`|
|`src/tests/story-planning-sync.test.ts`|重建、隔离、漂移、幂等和写入故障测试|

本轮使用模拟模型和设备，未验证真实供应商或真机表现。只回退本轮架构修正时，可单独撤销本次追加提交，回到 `ac8b575d` 的完整稿实现，四份成品与游戏行为不变。若需撤销整个试点，应在独立变更中按新到旧依次撤销两次提交，恢复原选择入口与两处字符串替换，再复核正式基线及双端回合。无需迁移存档、修改版本或重新生成历史预期。未启动后续重构。
