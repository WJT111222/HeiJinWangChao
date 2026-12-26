# 01 · 从资源到请求的完整清单

统计基于 [bf6616b4 的资源清单](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/prompts/manifest.json)。按模块 ID、清单外代码、预设词条三种对象分别盘点。一个模块可以被多个请求使用，也可能在出站前被投影、跳过或合并。三个数字不能相加当作请求条数。

## 逐项索引

- [清单模块全表](evidence/manifest.csv) 每行给出名称、ID、原文范围、注册行、职责、阶段、模式、条件、入口、角色、次序、编辑、文学分支、动态处理、命中、长度、测试入口和固定链接。相对路径 `groupChat.ts` 位于 `src/workflows`。测试列为直接含 ID 的定位线索，断言粒度详见 [08](08-test-coverage.md)。
- [清单外请求与代码](01b-code-inventory.md) 追到独立调用、工具说明、动态目录、协议补文和错误恢复。生成器的静态字面量长度不等于其运行结果。
- [七套文学资源、词条、脚本和传输](06-literary-compatibility.md) 独立于游戏模块库。另看 [正文模块实测](evidence/literary-game-modules.csv)、[模式开局及后续对照](04-mode-differences.md) 和 [逐条改写](05-adventure-replacements.md)。
- [准备材料](evidence/reading.csv) 列出文档和清单的读取范围、长度与摘要。历史文档用于定位背景，判定生效以本提交的读取点及传输证据为准。

**历史说明的适用范围。** [运行时说明](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/README.md#L3) 已注明早期阶段限定。[三阶段上下文报告](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/docs/THREE_STAGE_CONTEXT_V2.md#L5) 解释了共享投影的来历。旧三阶段、旧消息数量及“唯一来源”等描述无法概括当前四阶段、编辑覆盖、独立任务和脚本。清单注册范围与当前真实出站已分别列证。

## 当前规模与可达性

逐项将 `git ls-files prompts/` 与 JSON 的 path 做差集。127 个 ID 对应 127 个不同文件，123 份 Markdown、两个示例 JSON、两个 TXT。仅 `manifest.json` 和 `sources.lock.json` 在清单资源外，分别用于注册和来源追踪。原文按 UTF-8 解码后计 Unicode 码点，保留尾换行，合计 **172,459**，与清单逐项差异为零。[src/prompts/loader.ts:4](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/loader.ts#L4) 以 glob 延迟读取并核对内容 SHA-256 和长度。[src/prompts/manifest.ts:317](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/manifest.ts#L317) 可编辑条件为 prompt 且非 never，共 **118 项、139,252 码点**。这与设置开关、可重排能力是三个不同属性。清单自身的 version 为资源版本。

|状态|数目|证据与边界|
|---|---:|---|
|原生样本命中|82|[07](07-request-composition.md) 的 96 份和正式基线中 18 份 OpenAI，读取真实传输前 inspection.modules。有相同夹具，次数仅供定位，不是玩家频率。渲染后的变量、官方书和角色见请求分解|
|其他条件可达|31|设置、模板、专用动作、维护任务等。有独立入口或选择条件，在上列抽样以外。请勿把条件入口理解为已经运行验证所有组合|
|仅显选可达|3|`variableGroups.{protagonist,items,economy}.offscreen` 有 World 元数据，[src/prompts/worldDomains.ts:8](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/worldDomains.ts#L8) 的正式集合只覆盖 NPC 和组织。显式 domains 与自然调度分开|
|未找到正式调度|2|`memory.recall_select`、`memory.timeline_entry` 注册为 memory-task，选择器可以接收。[src/workflows/memoryMaintenance.ts:124](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/workflows/memoryMaintenance.ts#L124) 和 [src/domain/memories/compression.ts:28](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/domain/memories/compression.ts#L28) 只安排 NPC、短转中、中转长。回忆检索、历史记录另有路径，见 sharedContext.ts:62 及 selection.ts:56。保留兼容可达性，意图待确认|
|明确不注入|9|`shared.00_world`、4 份 docs、3 份 examples 和 `reference.cot_legacy`。[src/prompts/selection.ts:14](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/selection.ts#L14) 明确排除，不能据此删除历史或展示资料|

## 哪些条件实际改变请求

默认均可用于探索和冒险，表中开局、普通是回合维度。仅 adventure-mode 限冒险，另 20 个共用模块有冒险原文替换。pure-love-mode、system-* 和设置开关叠加在玩法之上。每一行的逻辑 Role 以消息字段为准，文本里的 Role 标签不会单独生成消息。

|族与触发条件|源码和观察|
|---|---|
|原生四阶段|[src/prompts/selection.ts:26](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/selection.ts#L26) 按阶段、回合、开关和状态选取。世界规则、玩家自主权、知识、时间、状态权属和数据容器在共享层。角色身份、阶段说明、规划、写作、各输出协议和最终格式提示共同生效。身份与最终确认不保证以同一种消息角色出现|
|实体、现场、场外|31 份 variable_group。[src/prompts/variableDomains.ts:7](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/variableDomains.ts#L7) 先列现场五域，参考存档和建档候选，冒险 Entities 加全组织。场外按投影集合。文本目录和 World 命令目录在 [src/prompts/context.ts:279](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/context.ts#L279) 与 410 动态生成。经济最小单位、收入、地点、旅行、组织等沿用相应域及共享输出协议。另有 [scripts/sync-faction-prompt.mjs:26](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/scripts/sync-faction-prompt.mjs#L26) 的势力规则片段，一源同步四份 update，运行只加载生成后的 Markdown|
|后宫、纯爱、妊娠、子女|后宫为默认分支，纯爱额外选 `pureLove.story/entities/world` 及调整普通 NPC 两段，见 [src/prompts/pureLoveText.ts:6](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/pureLoveText.ts#L6)。伴侣日记独立调用。妊娠和子女依附人物、关系模式和对应命令目录，不能单按文件名计独立提示词|
|系统与手机|[src/domain/systemFlow/templates.ts:14](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/domain/systemFlow/templates.ts#L14) 的 faction、checkin、clown、red、doll、custom 均有普通回合样本。共享绑定规则按阶段产生 `SYSTEM_FLOW`，专属模板资源为 clown、red 各一、doll 三份。商城另行调用。联系人见 `shared/entity_output.md:26` 与 `catalog.ts:205–206`。私聊和群聊还直接借用亲密边界、难度和灵偶规则。朋友圈按开关及待处理操作激活，历史视角另有抑制|
|地理、天赋和世界书|[src/domain/worldbook/mainWorldbook.ts:7](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/domain/worldbook/mainWorldbook.ts#L7) 两个持久槽键承载两版四资源。国际开局默认 V3，显式版本优先，官方覆盖与版本绑定见 [02](02-assembly-pipeline.md)。城市、时区、货币建议属于上下文。天赋既有稳定字段又有文学独立挂载路径。自定义内容长度依玩家数据，不能用官方源长度代替|
|NPC 休眠、事件与记忆|[src/prompts/sharedContext.ts:37](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/sharedContext.ts#L37) 拆除原始日志、休眠资料、手机等，组装人物投影、记忆与历史。World 按 NPC_LIFECYCLE、EVENT_STAGE_RESULTS、OFFSCREEN_STATE 等发送专用视图，见 context.ts:359–410。生效数据可能来自用户或存档，证据只保留合成统计|
|创角、日记、独立对话与助手|9 个创角动作走 [src/services/ai/creationCompletion.ts:92](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/services/ai/creationCompletion.ts#L92)，日记见 [src/prompts/diary.ts:6](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/diary.ts#L6)，小剧场有旧偏好兜底和预设分支。浮生、自定义助手、手机、生图等的清单外说明与传输边界详见 [01b](01b-code-inventory.md)|

**维护风险。** 运行时按 ID 读取玩家方案，管理中心也用 ID 定位编辑、导入与恢复，见 [src/ui/settings/PromptInspector.tsx:658](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/ui/settings/PromptInspector.tsx#L658)。改名会使旧键脱离当前资源。合并同文资源也不能把不同阶段、不同玩家覆盖或目标角色合为同一个键。
