# V1.5.0 历史全量回归专项

[PR #483](https://github.com/WJT111222/HeiJinWangChao/pull/483) 合入后的开发基准为 `397097b1316beceef7991e8b4f5a6d5214f2bdd5`，独立分支为 `fix/historical-full-regression`。本次只处理四条浏览器用例及两项超时。正式版本保持 V1.5.0。

[本分支 PR 的验收附表](https://github.com/WJT111222/HeiJinWangChao/pulls?q=is%3Apr+head%3Afix%2Fhistorical-full-regression) 按最终提交列出远端 base、head、文件数、增删行、#482 状态、必需检查、八组通过/跳过/失败数和耗时。附表随同一提交的检查结果更新，避免为了写入提交自身的 SHA 再改变被测版本。下面记录复现条件、判断依据和本地证据。

## 首次失败

[历史定时任务 52020361349](https://github.com/WJT111222/HeiJinWangChao/actions/runs/52020361349) 和 [第二阶段全量任务 52067990280](https://github.com/WJT111222/HeiJinWangChao/actions/runs/52067990280) 均有以下六个失败项。前者运行于 `fc822361`，早于 #481、#483。两个任务的八分片日志中 `mobile` 是 Pixel 7 配置的 Chromium，单列的 `mobile-webkit` 才是 iPhone 13 模拟项目。

在干净基准上使用 Node 24、锁文件及 Mock 响应，运行以下定位命令。20 项中 14 项通过、6 项失败。行号仅用于复查这个历史提交。

```sh
npm run test:e2e -- e2e/automatic-settlement.spec.ts:809 e2e/beta-neutral-copy.spec.ts:34 e2e/day-appearance.spec.ts:95 e2e/game-window.spec.ts:291 e2e/mobile-reading.spec.ts:471 --retries=0 --forbid-only --workers=2
```

|测试|原始结果|归因|
|---|---|---|
|后宫自动结算|桌面、手机各 1 项。期望家庭不变，实际成员 B 新增 70 → 100|A，#460 已允许并列|
|公告|桌面、手机各 1 项。预期尾句已被定稿替换|A，测试滞后|
|读档失败|桌面日间 1 项。最低比值 1，要求 ≥ 4.5|C，浮生卡片遮挡|
|工作流|手机 1 项。期望两个控件，实际三个|A，新增跳转入口|
|历史隔离|[全量工程检查](https://github.com/WJT111222/HeiJinWangChao/actions/runs/52067990280/job/160996335244) 用时 20,364 ms，限制 5,000 ms|D，冷取历史对象进入了用例计时|
|跨段相同台词|[iPhone 任务](https://github.com/WJT111222/HeiJinWangChao/actions/runs/52067990280/job/160996335322) 于 30 秒超时|D，操作稳定性检查时停滞。按 B 改进就绪条件，底层原因未能唯一确定|

## 1. 后宫正式回执

[PR #460](https://github.com/WJT111222/HeiJinWangChao/pull/460) 的 `4aacfa46` 取消唯一 100 分约束。[输出契约](../../../prompts/docs/OUTPUT_CONTRACT.md) 允许 0～100 分并列。`c8010226` 的旧用例把第二人达到 100 分视为非法。复查原始响应发现该变化来自夹具明确给出的 `score` 命令，程序没有根据好感度推算加分。

`stageFixtureReply` 把 `set harem.changes` 放入人物与实体回包。`src/domain/commands.ts` 分发 `ApplyHaremChanges`，`src/domain/harem/apply.ts` 核对当前地位与 `from` 后追加记录。新测试核对原始回包、回执指纹、档案及界面，并保留非法命令隔离场景。

- 开局两人分别为 100、70 分，好感度均为 20。第二回合 B 的 `from:70` 仅生成一条 `entity-v1:s1:c1` 回执，`expectedRevision` 为 1，实际修订号为 2。A 的记录、双方 NPC 完整数据和其他家庭字段逐项不变。双端均仅展示一次 70 → 100。
- 用 `from:69` 对照时，人物与实体接受 0 条，隔离第 0 条，家庭不变，没有该回合命令回执。两个场景均保留第二幕。每回合各发 Story、Entities、Variables、World 一次，刷新后正式存档和草稿深比较一致。
- [桌面档案](images/standing-desktop.png) · [手机档案](images/standing-mobile.png) · [桌面回执与正式记录](records/standing-desktop.json) · [手机回执与正式记录](records/standing-mobile.json)。仅保留合成家庭及相关回执。

## 2. 公告定稿

`4d072013` 留下的文末断言是「窗外，去往另一座城的车也快开了。」。`9aa9a3a3` 的[定稿](../../../announcements/current.json) 改为「沿着走过无数次的街道慢慢回家。」。保留两个换行和落款「王朝未央，来日方长。」。以模拟云端返回的完整公告逐字核对 DOM 原文，保留 V1.4.5 对照、清单条目、`pre-line`、手机滚动和尾段 100% 在视口内的要求，再关闭、从首页重新打开并核对全文。公告文件未修改。

[桌面结尾](images/announcement-desktop.png) · [手机结尾](images/announcement-mobile.png)

### 首轮 iPhone WebKit 复核

提交 `8b7aae35` 的 [PR 专项](https://github.com/WJT111222/HeiJinWangChao/actions/runs/52084958529/job/161050382880) 和 [全量中的界面专项](https://github.com/WJT111222/HeiJinWangChao/actions/runs/52084986775/job/161050673867) 均为 116 通过、1 失败。新增 iPhone 13 覆盖发现短视口的另一处采样问题。390 × 664 时滚至最底端印章，寄语顶端已经滚出，段落可见比例为 0.843675。两次原跨段锚点均已通过，用例体分别为 8,936 和 7,339 ms。

取证后仅调整测试滚动定位。手机先滚到底，断言印章完整可见，再居中寄语，保留整段可见比例 1、原始文案和双换行断言。两版公告常规双端 4/4，补测相同短视口 Chromium 2/2。后续同提交的 WebKit 结果见 PR 附表。

[首次 WebKit 末帧](images/announcement-webkit-first.jpeg) · [同尺寸 Chromium 复核](images/announcement-390x664.png)

## 3. 读档失败界面

桌面 1440 × 1000 时，纸面错误条位于 (400, 92)，宽 640，层级 40。浮生故障卡片从 (942, 84) 开始，层级 82。文字框内原最差采样点 (492, 8) 命中卡片，前后两次采样均为边框色 (164, 135, 82)，产生比值 1。文字和错误条不透明，未见遮罩，关闭按钮也被挡住。移动端顶层弹出提示反过来盖住浮生卡片。首次移开卡片后复查发现顶部提示仍遮住恢复说明，补留了恢复区域上边距。

唯一产品改动在 `src/ui/assistant/fault-notice.css`。仅当游戏外壳直接显示读档占位页 `main.page` 时，恢复操作保留独立滚动空间，提示卡片进入纵向布局并保留底部安全区。未改全局颜色、时机、错误处理或正常游戏页。

|主题|文字及 1px 边框 RGB|纸面 RGB|实测最低比值|桌面|手机|
|---|---|---|---:|---|---|
|日间|150,57,37|224,208,174|4.7453|[前](images/before-read-desktop-day.png) / [后](images/read-desktop-day.png)|[前](images/before-read-mobile-day.png) / [后](images/read-mobile-day.png)|
|夜间|163,65,46|228,220,202|4.5898|[前](images/before-read-desktop-night.png) / [后](images/read-desktop-night.png)|[前](images/before-read-mobile-night.png) / [后](images/read-mobile-night.png)|

图标前景 (251,248,241)，底色与错误文字色一致。除原有创角配额错误后跳到缺失存档的场景，还分别在两种主题下直接读档。等待入场动画结束后核对文本行两端的命中元素、三个区域的位置及真实关闭操作。保留原合成前景与实际背景的像素比较和 4.5 下限。未选取更有利的局部颜色。

## 4. 手机工作流

`5db46d47` 把跳转放入手机操作栏。收起时依次为「详情」（无障碍名「四阶段工作流详情」）、「跳转」、「长期指令」。分别打开四阶段与诊断、点回到底部并自动收起、打开长期指令文本框并关闭。桌面仍为六个按钮。核对触控框至少 44 × 44、顺序不交叠、完整可见、输入和发送位置、正文高度恢复及存档不变。测试截图保存在测试输出目录，保留历史截图。

[320 × 640](images/workflow-320.png) · [390 × 844](images/workflow-390.png) · [768 × 900](images/workflow-768.png)

## 5. 历史版本隔离

独立目标仓库深度为 1，缺少 #464 之前的固定提交 `2c5d6fc894e6f727d45aa242fb1cfe86ac6ded66`。旧测试在 5 秒内同步取 Git 对象再解包。将缺失时的单次预取移到两套工作流的隔离工程检查准备步骤。使用当前基础设施中的 `src/tests/fixtures/ciHistory.ts`，目标含对应测试时才准备。完整检出直接使用已有对象。独立浅库可先在仓库根目录运行 `node src/tests/fixtures/ciHistory.ts`，再运行 `npx vitest run src/tests/ci-architecture.test.ts`。未准备时明确失败。

|环境|原测试 ms|新准备 ms|新测试 ms|
|---|---:|---:|---:|
|完整检出|69|对象查询 2.086|53|
|浅库冷启动|6,318，超时|fetch 6,148.439|52|
|浅库已缓存|60|对象查询 1.005|51|

本地 `file://` 模拟传输固定加入 6 秒延迟，旧路径对象查询 0.781 ms，fetch 6,210.123 ms（含 index-pack 78.753 ms），归档 69.052 ms。缓存命中后无第二次 fetch，未见遗留锁，锁文件未改。原 CI 无 Git 分项跟踪，无法从本地分解推算当次网络或磁盘耗时。三次新测试均 22/22。旧版归档 SHA-256 均为 `3d5f463452af55a8c2c2701f10921837821360c1cc8fb1a0fe0b3c08d492b8a1`。保留真实历史项目、当前候选、配置矩阵和严格门禁断言。

## 6. iPhone WebKit 阅读锚点

核对[首次 trace](https://github.com/WJT111222/HeiJinWangChao/actions/runs/52067990280/artifacts/17958739701)。新上下文在 168 ms 就绪，995 ms 写好开局草稿，2,023 ms 出现 `#game/save-a` 的正文容器，2,179 ms 点开详情，2,218 ms 定位到可用的开局按钮，2,226 ms 开始等待点击稳定，2,286 ms 留下最后一帧。其后直到超时没有点击完成记录。共 1,254 个 GET、0 个 POST。未进入锚点测量。未见遮挡、跳错存档、上个用例遗留弹层或错误路由。同期有音频请求，现有证据不能确认与音频、浏览器或并发负载的因果关系。

按工作流对话框限定按钮，明确等待路由、抽屉定位后得到焦点、按钮完全进入视口且可用。触屏执行真实轻触，桌面点击，确认抽屉关闭。保留 30 秒时限、重复台词后一次出现、流式到草稿再到正式历史、沉浸切换、旋转、字号变化和小于 2px 的偏移断言。此夹具关闭人物与实体，仍按原设置只请求 Story、Variables、World。

[WebKit 原失败帧](images/anchor-timeout.jpeg) · [手机 Chromium 开局](images/anchor-opening.png) · [转入历史后](images/anchor-history.png)。截图分别注明引擎，不将 Chromium 复查计作 WebKit。

## 验收及边界


首次定向复查与恢复操作区留白复查均为 24/24。`npm run test:e2e:core` 在 `397097b1` 上串行跑四组（60、60、59、59），共 238/238，零重试。期间 [#482](https://github.com/WJT111222/HeiJinWangChao/pull/482) 由他人合入主线，本分支随后仅从 `origin/main` 快进到 `9d526945264d6cbb78d24d51db2b9e90c63b910d`。没有操作时区分支。该合并新增国际开局校时入口和测试，改动游戏入口、创角及存档仓库，和专项没有同文件冲突。三按钮断言仅针对此处的国内长正文夹具。

同步后实际复核如下。

|项目|结果|
|---|---|
|同步后受影响的核心文件|`npm run test:e2e:core -- e2e/international-journey.spec.ts` 20/20，含 #482 新增双端 12 项|
|四项原场景及关联专项|8 个文件 40/40，零重试。跨段锚点用例体桌面 8,497 ms、手机 8,945 ms。读档、后宫、工作流及锚点取证使用这一轮结果|
|`npm run check`|456 个文件 10,311/10,311。ESLint、提示词预算、命令目录、类型检查及 Vite 生产构建通过。预算仍有既有 18 条字数差异提示|
|`npm run prompts:check`|6 个文件 141/141|
|单独抽查|12 个文件 456/456，含 CI 隔离、后宫、正式请求、原生和文学基线、存档持久化、历史和备份升级，完整检出 P2 为 78 ms|

以上各组有交集，不能相加作为独立总数。本地 WebKit 下载收到 HTTP 403，iPhone 验收以 GitHub 日志为准。`playwright.interface.config.ts` 保留原配置，补入公告、读档和工作流的专项文件，按 `@ui-webkit` 执行。历史失败和修复后的桌面、手机图像保留原始浏览器输出，读档像素记录见 [records](records)。

`git diff` 对照同步基准，产品侧仅改读档失败页的两条 CSS 规则。其余为五份 Playwright 用例、WebKit 文件清单、历史版本测试与预取夹具、两份工作流的准备步骤及本报告证据。公告、游戏设计、结算、玩家配置、提示词、请求、世界书、存档结构、历史哈希、依赖及版本号均未改。未加重试或跳过条件。回退时整体撤销专项提交，包括预取与夹具的配套变化。未开启第三阶段。
