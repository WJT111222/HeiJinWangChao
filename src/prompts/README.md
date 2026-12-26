# 提示词运行时

> **当前状态（2026-10-24）**：本页是 Prompt Composer/运行时技术说明，其中部分“M3 当前没有接通游戏按钮”等句子属于**当时开发阶段的历史限定**。M4-P5 已完成正式回合事务和连续回合，M5-P6 已添加开局 9 步/普通回合 15 步叙事规划与原生公开 Thinking 隔离。请对照 [当前架构](../../docs/CURRENT_ARCHITECTURE.md)、[PR #23](https://github.com/WJT111222/HeiJinWangChao/pull/23) 与最新源码；旧段落不能倒推当前未实现。以下保留技术线索供追溯。


根目录 `prompts/` 保存按模块 ID 注册的完整默认稿。`manifest.ts` 校验注册元数据，`loader.ts` 通过 Vite raw import 延迟读取 Markdown，核对 SHA-256 和 Unicode 码点数。

正文规划的四份完整稿均为离线生成物。请只编辑 [共同模板及模式参数](../../scripts/prompt-fragments/planning/)，开局用 `opening.md`、普通回合用 `regular.md`，模式差异集中在 `modes.json` 的 A01 和 A02。运行 `node scripts/sync-command-catalog-fragment.mjs --planning --sync` 生成，用 `--check` 替换最后的 `--sync` 可只读核对。

探索模式和编辑器默认原文仍读 [基础稿](../../prompts/planning/)。冒险模式未覆盖时按原 ID 选择 [冒险稿](adventurePlanning/)。玩家等值覆盖仍优先，恢复默认后重新按玩法选择。文学预设仍跳过两份规划。详见 [第二阶段 5/8](../../docs/refactor-round2/phase2/05-adventure-story-explicit.md)。

`composePrompt()` 读取调用者提供的正式状态快照、严格 V1 设置和相符的 M1 草稿，根据阶段、opening/regular、七项设置、相关变量域和单一记忆任务选择资源。固定身份/双世界书/输出/常驻模块不能排序，可移动模块只允许同组已有槽位置换。所有必需占位符替换后仍有 `{{...}}` 会阻止请求。

`context.ts` 按阶段选择正式基线或合法Variables投影，并调用 `sharedContext.ts` 以 user 数据容器提供完整世界背景。三阶段均可读全部NPC、私人原始/长期/总结记忆、分层记忆、事件和历史；作者可读不授予角色知识或命令权限。完整已提交Story只按当前immediateWindow提供，永久journal仍采用既有有限检索；幂等凭据不注入。字段对照、测试与体量见 [三阶段上下文V2报告](../../docs/THREE_STAGE_CONTEXT_V2.md)。`worldWeekday` 由同阶段 `worldClock` 的当地日期派生，旧无时区 Z 按原固定 +08:00 解释，不保存独立字段。候选投影只在脱离仓库的副本上运行。通用 Composer 的 memory 分支仍仅提供任务级组装基础，不可直接作为已授权的压缩输入。M5-P2 的 `workflows/memoryMaintenance.ts` 复用真实 Manifest selector/loader 和 contextMessage，但仅把经过来源/权限/预算验证的公开批次交给 AiClient，避免通用分支带入完整 memories/journal；实际请求检查从真实 payload 派生。公开历史检索与即时窗口见 `domain/memories/publicMemory.ts`，M5-P3 的NPC私人归纳也复用同一维护路径，但只发送指定人物的授权批次；来源按原始记忆ID追溯，不复用公开journal覆盖逻辑。三阶段内部人物认知仍按ownerNpcId分区，私人总结可供作者读取，但不会自动写入角色认知或永久journal检索资料。

`src/services/ai/runtime.ts` 提供独立三阶段请求入口，协议层负责 OpenAI-compatible / 原生 Gemini / 原生 Anthropic 的实际消息结构。返回值是内部候选，包含版本依据，`commitAllowed=false`，不调用 SaveRepository，不执行下游阶段、重试或正式提交。没有导入即请求，也没有把游戏发送按钮接成完整回合系统。

`npm run prompts:check` 覆盖原有静态检查和真实组装/候选测试；`npm run check` 覆盖全部测试与生产构建。显式修改允许修改的文本后，用 `npm run prompts:refresh` 刷新元数据，再运行检查；测试不会自动掩盖资源漂移。

用户 690d01d 的 NSFW 适配正文完整保留，NSFW 与独立亲密边界在正文请求各注入一次、无开关。旧版未经修改的全文逐字移植仍为 not-completed。未来 NPC 私密档案/名器录仅有原 manifest 设计入口，没有运行模块。

实际模块顺序、Mock 验收结果及 API 边界见根目录 `M3-P2-DEVELOPMENT.md`。M3-P3 管理界面见 `M3-P3-DEVELOPMENT.md`：共享 `selection.ts`，独立 `order.ts` 保存受限排序，`preview.ts` 只调用真实 Composer，不发送请求。浏览器独立阶段请求默认读取已保存的排序；显式 orderOverrides 继续遵守原 P2 校验，不能与 orderPreferences 混用。

`services/ai/inspection.ts` 在真实客户端发送边界捕获脱敏原生 payload，只在内存保留最近 12 条；查看器默认仅显示结构，完整内部内容须主动查看。`statistics.ts` 将 Unicode 启发式 Token 估算与供应商 usage 分开，不补算未提供的真实总量。没有改动正式存档或七项写作设置 Schema。

`budgetInspection.ts` 基于最终消息的原始 JSON 范围统计分类、UTF-8 字节与可验证重复，结构开销单列且对账；重复表示照实计量，不删数据。离线预览与实际捕获使用同一测量器，实际测量在脱敏前完成。现有路由未提供可靠上下文窗口，显示未知且不阻断；详见[上下文预算与检查器 V1](../../docs/CONTEXT_BUDGET_INSPECTOR_V1.md)。
