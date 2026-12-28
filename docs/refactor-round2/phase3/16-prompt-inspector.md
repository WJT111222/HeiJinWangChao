# 第三阶段第十六步 · PromptInspector 预览状态与导出

关联 [#371](https://github.com/WJT111222/HeiJinWangChao/issues/371)。开发基准为 [6fb04296](https://github.com/WJT111222/HeiJinWangChao/commit/6fb04296fbd9d7dfcb19fc9c71bf1c6590e02d73)，与并行批次的起点一致。目标分支 `main`，版本 V1.5.0。以[本分支 PR 正文](https://github.com/WJT111222/HeiJinWangChao/pulls?q=is%3Apr+head%3Arefactor%2Fphase3-16-prompt-inspector)记录最终提交、分组结果、首次失败和验收链接。

## 从设置入口到关闭

审计基准为 `src/ui/settings/PromptInspector.tsx` 原 1,178 行。原 166–438 行将页面状态、配置读取、书库通知、异步组装和最近请求选择放在组件中。原 439–475 行处理复制、编辑、恢复、导入、导出。原 1042–1173 行在高级页内直接绘制上下文与统计。

| 位置 | 拆分后的边界 |
| --- | --- |
| `src/app/App.tsx`、`src/ui/game/GameScreen.tsx`、`src/ui/settings/SettingsPanel.tsx` | 沿用原入口。App 传仓库、当前游戏档、活动档与修订依据。GameScreen 打开设置并提供游戏内宿主。SettingsPanel 懒加载管理页，分别传入编辑值与已保存值，接收偏好和排序脏状态。 |
| `ui/settings/PromptInspector.tsx` | 入口及参数原样保留，现为 751 行。渲染模块库、原文、完整组装和高级页控件，保留搜索、原文读取、编辑、恢复及方案导入。 |
| `ui/settings/usePromptInspector.ts` | 持有页面、选档、模式、阶段、变量域、排序、组装结果、忙碌状态和提示。管理书库、预设、覆盖及请求订阅，处理过期结果、请求选择和清理。 |
| `services/prompt/promptInspectorState.ts` | 准备当前档或手动预览数据，调用已有组装器，生成脱敏副本并筛选可展示的请求。商城沿用 `composeSystemShop`，原 `PromptAssembly` 仍导出 `shopPromptPreview`。 |
| `ui/settings/PromptRequestInspection.tsx` | 展示路由、上下文、模块顺序、统计、采样参数、快照和创角响应。沿用 `ContextInspection` 的主动揭示、按需分析和视图切换。 |
| `ui/settings/promptInspectorOutput.ts`、`ui/settings/PromptAssembly.tsx` | 前者统一格式化、剪贴板反馈和方案下载。后者负责分块或全文阅读、来源与编辑入口。 |

1. 有当前档时进入完整组装，否则进入模块库。高级页只列可读档，首选活动档。无档仍可读模块，预览按钮禁用。配置读取失败仍用默认配置，没有可用路由显示未知。
2. 完整组装捕获已保存设置，使用真实回合、已保存顺序及按需选域。保留伴侣资料、文学预设所需的近期行动及神谕笔记。高级页按手选档、模式、变量域、编辑中的设置和本地排序主动组装。
3. 经 `prompts/preview.ts` 的 `buildStagePreviews` 复用 `composePrompt`、预设、世界书注入与协议顺序。正文读取当前世界书，下游沿用草稿对应的来源。缺少已选正文、模式不符或阶段关闭时沿用原原因。商城仅为当前绑定档生成。预览本身不发模型请求。
4. 切换阶段复用同一批结果。切页、重组、排序、开关与书库变化沿用原失效条件。异步返回先核对代次，过期结果不写回，新任务的忙碌状态不由旧任务清除。首次展开后的高级页切走时隐藏。排序未保存时设置切页仍保留组件，卸载时取消订阅并使在途任务失效。

## 请求与隐私

预览由 `redactInspection` 和 `browserCredentials` 处理，比较消息内容设置脱敏标记。统计仍按原文计算。实际请求沿用 `services/ai/inspection.ts` 从发送边界产生的内存快照，最多 12 条。按阶段、商城、记忆、创角、连接测试分组，组内保留原顺序。优先显示显式选择，其次本阶段首条，再次创角首条。阶段与商城跟随页面选档，记忆跟随高级页选档。

- 仅主动查看后展示角色消息、游戏状态或已有的原生请求体副本。实际工具定义、调用和工具回复按现有结构展示。原文页的 JSON 与文本变量只切换模块资源。浮生助手两种工具协议及日记继续排除在检查器外。
- 渠道、模型、协议和实际快照中的预设采样参数按原样展示。凭证、鉴权头、私有连接配置不随设置导出。原生推理及 Vertex 思考签名继续由原快照逻辑剔除。NPC 私人维护只展示结构与用量。创角响应按响应 ID 关联，关闭记录时清创角请求和响应，清空请求时同步清创角响应。
- “复制全文”使用与完整视图一致的脱敏消息，按从 1 开始的序号和角色标记，每条间隔两个换行。“复制内容”沿用自定义值优先、无覆盖才读官方原文。剪贴板拒绝时仍提示可选中文本复制。
- 下载范围仅含提示词覆盖。点击时读当前覆盖，旧 `theater.novel` 作回退，空字符串、未知项、字段顺序均保留。`heijin-prompt-overrides.json` 仅含 `overrides`，两空格缩进、末尾一个 LF。使用 `application/json` Blob 和临时链接，点击后 1 秒释放 URL。下载点击同步抛错时，原页面没有专门的失败提示。未添加接管异常、上传或自动保存行为。
- 原文页显示会遮蔽已知凭证，但原文复制、编辑和方案导出保留玩家自行写入的原始内容。不要在自定义提示词里手填秘密。本步不改变该已有边界。

## 对照方法与证据

两个独立工作树用 Node 24.19.0、npm 11.9.0 和同一锁文件执行 `npm ci`。在原生产实现上放入相同的新增组件和浏览器测试，逐文件比对测试源码。使用合成存档、合成配置和 HTTP Mock，不读取玩家数据。各组有重叠，不累加。

| 测试 | 复核内容 |
| --- | --- |
| `src/tests/prompt-assembly.test.tsx` | 原实现及拆分后均通过 2 项。无绑定时的空结构、商城正式消息与统计、分块来源和遮蔽。 |
| `src/tests/prompt-inspector-state.test.ts` | 拆分后模块级 3 项。正式组装结果的副本与原量、空消息及精确换行、跨档筛选和回退次序。 |
| `e2e/prompt-inspector-output.spec.ts` | 原生与文学预设、世界书单次注入、无预览 POST、分块与全文及剪贴板逐字符比较、复制拒绝、导出文件名和完整字节、点击故障、空档与默认配置、关闭再开。 |
| `e2e/prompt-inspector-requests.spec.ts` | 通过游戏生成入口对比 Mock 收到的消息与原生请求体，检查工具关联、采样参数省略原因、助手双协议隔离、控制台及异常。只比较合成数据，敏感内容检查只报告布尔结果。 |

新增浏览器测试在基准双端共 8 项通过。对开发版本执行以下五轮，沿用零重试和原时限。原有检查器、助手、原生请求与文学请求基线及差异测试 5 文件在两侧各通过 341 项。拆分后 `npm run prompts:check` 通过 141 项。

```bash
npm test -- src/tests/{prompt-inspector,assistant-api,native-request-baseline,literary-request-baseline,literary-request-differences}.test.ts
npm test -- src/tests/prompt-assembly.test.tsx src/tests/prompt-inspector-state.test.ts
npm run test:e2e -- e2e/prompt-inspector-{output,requests}.spec.ts --workers=1 --repeat-each=5 --retries=0 --forbid-only
npm run test:e2e -- e2e/{prompt-inspector,prompt-manager-v2,deepseek-script-tools,assistant-tool-protocol}.spec.ts --workers=1 --retries=0 --forbid-only
npm run prompts:check
npm run check
npm run test:e2e:core
```

首次调试中，新增断言先后将 JSON 内换行当作实际换行、将“正文生成”写成“正文”，在对照树核对后改为精确匹配转义内容和原标签。基准既有六模式桌面用例在等游戏界面时达到 30 秒。首次提示词专项在全原文读取处达到 5 秒，降低并行负载后按原命令通过。首次临时端口配置的 TypeScript 文件放在 node_modules 下，Node 拒绝加载，换为等价的临时 MJS 配置。Playwright 下载站返回 403，本地使用系统 Chromium 154。故障注入中的合成下载异常为被验证的既有行为。详见 PR 记录及交付证据。

## 风险、回退与排队

浏览器为桌面及手机模拟视口，未覆盖物理设备或所有并发时序。保留正式请求资源、历史哈希、设置持久化、请求发送、工具执行、游戏流程、存档、备份、撤回和结算实现。未处理其他页面或其他并行步骤。回退可整体撤销本步提交，无数据迁移或基线刷新。

本步是第一批第四顺位。等待第四、第十和第十五步按序合并及协调方明确通知后，才同步主线并核对交集、复验和安排绑定最终 HEAD 的严格全量。普通 PR 验收与该队列分开记录。
