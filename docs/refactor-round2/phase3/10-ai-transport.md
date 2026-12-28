# 第三阶段第十步 · AI 请求传输、取消与超时

关联 [#371](https://github.com/WJT111222/HeiJinWangChao/issues/371)。基准 [6fb04296](https://github.com/WJT111222/HeiJinWangChao/commit/6fb04296fbd9d7dfcb19fc9c71bf1c6590e02d73)，分支 `refactor/phase3-10-ai-transport`，目标 `main`。版本 V1.5.0。

## 拆分前审计

结合 [#469 的故障协助](https://github.com/WJT111222/HeiJinWangChao/pull/469) 和 [#472 的工具协议](https://github.com/WJT111222/HeiJinWangChao/pull/472) 核对了两个入口。

- 游戏从 `TurnCoordinator` 进入各阶段的 `generate`。运行时 `runStageRequest` 按原配置准备快照、消息与可选的正文准备时钟，`executePrepared` 调用 `AiClient.generate`。读取完成后，原阶段解析、校验并写候选，协调器决定阶段接力、服务重试和正式提交。查询模型走 `AiClient.listModels`，同一次操作中的多页共享取消与总时限。
- 助手从 `runTask` 进入 `createAssistantModel`。原生工具在组装请求时准备声明，完整响应或增量帧交给 `capture`，成功后才交换参数与调用 ID。文本工具由任务层读取完整信封，沿用 DSML 的截断、纠正和异常分支。工具执行由任务层单独接收取消信号。已完成的操作保留原回执，传输层不派发工具。

| 基准位置 | 本次归属 | 边界 |
| --- | --- | --- |
| client.ts 的 operation | aiTransport.ts 的 runTransport | 一次操作的信号、探测与预算、异常优先级、最终清理 |
| client.ts 的私有 response、配额与 Retry-After | aiTransport.ts 的 sendRequest | 发送既有 URL、请求头与请求体，处理 HTTP 和中转错误，交还成功响应 |
| sse.ts 的读取器与解码器 | transportReader.ts 的 openTransportReader | 单次字节读取、截止计时、严格 UTF-8 解码、终止和释放 |
| sse.ts 的事件生成器 | 仍在 readSse | 逐行切分、注释、多行数据、尾帧、EOF 和事件交付 |

依赖方向为客户端调用传输函数，SSE 事件生成器调用独立的字节读取器。后者只引入错误类型与实现，不引入渠道、酒馆和记录服务。传输模块不回引客户端。公开入口、选项字段、回调和返回类型不变。

## 发送、计时与读取顺序

1. 客户端按原条件选择直连、中转或先探测。探测仍由 `generationRelayProbe` 管理，共用原有独立的 8 秒时限。外部已停止的操作先报取消。运行中外部取消会中止内部控制器，探测和正式操作均与中止信号竞争。
2. 探测完成并复核取消后开始总预算。流式总预算仍扣除已花费的准备时间，排除探测时间。先设置总时限，再按原时钟阶段更新空闲计时。首字节、进度和终止尾部沿用原来的标记与等待窗口。用户停止和内部到期同刻发生时，以先触发的中止为准。最终清除两个计时器、进度钩子和两侧中止监听。
3. `wireRequest`、酒馆脚本或文学会话仍各自组装请求。观察原始请求后，`sendRequest` 保留原有 fetch 策略，通过 `fetchWithRelay` 发出。续写确认门及酒馆的发送计数仍以实际派发为准。取消后才返回的响应会取消其响应体。正常响应仍先通知观察器，再标记响应头、检查中转标志和 HTTP 状态。
4. HTTP 错误保留渠道权限、模型不存在、参数不兼容、限流、配额和服务端失败的原分类及字段。无响应的普通错误归入网络类，已分类错误继续传递，控制器中止优先。原来的投递不明、酒馆上游错误优先级及仅手动重试标记仍由客户端和已有中转策略处理。读到 HTTP 200 后仍须通过原响应检查。
5. 非流式仍调用原 `readStoryJson`，其独立的取消监听、增量解码和释放逻辑没有重复实现。整包 JSON、流式请求得到整包 JSON、记忆意外收到 SSE 和创角读取失败仍按各自路径处理。流式读取直接返回原读取 Promise 或原截止竞速，保持每块一次等待。到期时不多读一块。字节回调先于解码，跨块字符由同一个解码器保留。原 250 ms 尾部窗口内的半个字符、未完事件或读取中断仍可导致失败。结束、抛错和消费者提前退出都在 finally 中移除监听、发起非阻塞取消并释放锁。

第十一步的帧语义、正文和工具增量合并以及第十二步的观察、诊断与运行调度均留在原处。本次没有改动供应商参数、认证、重试条件、模型请求数量、世界书、提示词、文学预设、页面、结算、存档或工作流。

## 如何复核

先在上述未改生产代码的工作树中放入本次新增的 `src/tests/ai-transport.test.ts`，再在拆分后执行同样的命令。Node 24.19.0，npm 11.9.0，使用锁文件。模型均为模拟响应，测试凭证仅在内存比对，未使用真实密钥。

```bash
npm ci
npm test -- src/tests/ai-transport.test.ts
npm test -- --maxWorkers=1 src/tests/{ai-client,ai-relay-compat,assistant-action-transport,assistant-protocol-matrix,assistant-protocol-safety,assistant-tool-envelope,assistant-transport,automatic-relay-preference,candidate-streaming,cors-relay,deepseek-native,deepseek-script-tools,literary-request-baseline,memory-sse-diagnostic-safety,native-request-baseline,prompt-request-baseline,story-diagnostics-runtime,story-diagnostics,story-stage,story-stream-reading,story-stream-toggle,streaming-reliability,turn-coordinator,vertex-ai,vertex-presets}.test.*
npm test -- --maxWorkers=1 src/tests/{model-list-compat,model-list-hardening,assistant-diagnostics,assistant-feedback,ai-relay-worker}.test.ts
npm run prompts:check
npm run check
npm run test:e2e:core
```

| 关注点 | 对照证据 |
| --- | --- |
| A–D，正常与中断读取 | 逐个字节传入 JSON 和 SSE，覆盖多字节汉字、表情、跨块 CRLF、EOF 前没有空行的终帧、结束标记后残缺的 UTF-8。流式依次收到两段，非流式无增量，最终正文一致。 |
| E–F，工具与文本 | 原生工具参数分帧，完成后得到一次调用，半途中止则不交付。原有助手协议矩阵、安全、信封及传输测试覆盖文本调用、DSML 截断和混文。 |
| G–J，停止和截止时间 | 使用可控时钟，分别先登记用户停止、先登记总时限，均在同一毫秒触发。前者取消，后者超时。另覆盖首帧之后外部中止、空闲超时、独立探测取消和迟到响应。 |
| K–N，错误与清理 | 区分无响应、401、200 上游错误、流读取中断。检查单次发送、读取锁、取消回调、监听数、进度回调和定时器。沿用正文、协调器及双端用例校验停止后不交付迟到结果、不再执行后续操作和不重复结算。 |
| O–P，传输契约 | 比较完整 JSON 字节、地址、请求方法、请求头集合与认证匹配结果，以及凭证不进入可序列化错误和诊断。原生 229 份请求及 20 对缓存前缀、文学档案、提示词请求沿用原基线。文学档案的本地核验与排队中的真实浏览器全矩阵分开统计。 |

浏览器复用 `ai-settings`、`assistant-actions`、`assistant-chat`、`automatic-settlement`、`story-stream-toggle`，从实际页面操作验证连接失败、增量阅读、停止及再发、超时、工具回传和跨标签竞争。每轮每端 11 项。使用 Chromium 桌面及 Pixel 7 模拟视口，模型由请求拦截和本机 HTTP 服务模拟。零重试，沿用原时限和断言。

## 本地记录与风险

- 基准和拆分后各通过上述三个互不重叠的专项组，分别为 13、1,369、169 项，共 31 文件 1,551 项。新增测试文件两次 SHA-256 均为 `3cb7c57685f3a544c8e74906b43f08d05965a35393d4827678a80e0ac13bffc1`。另跑 `npm run prompts:check`，6 文件 141 项通过，与前组有重叠。
- 对照基准源码，信号和计时函数体 77 行、配额与 Retry-After 21 行、SSE 行处理及 EOF 分支 32 行、从生成路径选择到清理 397 行一致。HTTP 主体 105 行去除一级缩进并将注入的 fetch 调用统一命名后相同，两处调用点均显式保留原接收者。
- 首次安装在默认缓存目录遇到 ENOENT，换临时缓存按原锁文件安装成功。新增测试试写时 8 项通过、2 项失败。原测试样例误以为对应地址使用 `max_tokens`。从主线核对原请求和 `usesCompletionTokens` 后，改为精确比对 `max_completion_tokens` 的完整请求体，并补测三类失败。没有修改请求代码或正式基线。
- 基准本地 Vite 开发服首轮 18 项通过、4 项失败。桌面流式、移动非流式的成功用例在等待正文阅读区时超时，两个 trace 分别有 1,235 和 1,234 个源码资源请求，均为零 POST。#193 的两端也在等待界面时超时，分别观察到 4 和 10 个 POST。这些失败均发生在拆分前。保留原始记录，不能仅凭请求数归因。
- 为隔离页面加载和模型传输，两版均另用各自的 Vite 生产构建执行原 Playwright 场景，测试动态导入的 TypeScript 夹具由本地 Vite 单独打包。首轮基准生产构建 20 项通过、2 项失败。辅助服务漏提供 `/prompts/manifest.json`，助手操作场景在准备数据时收到 404。补上原仓库文件后按原断言复核这两项，双端均通过。没有向仓库引入辅助服务器或修改 CI。截图为模拟数据，未发布含请求体或头部的原始 trace。

两版各用同一套助手模拟操作在桌面和移动端截取停止和再发状态，每端各有三次模拟调用，前两次包含工具查询和流式回答，第三次由玩家点击重新生成发起。查看拆分后的[桌面停止状态](10-ai-transport/desktop-assistant-stopped.png)和[移动端重新生成](10-ai-transport/mobile-assistant-regenerated.png)。

[本分支 PR 验收附表](https://github.com/WJT111222/HeiJinWangChao/pulls?q=is%3Apr+head%3Arefactor%2Fphase3-10-ai-transport) 记录最终提交、构建、全量单元集成、浏览器五轮和普通 CI 的实际结果，以及后续排队状态。严格全量属第一批第二顺位，须等第四步合入且协调方明确通知。常规 CI 不替代严格全量。

没有访问真实供应商、验证真实网络时延或使用实体手机。外部注入的 fetch 可能不响应取消，仍按原机制隔离迟到结果。若需回退，整体撤销本步提交，客户端与读取器同步还原，无需存档迁移或重新生成基线。
