# 黑金王朝匿名反馈

## 玩家入口

[智能助手故障协助](assistant-diagnostics.md)说明主动提醒、受托反馈、自动上报和 AI 深度故障分析。

- 错误日志顶部的「上报错误」发送当前页面仍保留的全部失败条目。面板显示上传数量，可加入补充说明。原有手动表单默认勾选模型原文，公开思考和错误片段需另选。从助手提醒进入的手动表单三项均默认关闭。预览显示即将提交的脱敏数据。附件以本份报告的 `errorRef` 关联失败条目，已清除、已淘汰、来源不明或识别为完整请求／存档的附件省略。提交后原有日志仍可查看。
- 「设置 → 反馈建议」接受功能建议、游戏问题、游玩体验、其他反馈。只发送分类、内容与基础运行信息。

打开上述手动面板、填写和预览时均为本地操作。提交失败时表单保留内容，可以手动重试。成功后显示反馈编号。

浮生与自定义助手都支持以下两种反馈方式。对应故障的脱敏模型原文可能包含剧情和角色信息。两种方式均不上传公开思考、额外错误片段或 AI 分析，不调用模型。

- **委托助手时**，默认附带可用原文。提醒可见后倒计时 15 秒，输入时暂停。可以点「不附带原文」只发诊断，也可以点「取消反馈」整次取消。两项操作都支持[自然语言指令](assistant-diagnostics.md#如何使用)，选择只对本次有效。
- **自动错误上报默认关闭**。在「智能助手 → API 设置 → 故障协助」主动开启后，新故障默认附带可用原文，无逐次倒计时。旧版已开启的玩家在确认新版范围前继续只发技术信息。关闭会清理待发报告和附件，已送达的反馈无法撤回。

## 请求、隐私与限制

同源 `POST /api/feedback`，JSON 外层为 `submissionId` 和 `feedback`。客户端使用省略凭证的 fetch，不传 Cookie 或供应商鉴权头。服务端严格校验字段和关联。

| 字段 | 含义 |
| --- | --- |
| `submissionId` | 一次提交使用的随机 UUID v4。重发同一份报告时复用该标识和原载荷。 |
| `feedback.kind` | `suggestion` 或 `error` |
| `feedback.source` | 错误报告的来源。`manual` 表示玩家手动提交，`assistant` 表示受托提交，`automatic` 表示系统自动上报。建议和缺省来源的历史记录均按手动提交处理。 |
| `version`, `browser`, `device` | 产品版本、粗粒度浏览器类别、桌面／手机／平板等分类 |
| `build` | 构建提交 SHA。反馈建议和错误上报均附带此字段。旧记录允许缺失。 |
| `category`, `text` | 建议入口填写分类和文本。手动错误报告可选填 `text`。 |
| `errors` | 错误报告的编号、时间、阶段和错误码。手动报告可带模型、协议、HTTP 状态、白名单路径、结构标签与长度等。受托和自动报告的字段见下节。 |
| `attachments` | 独立附件。每项以 `errorRef` 对应本报告的一条错误，截断时有 `truncated: true`。受托和自动报告只允许模型原文 `content`。手动报告可独立选择 `content` 和公开思考 `reasoning`，包括可识别的前置 `<think>`。 |

### 受托和自动报告的字段范围

客户端和 Worker 共用[反馈契约](../../src/services/feedback/contract.ts)。受托和自动报告只允许 `kind: "error"`、来源、产品版本、可选构建标识、粗粒度浏览器及设备类别、`errors` 和可选的 `attachments`。每条故障只接收下列字段。

- 必填 `ref`、`time`、`stage`、`code` 和 `classification`。编号从 1 连续排列。阶段包括原有游戏阶段、助手和存档读写。错误码来自固定表，未知码由客户端映射为 `unknown`。分类为游戏程序异常 `program`、模型输出异常 `model`、渠道异常 `channel` 或玩家配置问题 `configuration`。
- 可选协议 `protocol`、HTTP 状态 `httpStatus` 及程序已有枚举 `domainRule`、`storyRule`、`worldRule`、`variableStep`。手动报告仍沿用[记忆总结诊断](memory-summary-diagnostics.md)。
- 合并记录可带 `count`（1 至 100000）和 `firstAt`。时间为 UTC，`time` 是最近发生时间，`firstAt` 不得晚于它。未提供时按一次发生、首末时间相同处理。
- `attachmentStatus` 区分已附带原文 `attached`、已截断 `truncated`、不可用 `unavailable` 和玩家取消附带 `omitted`（仅受托）。有原文时必须提供对应故障的发生时间 `attachmentTime`，且落在该条记录的首末时间内。旧报告和旧版授权的自动报告可不带上述字段。

技术字段不接收自由文本、模型名、字段路径、日志片段、原始异常或诊断样本。独立附件仅接收 `errorRef`、`content` 和可选的截断标记。服务器核对编号、状态、时间和内容，拒绝重复或越界引用、状态不符，以及存储、工作流或结算阶段的原文附件。

生产包优先使用 Cloudflare Workers Builds 提供的 `WORKERS_CI_COMMIT_SHA`，其次读取构建工作区的 Git HEAD。无 Git 元数据的生产包标记为 `unavailable`，本地 Vite 开发服务器标记为 `development`。后台详情和「复制技术诊断」均提供此字段。旧记录在后台显示「未记录」。

D1 使用服务器接收时间并分配独立反馈编号。请求上限 512 KiB，反馈正文 4,000 字符，错误日志最多 50 条。手动报告最多 6 份附件，受托和自动报告每条错误最多 1 份，合计最多 50 份。单个内容字段最多 30,000 个 UTF-16 码元，所有附件合计最多 60,000 个。手动预览显示截断情况。受托报告优先容纳短原文，在剩余容量内分配长原文。超限时保留首尾和可定位的异常标签或命令附近文字，无法定位时保留中段，并标明截断。服务端每滚动一分钟最多接收 30 条新记录。相同提交 UUID 与载荷返回同一回执，重复使用 UUID 发送不同载荷会拒绝。

手动附件关联只使用页面内记录，上传时移除存档、回合、渠道和响应 ID。客户端复用凭证清理，过滤已知本地标识、已保留的完整提示词片段以及可识别的请求／存档结构。服务端拒绝已知敏感结构和常见明文凭证。自由文本仍可能包含提交者主动输入的个人信息，或无法从格式识别的隐私内容。手动上报可以在发送前核对预览。

受托和自动附件先关联报错请求的实际输出，再[剔除公开思考、凭证和敏感链接](../../src/services/feedback/outputSafety.ts)，检查请求、完整聊天、系统提示词、世界书、预设和存档等敏感结构。脱敏在截断、入队和发送前完成。无法可靠关联或未通过安全检查时只发诊断。自动队列读取和服务端收件时还会独立校验。需要逐项检查原文时，可取消委托并使用手动上报。

应用和 D1 不记录 IP、账号、设备 ID 或设备指纹。Cloudflare 网络接入仍会处理连接来源，匿名反馈指应用层的数据边界。Worker 关闭 Workers Logs 和 Logpush，且接口不打印报文、凭证、搜索内容或 IP。上线前核对 Dashboard 的 Workers Observability、Logpush、Tail Workers 和外部日志导出，避免平台侧留存不必要的数据。D1 删除影响当前记录，Cloudflare 的时间旅行及备份按其保留政策运行。 [Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/) · [Logpush](https://developers.cloudflare.com/workers/observability/logs/logpush/)

## 管理后台

访问同站 `/admin/feedback`。用户名为 `developer`，使用 Worker Secret `FEEDBACK_ADMIN_PASSWORD`。服务端在读取 D1 前对总览、列表、详情和写操作鉴权。更新和删除要求本站表单的 Origin，响应禁缓存；内容按纯文本显示。管理 URL 不会出现在玩家入口中。凭证应使用至少 32 字符的随机值，通过 HTTPS 使用和定期轮换。Cloudflare Access 可以作为额外一层，保护同域 `/admin/feedback` 及其子路径，Worker 的鉴权继续生效。 [Cloudflare Access 官方说明](https://developers.cloudflare.com/workers/configuration/cloudflare-access/)

总览包括总数、待处理、处理中、已处理和最近五条反馈。常见故障按版本、阶段、错误码、分类、协议、HTTP 状态、规则和变量步骤分组，跨来源汇总发生次数，列出前十项及首次、最近发生时间。设备时钟、故障分类和来源均由客户端提供。不同提交可能包含同一次故障，合计只表示报告中的次数。原有错误分布及邮件简报仍按日志条目统计。反馈接收时间由 D1 独立记录。

列表可按来源、产品版本（如 `V1.5.0`）、反馈类型、故障分类、模型、错误码、失败阶段和记忆任务筛选，支持建议和补充说明的文本搜索、时间顺序和翻页。日志条件必须在同一条日志上同时成立。旧日志缺少分类时显示未分类。状态及内部备注都只存在于后台。删除需要展开删除区并确认。

列表、统计和邮件简报不返回附件正文。详情按阶段、报告内编号和原文对应的时间展示附件状态，支持展开、折叠和单独复制长文本。附件按纯文本显示，HTML、脚本和工具指令不会执行。「复制技术诊断」不包含模型原文。附件不参与故障计数。D1 统计仍需解析报告 JSON，容量和查询开销的本地对照见[模型原文验收报告](model-output/README.md)。

### 数据兼容与回退

新增字段保存在现有 D1 的 `feedback.payload` JSON 中，无需新增表、迁移或回填。旧客户端仍可按原契约提交。发布时应先确保 Worker 能识别新契约。若需回退客户端，请保留支持新字段的 Worker 或至少保留兼容解析。旧 Worker 的严格契约会拒收新格式，也可能无法打开新报告的详情。无需删除新记录或回退数据库。

## Cloudflare 配置与上线

维护者可通过定时邮件收到反馈聚合统计。迁移、上线和本地模拟见[玩家反馈邮件简报](DIGEST.md)。

仓库中的 `wrangler.jsonc` 配置了 Worker 路由和日志设置。实际 D1 UUID 与管理密钥由维护者在批准上线后配置。缺少绑定时提交会明确失败，游戏、公告和模型中转仍可照常运行。

1. 在目标 Cloudflare 账户选择或创建独立 D1 数据库，例如 `npx wrangler d1 create heijin-feedback`。记录输出中的实际 UUID。测试和生产使用不同数据库，不把生产记录带入预览。
2. 在正式部署采用的 Wrangler 配置下添加 D1 绑定，使用真实 `database_id`。名称应与所选数据库一致。若通过 Dashboard 配置，把绑定一并纳入持续部署的实际配置，避免下一次 Wrangler 部署丢失设置。

   ```jsonc
   "d1_databases": [
     {
       "binding": "FEEDBACK",
       "database_name": "heijin-feedback",
       "database_id": "<实际 Cloudflare D1 UUID>",
       "migrations_dir": "migrations/feedback"
     }
   ]
   ```

3. 先在测试环境执行 `npx wrangler d1 migrations apply FEEDBACK --remote --config <测试配置>`。验收后，由有权限的维护者对正式部署配置运行同一命令，应用 [初始迁移](../../migrations/feedback/0001_feedback.sql) 到生产数据库。
4. 在 Cloudflare Dashboard 的 Worker 变量与机密中设置 `FEEDBACK_ADMIN_PASSWORD`，类型选 Secret。可在密码管理器生成随机值，也可在批准发布时执行 `npx wrangler secret put FEEDBACK_ADMIN_PASSWORD --config <正式配置>`，按提示输入并在密码管理器保存随机值。配置变更可能发布 Worker 版本，只在授权发布阶段执行。密钥不要写入代码、客户端环境变量、PR 或截图。
5. 走现有 Worker 发布流程。用合成建议检查 201 和编号、错误报告可选附件、未授权后台 401 和鉴权后查询。核对同一站点公告、静态资源和模型中转。需要临时停用提交时，在受控发布中移除 D1 绑定即可，已有数据留在 D1。

上述资源和初始迁移用于首次部署，已有反馈库接入模型原文无需迁移。生产变更须先获得批准。 [D1 迁移官方文档](https://developers.cloudflare.com/d1/reference/migrations/) · [Wrangler 配置](https://developers.cloudflare.com/workers/wrangler/configuration/)

### 本地复跑

使用 Node 24、锁文件依赖和 Chromium。先运行 `npm ci` 与 `npm run build`。复制一份 `wrangler.jsonc` 为 `wrangler.feedback.local.jsonc`，只给该文件添加测试 D1 绑定。数据库名可用 `feedback-local`，UUID 用本地新生成的随机值，避免复用正式 UUID。在未跟踪的 `.dev.vars` 设置合成管理密码，然后执行以下两个命令。

```bash
npx wrangler d1 migrations apply FEEDBACK --local --config wrangler.feedback.local.jsonc
npx wrangler dev --local --config wrangler.feedback.local.jsonc --ip 127.0.0.1
```

访问本地站点，在设置提交建议，再进入 `/admin/feedback` 登录并核对回执与详情。也可运行 `npx vitest run src/tests/anonymous-feedback.test.ts` 和 `npx playwright test e2e/feedback-attachments.spec.ts`。这些测试使用现有迁移 SQL 和内存 SQLite，浏览器通过本机 Worker 处理函数核对入库与后台显示，不向线上反馈接口发送测试数据。

### 历史截图与初版验证

以下截图来自初版 Chromium 合成数据测试，手机为 Pixel 7 模拟视口。后台使用本地 Wrangler 和 D1，已验证了登录、筛选、纯文本附件、诊断复制、状态、备注和删除。新版受托与自动上报界面见[模型原文验收报告](model-output/README.md)。

| 界面 | 桌面 | 手机模拟 |
| --- | --- | --- |
| 错误上报 | [截图](screenshots/error-desktop.png) | [截图](screenshots/error-mobile.png) |
| 反馈建议 | [截图](screenshots/suggestion-desktop.png) | [截图](screenshots/suggestion-mobile.png) |
| 管理后台 | [夜间总览](screenshots/admin-overview-desktop.png) · [详情](screenshots/admin-detail-desktop.png) | [日间总览](screenshots/admin-overview-mobile.png) · [详情](screenshots/admin-detail-mobile.png) |
