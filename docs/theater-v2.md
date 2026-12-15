# 王朝小剧场 V2 · 阅读与请求验收

## 阅读实拍

改动前取自 main `51bb8e746da37fb4acb64b451bfb8321ac85bd26`，改动后使用本分支的小剧场界面。截图来自本地 Playwright 与 Chromium 154.0.8037.57，作布局和性能观察。锁定 Chromium、iPhone WebKit 的自动化验收单独记录在 PR。这里没有使用真实玩家内容。

| 设备与主题 | 新建 | 打开作品 | 长文中段 | 本次续写要求 |
| --- | --- | --- | --- | --- |
| 电脑 · 日间 | [改前](../screenshots/theater-v2/before-desktop-day-new.jpg) / [改后](../screenshots/theater-v2/after-desktop-day-new.jpg) | [改前](../screenshots/theater-v2/before-desktop-day-read.jpg) / [改后](../screenshots/theater-v2/after-desktop-day-read.jpg) | [改前](../screenshots/theater-v2/before-desktop-day-body.jpg) / [改后](../screenshots/theater-v2/after-desktop-day-body.jpg) | [改后](../screenshots/theater-v2/after-desktop-day-continuation.jpg) |
| 电脑 · 夜间 | [改前](../screenshots/theater-v2/before-desktop-night-new.jpg) / [改后](../screenshots/theater-v2/after-desktop-night-new.jpg) | [改前](../screenshots/theater-v2/before-desktop-night-read.jpg) / [改后](../screenshots/theater-v2/after-desktop-night-read.jpg) | [改前](../screenshots/theater-v2/before-desktop-night-body.jpg) / [改后](../screenshots/theater-v2/after-desktop-night-body.jpg) | [改后](../screenshots/theater-v2/after-desktop-night-continuation.jpg) |
| 手机 · 日间 | [改前](../screenshots/theater-v2/before-mobile-day-new.jpg) / [改后](../screenshots/theater-v2/after-mobile-day-new.jpg) | [改前](../screenshots/theater-v2/before-mobile-day-read.jpg) / [改后](../screenshots/theater-v2/after-mobile-day-read.jpg) | [改前](../screenshots/theater-v2/before-mobile-day-body.jpg) / [改后](../screenshots/theater-v2/after-mobile-day-body.jpg) | [改后](../screenshots/theater-v2/after-mobile-day-continuation.jpg) |
| 手机 · 夜间 | [改前](../screenshots/theater-v2/before-mobile-night-new.jpg) / [改后](../screenshots/theater-v2/after-mobile-night-new.jpg) | [改前](../screenshots/theater-v2/before-mobile-night-read.jpg) / [改后](../screenshots/theater-v2/after-mobile-night-read.jpg) | [改前](../screenshots/theater-v2/before-mobile-night-body.jpg) / [改后](../screenshots/theater-v2/after-mobile-night-body.jpg) | [改后](../screenshots/theater-v2/after-mobile-night-continuation.jpg) |

### 同一篇小说的测量

每次用虚拟存档及本地 HTTP Mock 生成《渡口的旧船票》，全文 99,298 个 UTF-16 码元、2,400 段。八次采集各发一次 POST，核对备份内的原文与正式主线记录后，回戏单重新打开。计时从点击标题到正文出现并再过一帧。随后在当前显示段内按等距离滚动 60 帧，记录帧间隔。长文中段截图取滚动位置 1,420 CSS 像素。见[全部测量值](../screenshots/theater-v2/measurements.json)。

| 视口与主题 | 阅读高度 px | 操作栏高度 px | 打开 ms | 帧间隔 P50 ms | 帧间隔 P95 ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1440×1000 · 日间 | 720 → 720 | 66.75 → 66.75 | 122 → 210 | 16 → 16 | 21 → 24 |
| 1440×1000 · 夜间 | 722 → 722 | 66.75 → 66.75 | 94 → 212 | 16 → 16 | 19 → 21 |
| 412×839 · 日间 | 561 → 620 | 116.19 → 57.38 | 90 → 333 | 16 → 16 | 19 → 22 |
| 412×839 · 夜间 | 563 → 622 | 116.19 → 57.38 | 110 → 243 | 16 → 16 | 20 → 33 |

手机阅读区增加 59 CSS 像素，桌面高度保持，均无横向溢出。两版首段均呈现 580 个段落。旧版已分段，V2 保留分段显示，增加阅读位置、续写起点和流式增量渲染。首组采集期间本地负载不同，新版打开耗时在这组样本中更高。分页只影响显示，复制及续写仍使用完整原文。

为区分机器负载影响，在本地工程检查及其他浏览器任务结束后，用同一脚本、单个 worker 先后重测两版。以下是[第二组原始数据](../screenshots/theater-v2/serial-measurements.json)，各行仍是单次观察。两轮的帧间隔中位数均为 16 ms，打开耗时有波动，仅凭这两轮无法确定整体速度变化。

| 视口与主题 | 打开 ms | 帧间隔 P95 ms |
| --- | ---: | ---: |
| 1440×1000 · 日间 | 209 → 232 | 21 → 19 |
| 1440×1000 · 夜间 | 76 → 114 | 19 → 21 |
| 412×839 · 日间 | 102 → 93 | 21 → 20 |
| 412×839 · 夜间 | 83 → 101 | 20 → 20 |

## 请求与保存的边界

- `src/domain/theater/background.ts` 在建篇事务读取已结算状态时选取人物、关系、历史和场景。旧作继续使用原有背景。以此主题新建会重取当前资料。
- `src/services/worldbook/theater.ts` 保存主书常驻正文与关键词规则。按本次创作单、前文与背景扫描现有普通书，沿用世界书可选注入预算。没有主书快照的旧篇不补造旧版本。书库暂不可用时只用能取得的资料，已冻结的常驻内容仍可发送。
- `src/presets/theater.ts` 将跟随选择解析为当时的预设，保存 ID、版本与玩家覆盖，执行时仍需应用内置资源。工具交付沿用原有协议。独立脚本页面及其子帧使用临时存储，主页面管理凭据和唯一一次请求。隔离对象是已支持的内置脚本，未开放第三方脚本执行。
- `src/workflows/theater.ts` 仅向小剧场仓库保存文学正文。去掉原来的 8,000 Token 背景、36,000 字符背景、16,000 Token 输入、8,200 字符前文窗口和作品正文百万字符上限。主题输入与目标字数格式、渠道输出限制、世界书触发器自身的扫描资源预算、浏览器存储及通用备份文件容量规则沿用现状。可选扫描失败不截断正文或阻断模型请求。
- `src/tests/theater.test.ts` 用本地 HTTP 服务解码请求，逐字核对超过百万字符的前文，覆盖容量错误、保留原文及重写。配合 `theater-background-v2.test.ts` 和 `theater-worldbook-v2.test.ts` 检查 16 人、旧作、跨库导入、主书冻结与递归命中。
- `e2e/theater-literary.spec.ts` 每个 Chromium 端跑七套预设 × 四协议，每组各做一次独立 JSON、一次跟随 SSE，另跑一组四次生成的跨预设续写和重写。检查中间内容、世界书标记、实际工具、请求次数和主线隔离。仅验证协议与数据，未评估真实模型文学效果。
- `e2e/dynasty-theater.spec.ts` 和 `e2e/theater-host.spec.ts` 覆盖阅读、写作、取消、失败和宿主释放。Chromium 使用浏览器剪贴板，Playwright WebKit 没有对应授权接口，改为核对交给 `writeText` 的完整文本。
