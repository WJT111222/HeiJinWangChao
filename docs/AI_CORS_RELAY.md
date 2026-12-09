# 网页版跨域中转

「设置 → 跨域与网络 → 允许本站跨域中转」默认开启，保存在当前浏览器。旧 `auto` 继续允许模型列表自动回退，旧 `off` 继续关闭本站中转。普通生成和测试回复默认直连。需要中转的玩家可在「渠道与密钥」勾选「通过本站中转发送生成请求」并保存。已有渠道无需迁移，服务器不会根据一次模型列表成功或直连失败猜测生成路线。已选中转而当前中转关闭或目标不合格时，要求检查设置，避免把一次中转授权改为直连。

智谱 GLM 可沿用 OpenAI 兼容配置和基础地址 `https://open.bigmodel.cn/api/paas/v4`。模型列表和聊天端点分别是该地址下的 `models` 和 `chat/completions`。

| 请求结果 | 行为 |
| --- | --- |
| 直连返回响应 | 交给现有 HTTP、JSON 或 SSE 处理流程。明确的 HTTP 错误保留原状态。 |
| 模型列表 GET 遇到符合条件的浏览器网络错误 | 沿用本站中转和每一页的分页回退。 |
| 生成 POST 未取得可读响应，包括请求发出后在响应头前达到时限 | 交付状态可能不确定。保留候选、草稿及失败阶段，提示核对用量，等待玩家手动重试。 |
| 用户取消、收到响应头后断流或校验失败 | 诊断、超时与原有工作流处理继续生效。 |
| 选用中转的生成 POST | 直接经 Worker 发送。失败后等待玩家操作。 |

**费用与隐私。** 供应商可能已经处理了一次未返回可读响应的请求。玩家核对用量后，可以重试原路线，或先为对应渠道选择本站中转，再点击继续失败阶段。Worker 在转发时处理凭证、请求及响应，保持原有无日志、缓存、KV 或数据库写入的设计。一次性断点续写仍使用本次确认的路线。小猫之神普通生成及已有单次直连的任务保留原路线。

## 移植对照

| 墨色江湖参考文件 | 王朝实现 |
| --- | --- |
| `services/ai/corsRelay.ts`、`services/ai/chatCompletionClient.ts` | `src/services/ai/corsRelay.ts` 在 `AiClient.response()` 内复用既有传输，包括注入的测试传输。模型列表、测试回复、Story、Variables、World、Memory 使用相同判断。 |
| `functions/api/ai-relay/[[path]].ts` | `src/worker.ts` 将精确路径 `/api/ai-relay` 交给 `src/aiRelay.ts`。原配置已经让 Worker 优先处理 `/api/*`，继续使用原来的公告 KV 和静态资源绑定。 |
| `components/features/Settings/ApiSettings.tsx` | `src/ui/settings/NetworkSettings.tsx` 的全局中转许可，以及 `AiConnections.tsx` 的 PC／手机共用渠道路线设置。路线随渠道保存，密钥独立保存。 |
| `__tests__/aiRelayCors.test.ts` | `src/tests/cors-relay.test.ts` 验证实际传输次数和错误策略；`src/tests/ai-relay-worker.test.ts` 验证 Worker 边界和流式传递。两组 Chromium 用例覆盖真实设置页及游戏请求。 |

Worker 接受同域浏览器的 GET、POST 和 OPTIONS。前后端共用目标检查，只中转公开 HTTPS 默认端口的 OpenAI 兼容模型列表和聊天端点。拒绝 URL 凭证、本站、受限主机及私有 IP 字面量；仅模型列表允许规定的分页参数。请求体上限为 2 MiB。只透传鉴权、内容类型及 Accept，拒绝上游重定向，过滤响应头，禁止缓存。原生 Gemini、Anthropic 和本机地址继续直连。

Worker 等到上游真实响应头再返回状态，直接传递响应流。上游首字节仍受浏览器和托管平台各自的等待时限约束。浏览器中止后无法保证供应商也停止处理。

Worker 给已取得的上游响应添加来源标记。静态托管站点或开发服务器缺少该路由时，首页 HTML、站点 404 等回复会显示为「本站中转接口不可用」。直连响应和模型列表下一页分别判断；标记仅用于区分响应来源。

服务端使用 Origin 和 Sec-Fetch-Site 检查浏览器来源。独立 HTTP 客户端可以省略或自行设置这些头，因此公开路由仍有被第三方调用、消耗 Worker 配额的风险。目标与端点限制、请求体上限和重定向拒绝仍须独立生效。

## 验证入口

- Node 24 下执行 `npm ci`、`npm run check`、`npm run prompts:check`。
- 协议与路由专项执行 `npx vitest run src/tests/cors-relay.test.ts src/tests/ai-relay-worker.test.ts`。
- 双端验收执行 `npx playwright test e2e/relay-duplicate-post.spec.ts e2e/ai-cors-relay.spec.ts e2e/story-stream-toggle.spec.ts`。真实 HTTPS Mock 记录 OPTIONS、供应商收到的 POST、Worker 转发次数及正式回执。设置和流式专项使用合成 GLM 请求核对列表回退、渠道选择、结算及失败后的正式存档。
- 本地 Worker 预览使用生产资产和 Wrangler dry-run 生成的 Worker，放在 workerd 中，通过 Mock 上游验证模型列表、SSE 聊天、私有目标拒绝、公告回退与静态路由。未使用玩家密钥或真实供应商生成。
