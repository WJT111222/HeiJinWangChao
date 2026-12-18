# 《黑金王朝》内置 AI 助手专项设计报告

**负责人审阅稿 · 2026-12-17 · 仅调研与设计**

## 1. 结论与决策

建议在现有浏览器应用内增加独立的助手面板和任务调度器。**玩法解释查随版本生成的本地目录，剧情判断查当前存档和原文，操作交还游戏已有的写入接口。** 模型决定查什么、如何组合证据、需要执行什么操作。每次写入以业务接口的返回值为准，玩家可直接查看变更和依据。

首期沿用 React、TypeScript、Zod、IndexedDB 和现有渠道。官方知识先做精确定位与中文检索，长文检索按测试结果引入 MiniSearch。无需新增服务器、向量库或 Embedding 模型。游戏回合保持原有阶段与请求，助手不参与其成功判定。先交付可用的问答、剧情推演和诊断，再开放变量及设置操作，随后扩展原生工具与主动协助。

| 玩家任务 | 助手怎样完成 | 成功依据 |
| --- | --- | --- |
| “文风改了怎么没效果？” | 查当前预设、设置、模块激活条件和最近一次实际装配 | 区分已保存、运行中、上一次实际发送的值，给设置入口 |
| “把现金补 500 元，看看是否影响别的记录” | 查金额路径和单位，生成一次增量，沿玩家编辑路径预览、保存和复读 | 展示实际差额、联动项和草稿变化，重复响应不再次加钱 |
| “这回合人出现了，任务却没登记，帮我修好” | 关联失败请求、候选、正式未通过记录及当前任务，定位缺项 | 分清可继续的阶段与已结算的漏项，只修缺失部分 |
| “如果不赴约，这个势力会怎样？” | 读关系、任务、世界事件和有出处的对话，分支推演 | 列出已发生、人物认知与假设，正式存档和下一回合输入保持原样 |

**负责人需要评估的取舍**有三项。建议对明确委托的游戏内操作复用现有玩家权限，不逐条弹窗。主动协助默认先给本地线索，可选委托范围内的自动修复。会话默认按存档实例保存在本机，独立清除，首期不随游戏备份迁移。工程量预计为只读版 **12–18 人日**，包含变更与主动协助的完整方案 **36–54 人日**。估算前提与验收见第 10 节。上述均为设计建议，尚未获准实施。

### 审查边界

- 主要依据是 [官方 main 的固定提交 #422](https://github.com/WJT111222/HeiJinWangChao/tree/82d204d41a50e3498f8520d0bb44c2ffff68a56a)（`82d204d4`，[package.json](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/package.json#L1-L45) 1.4.2）。[AGENTS.md](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/AGENTS.md#L3-L28) 规定游戏性 > 流畅性 > 计费 > 校验。沿用已有业务规则，不扩展审批、剧情判断、自动纠错请求或结算门槛。文中预算是助手的调度目标，未实施任何新增限制。触及额外阻断或自动重试的设想需单独说明触发、影响、现状并由负责人决定。
- 工作区 [#182](https://github.com/WJT111222/HeiJinWangChao/tree/a043127934abbbb3d5888512b8c3fdddb5b5aa38)（`a0431279`）仍为 [Schema 10](https://github.com/WJT111222/HeiJinWangChao/blob/a043127934abbbb3d5888512b8c3fdddb5b5aa38/src/domain/state.ts#L24-L42)、[三阶段、四协议](https://github.com/WJT111222/HeiJinWangChao/blob/a043127934abbbb3d5888512b8c3fdddb5b5aa38/src/services/ai/configuration.ts#L5-L12)。可复用 [存档读取](https://github.com/WJT111222/HeiJinWangChao/blob/a043127934abbbb3d5888512b8c3fdddb5b5aa38/src/services/storage/saveRepository.ts#L368-L380)与[提交](https://github.com/WJT111222/HeiJinWangChao/blob/a043127934abbbb3d5888512b8c3fdddb5b5aa38/src/services/storage/saveRepository.ts#L559-L575)、[历史召回](https://github.com/WJT111222/HeiJinWangChao/blob/a043127934abbbb3d5888512b8c3fdddb5b5aa38/src/domain/memories/recall.ts#L20-L45)、[临时请求检查器](https://github.com/WJT111222/HeiJinWangChao/blob/a043127934abbbb3d5888512b8c3fdddb5b5aa38/src/services/ai/inspection.ts#L120-L144) 的思路。该版本没有下述完整玩家变量管理、预设宿主和玩家世界书库。本文所列开发成本以 #422 为准，在旧版单独实现会重复建设。工作区保留原提交，仅增加本报告。
- 主线与纯爱分支分别只读核查。以下“现有”均指 #422，分支差异见第 8 节。引用固定到源码版本，点击链接可查看文件及行号。审查覆盖真实实现、注册表、测试代码和许可文本，未运行第三方应用、付费模型、浏览器性能测试或业务回归。文中关于游戏规模的实测数据限静态文件统计，性能与质量目标均待验证。

## 2. 从现有能力接入

### 2.1 业务入口与边界

| 领域 | 可复用源码 | 接入方法与边界 |
| --- | --- | --- |
| 应用与面板 | [App.tsx](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/app/App.tsx#L565-L602)、[GameScreen.tsx](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/ui/game/GameScreen.tsx#L1389-L1422)、[小剧场存储](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/storage/theaters.ts#L8-L94) | 首页提供无存档帮助，局内沿用 Dialog、移动抽屉、返回焦点及存档归属。借鉴小剧场的独立记录，不复用它的正文输入、模型或写入表。 |
| 正式状态与草稿 | [SaveShape](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/domain/state.ts#L45-L96)、[TurnDraft](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/domain/drafts.ts#L47-L76)、[SaveRepository](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/storage/saveRepository.ts#L680-L752) | 存档 Schema 16。正式状态、未提交候选、临时显示分开取。IndexedDB 的 [数据库版本](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/storage/saveRepository.ts#L79) 也为 16，[模型视图版本](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/prompts/sharedContext.ts#L16-L18) 为 15，三者独立。 |
| 正常回合 | [turnCoordinator.ts](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/workflows/turnCoordinator.ts#L135-L195)、[commitTurn](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/storage/saveRepository.ts#L1009-L1136) | 正文 Story → 人物与实体 Entities → 主角与现场 Variables → 场外与网络 World → 正式结算。按开关和候选状态续跑。助手不加入阶段数组、预检、重试队列或回合锁的长任务。 |
| 玩家变量 | [VariableManager](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/ui/settings/VariableManager.tsx#L63-L107)、[分区与操作](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/ui/settings/variableSections.ts#L4-L141)、[玩家编辑规则](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/domain/playerVariables.ts#L72-L118)、[联动](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/domain/playerVariableEffects.ts#L99-L220) | 沿用路径、标签、单位、实际可编辑性和联动结果。高权限写入与阶段命令目录分开，新增对象或字段必须有当前玩家接口支持。 |
| 结算与诊断 | [结算结构](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/domain/updateSettlement.ts#L4-L51)、[详情拼合](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/domain/updateInspection.ts#L78-L125)、[界面判别](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/ui/game/WorkflowPanel.tsx#L285-L328)、[失败诊断](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/ai/failureDiagnostic.ts#L87-L177) | 先查存档的摘要，再补同一回合的可用详情和本页请求。保留未记录、已截断、局部成功等区别。 |
| 设置与模型 | [本地设置](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/ui/settings/model.ts#L33-L109)、[模型路由](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/ai/configuration.ts#L7-L24)、[快照](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/ai/snapshot.ts#L53-L99)、[AI 设置保存](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/ui/settings/AiConnections.tsx#L342-L393) | 普通偏好与 AI 配置走不同保存链。模型只看渠道代号、模型、能力及凭证是否可用，鉴权由发送端处理。 |
| 提示词、预设 | [manifest 校验](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/prompts/manifest.ts#L79-L102)、[选择](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/prompts/selection.ts#L13-L90)、[加载](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/prompts/loader.ts#L4-L30)、[预设注册](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/presets/registrations.ts#L16-L42) | 查内置版本、玩家覆盖和当前被采用的版本。区分主线与小剧场，说明接管范围。 |
| 长期剧情 | [历史搜索](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/domain/memories/history.ts#L17-L66)、[召回](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/domain/memories/recall.ts#L37-L78)、[只读视图](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/prompts/sharedContext.ts#L56-L109) | 同一来源回合只计一次。人物认知、摘要、世界档案、正文各保留来源和视角。 |
| 世界书 | [主槽位](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/domain/worldbook/mainWorldbook.ts#L4-L42)、[库与版本](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/storage/worldbookLibrary.ts#L583-L638)、[触发引擎](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/domain/worldbook/trigger.ts#L107-L185)、[实际插入](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/prompts/playerWorldbook.ts#L21-L72) | 区分内置、导入、启用、触发与最终发送。复用本地书库，不复制世界书数据库。 |

### 2.2 推荐结构

~~~text
首页帮助 / 局内管家 / 工作流诊断 / 设置与档案的“问助手”
                         ↓
            独立会话、来源卡、差异卡、任务回执
                         ↓
       助手调度器 ─── 路由快照 → 现有发送层 → 玩家选择的模型
           ↓                 ↑ 结构化动作或答复
    按当前任务提供工具描述，宿主绑定存档、线程和操作范围
        ├─ 官方目录 → 本地搜索 → 原始模块或字段说明
        ├─ 实时读取 → SaveRepository / 设置 / 世界书 / 诊断
        ├─ 剧情取证 → 分层记忆 → 事件、人物、journal 原文
        └─ 业务操作 → 玩家编辑 / 设置保存 / 已有工作流恢复
                         ↓
       本地完整结果 → 玩家界面     精简、脱敏结果 → 下一次推理
~~~

建议将调度与适配放在 `src/services/assistant/`，面板放在 `src/ui/assistant/`，构建提取放在 `scripts/`，领域规则仍归原模块。以上是拟议位置。只从现有 React 回调抽取可直接调用的动作，避免模拟点击、另写一套设置存储或让模型遍历 IndexedDB。一次助手任务从开始到结束只由一个调度器发起后续请求。

| 路线 | 适用性与代价 | 决策 |
| --- | --- | --- |
| 目录、精确匹配、按域扫描，加现有剧情召回 | 依赖增量最小，可解释路径和错误码，长问题同义词召回需评估 | 首期基线 |
| 按需加载 MiniSearch，保留精确匹配 | 中文分词、缓存和 Worker 有投入，多领域排序更完整 | 与基线同题对照，达到收益再启用 |
| 全部资料塞给长上下文模型 | 首次实现简单，每步重复付费，状态新旧和角色视角混杂 | 仅对玩家指定的单份长文提供展开 |
| CopilotKit 或 assistant-ui 全套接入 | 可得到成熟交互，仍要适配本地渠道、回合生命周期和存档，存在重复调度风险 | 借鉴局部机制 |
| 独立服务或向量召回 | 改善跨措辞匹配的潜力，增加下载、索引失效、隐私和维护成本 | 仅当同义改写类漏召回持续显著时另评估，保留本地路径 |

## 3. 官方知识如何随程序更新

### 3.1 先决定哪些资料值得发送

在 #422 逐项读取 `prompts/manifest.json` 指向的文件，以 Unicode 码点数和原始字节 SHA-256 复核，121 项全部匹配，共 159,284 字符、360,438 字节。剔除 9 项 `activation=never`，有 112 个可在各自条件下启用的 prompt，共 127,878 字符，包含 31 个变量组资源。它们跨任务、跨模式，不能当成单回合用量。另统计 `src/presets` 下全部 JSON 合计 5,706,462 字节，生成的命令目录 JSON 101,997 字节。均为源文件规模，不代表网络传输量或模型计费。

例如历史[架构说明](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/docs/CURRENT_ARCHITECTURE.md#L6-L25)仍提到 V5 和较少的路由，运行定义已经是 V16 和十项模型分配。旧文帮助追溯，面向玩家的当前规则应由运行定义、实际设置与当前请求证据共同解释。

### 3.2 构建提取清单

沿用[命令目录生成器](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/scripts/refresh-command-catalog.mjs#L7-L25)按需加载纯模块和[提示词元数据脚本](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/scripts/refresh-prompt-metadata.mjs#L6-L21)的哈希口径。拟新增只读知识生成步骤，放在 Vite 构建前或插件生成阶段，开发时监听对应文件。产物归构建目录，源码库保留提取逻辑与少量机器无法推导的帮助文本。避免导入挂载 UI、读取浏览器凭证或执行文学脚本的入口。

| 来源 | 自动得到的内容 | 需要人工补足或实时求值的部分 |
| --- | --- | --- |
| [设置页面注册](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/ui/settings/settingsPages.ts#L1-L42)、[SettingsSchema 及默认值](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/ui/settings/model.ts#L33-L137)、[路由标签](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/ui/settings/AiConnections.tsx#L33-L46) | 七组二十页的 ID、菜单、介绍，配置路径、类型、选项、初值，跟随目标和任务说明 | 页面与字段关联、适用平台、对其它任务的影响。将组件内已有常量提为可共用只读定义，无需维护第二份选项表。 |
| [SaveShape](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/domain/state.ts#L47-L95)、[分区标签](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/ui/settings/variableSections.ts#L4-L80)、[经济定义](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/domain/economy/schema.ts#L79-L87) | 递归字段路径模板、实体字典、数组元素、可空与可缺省、中文单位 | 用 Zod 公共结构、元数据及可表述部分的 JSON Schema。转换、联合分支与跨字段规则保留定义引用。金额单位等从已有展示提取，不能从 number 猜。 |
| [阶段权限](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/domain/stageCommands.ts#L8-L46)、[文本目录](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/executors/variableText/catalog.ts#L134)、[命令目录](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/validation/commandCatalog.ts#L35-L68) | 人物、现场、场外各自协议与命令，开局、普通、历史及绑定系统的条件 | 分别调用实际目录函数。旧 JSON 变量目录不能代表全部文本操作。分别判断阶段可生成、玩家可编辑与当前是否存在。 |
| [提示词清单](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/prompts/manifest.json)、[激活条件](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/prompts/selection.ts#L13-L76)、[覆盖及组装](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/prompts/composer.ts#L118-L164) | 模块 ID、用途、阶段、域、模式、开关、排序组、占位符、哈希、按标题切片的正文位置 | 实时调用 `moduleActivation` 并读取覆盖。空串也是有效覆盖。条件不足时显示“需要回合上下文”。实际发送再查对应请求。 |
| [预设注册](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/presets/registrations.ts#L16-L42)、[设置](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/presets/settings.ts#L18-L62) | 七个注册版本、作者、控制台、编辑能力和资源引用 | 按 ID 懒读定义、词条及覆盖。第三方脚本与整包不进公共索引。 |
| [错误字典](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/ai/errors.ts#L53-L146)、[未通过原因](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/ui/game/RejectedUpdates.tsx#L84-L114)、[工作流状态](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/ui/game/GameScreen.tsx#L632-L715) | 错误码、失败阶段、可见说明、原因与现有恢复动作 | 由现场证据判断哪个分支适用，错误码相同不等于根因相同。 |
| [玩法说明](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/README.md)、[创角步骤](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/ui/creation/model.ts#L25-L64)、[天赋表](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/domain/protagonist/talents.ts#L88-L95)、[系统模板](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/domain/systemFlow/templates.ts#L58-L64)、[档案面板](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/ui/panels/Panels.tsx#L15-L35)、[备份](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/storage/backup.ts)及定向测试 | 标题、当前可见入口、场景说明、来源锚点 | 只选当前说明段落。操作顺序、跨模块因果无法从类型还原时，由业务模块就地提供短说明和相关 ID。历史 PR、测试假值和原始日志不作默认事实。 |

建议把信息分成三层。**目录**只放稳定 ID、标题、别名、域、摘要、来源、适用条件和正文指针。**分片**按主题与段落存局部正文或现有资源定位符。**实时结果**携带读取范围、时间、版本和出处，随任务生成，不混入官方索引。章节先按结构切，再以约 300–600 个汉字为初值，保持列表、字段定义和例子完整，可按相邻片段继续读。

示例条目与查询结果如下，数值为演示。

~~~json
{
  "id": "variable:/economy/cash",
  "title": "现金（分）",
  "aliases": ["现金", "现金余额"],
  "source": ["src/domain/economy/schema.ts#EconomySchema", "src/ui/settings/variableSections.ts#labels"],
  "nullable": true,
  "related": ["settings:variables", "variable:/economy/onlineBalance"]
}
~~~

模型查目录先知道“分、可空、所属界面”。只有查询当前存档时，才会得到“`/economy/cash` = 120000，当前可编辑，对应 1,200 元，来源 S1”。页面可以显示完整数值与入口，模型按本次问题得到必要片段。

### 3.3 检索与失效

1. 按界面入口、当前问题、可用模块，选择候选域。原始 ID、JSON Pointer、错误码、带点设置键保留原样走字典。标准化只产生辅助搜索键，绝不拿标准化后的值写档。
2. 对中文使用 NFKC、英文小写、现有 `Intl.Segmenter('zh-CN')` 习惯和界面别名。短词、人名、精确短语另做子串匹配。浏览器缺少分词支持或漏词时用域内二元片段。先比标题、标签和完整短语，再比摘要、正文。去重后优先返回前 5 个标题、命中原因和摘录，按需打开 1–3 个原文片段。多义词“模型”“记忆”可同时返回设置入口和玩法定义。
3. 第一版先对小目录直接检索。需要长文排序时在模块 Worker 懒建 MiniSearch 索引，参考[预算分析 Worker](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/prompts/budgetAnalysis.ts#L35-L54)。用同一浏览器配置建立和查询索引，避免 Node 与浏览器 ICU 分词漂移。按域加载，前缀仅对合适的拉丁词启用，模糊匹配不处理 ID。命中后从原文重新定位，避免把规范化字符串的位置当原文偏移。
4. 构建生成 `buildId + catalogFormat + 提取器版本 + 每片内容哈希`。变更源包括共享分组、Schema 依赖、别名与说明。浏览器额外按库版本、字段配置、分词策略标识缓存。按哈希定位同一构建的分片，完成后再换指针。目录版本不合、缓存满或 Worker 失败时直查当前模块或内存目录，显示缺失范围，游戏继续。缓存可删可重建，只有公开资料进入持久索引。
5. 将目录覆盖率和差异列入构建报告，统计未收录注册项、失效引用、同名条目、无帮助的入口及不可表达的规则。新增注册项直接获得最小可读条目。新领域提供选配的 `describe / read / actions` 适配器，同一份定义供目录、设置和工具使用。没有写接口时只说明已有能力。该报告不影响玩家生成与结算。

## 4. 实时存档、世界书与剧情证据

### 4.1 每次提问只读必要数据

面板打开时只带当前页面、存档实例标识、回合号、流程状态、选中对象引用与可用工具概览。若从失败卡片进入，再附相应失败摘要。初始界面已有的只读状态足够做轻量导航。要回答最新数值、做操作或核对分歧时，按需调用 [loadGame / loadMemoryStatus](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/storage/saveRepository.ts#L694-L750) 或 [loadVariableSnapshot](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/storage/saveRepository.ts#L403-L420)。纯讨论不要调用用于准备总结任务的 `loadMemoryContext`，它通过读写事务在缺失时创建存档控制记录。现有读取会解码状态对象，按字段返回只减少送模量，不能假设 IndexedDB 已能按路径局部读一个大对象。同一批查询共用一次快照，避免每个路径都解码整档。

会话归属采用 `saveId + createdAt + instance`，无实例的旧档按现有空值处理。每次任务另外持有本地 `runId` 和读取依据。跨回合、切档、[覆盖导入](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/storage/saveRepository.ts#L908-L947)、[历史恢复](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/storage/history/repository.ts#L209-L245)、撤回、变量保存后刷新相关证据。摘要维护在[正式 revision 不变时也能写入](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/storage/saveRepository.ts#L752-L774)。因此不以 `saveId + revision` 长期复用整档缓存。快照留在宿主，给模型短引用。现有 [fingerprint](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/domain/commands.ts#L86-L93) 是可还原内容的确定性字符串，不能当成短哈希写进工具结果。

### 4.2 剧情检索顺序

1. **先定位对象和视角。** 用姓名、别名、稳定 ID、身份关系及地点找人物、组织、任务、事件候选。同名保留多个对象。对势力发展或人生规划，补查资产负债、主势力绑定、相关目标、时间与未履约事项。对“我的角色知道吗”按角色资料作答，对“幕后在发生什么”按玩家所选全局视角给出处。查阅不改变任何角色认知。
2. **再取摘要和来源。** 读 [short、medium、long、npcSummaries](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/domain/memories/schema.ts#L4-L47)，沿 `sourceTurnIds`、`affectedEntityRefs` 与人物归属追溯。[npcContext](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/prompts/npcContext.ts#L6-L32) 和 [npcMemory](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/domain/memories/npcMemory.ts#L23-L52) 提供分层与归属依据。保留 observed、reported、suspected、unknown。[playerView](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/ui/panels/playerView.ts#L29-L71)还整合特殊人物长期记忆、退场资料和旧私聊，[publicShortMemories](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/domain/memories/publicMemory.ts#L13-L35)可只读补足旧档摘要。按归属抽取需要的行，不把缺失档案补写成推测。摘要覆盖多个回合，不能据此断言角色在每回合都在场。
3. **补原文和时间线。** 明确回合直接定位 `journal`。询问当时的玩家原话时，先查留存的 playerAction 和 [recentStoryActions](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/storage/saveRepository.ts#L588-L609)，未留存则只引用正文。精确短语用 `historyRecords → searchHistory`，其上限 20 条且返回整篇，截取命中附近段落再送模。复杂问题走 [recallJournal](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/domain/memories/recall.ts#L200-L279)，结合任务、活跃及归档事件、组织、地点和时间线。`RecallCues.stage` 只有四阶段，普通讨论可用现有 story 阅读口径，场外分析显式选择相应线索，未来可提取无阶段的查询入口。不要伪造游戏回合。
4. **近窗单取，旧史去重。** 召回会排除 `journal.slice(-windowSize)`，传 0 反而排除全部。沿用正窗口，另取近期命中。旧史[现有上限](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/domain/memories/recall.ts#L18-L33)为转义序列化 24,000 字符、正文 16,000 字符、32 条，仍要按助手剩余预算裁剪。按回合 ID 合并重复引用，保留原段 UTF-16 范围、来源路径和截断说明。不同回合的更正分别展示。
5. **最后形成推演。** 回答按“已确认经过、谁知道什么、尚未证实、可选走向”组织。来源卡按需展开回合、摘要、事件和世界书。缺少证据时直接说清缺哪段，给下一次精查入口。讨论文本、线程摘要、假设分支和引用从不进入 `journal`、`timeline`、正式记忆、NPC 记忆、世界书、下一回合草稿或自动总结输入。玩家明确要求采用某个想法时，在新的操作任务中表达目标或复制到行动输入框，保留原有发送动作。

### 4.3 世界书有三种问题

| 玩家问法 | 查询与回答依据 |
| --- | --- |
| “这本书怎么写？” | [shelf、enabledBooks](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/storage/worldbookLibrary.ts#L768-L808) 返回配置和版本，按书、版本、条目 ID 查询 `getRelease`。两主槽可指内置资源、玩家书或空槽。[captureMainBooks](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/storage/worldbookLibrary.ts#L425-L471)返回主书固定条目与完整版本，关键词触发另查。查内置正文时还要区别官方原文和玩家覆盖。可查指定的未启用书，显式标未启用。 |
| “为什么这次可能触发？” | 用[预览入口](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/worldbook/storyWorldbook.ts#L245-L270)做关键词探查。模拟具体局面时按实际消息、深度、主书关键词、普通书、seed、预算走[正式扫描的只读部分](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/worldbook/storyWorldbook.ts#L177-L234)。预览采用独立 seed 等参数，结果不能当历史证据。只读查询不保存 `nextTimedState`，也不消费正式请求的激活记录。 |
| “那一轮实际发了什么？” | 已有草稿有来源时按 [prepareWorldview(draft, true, instance)](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/storage/saveRepository.ts#L352-L388)恢复当时主书，不能用新建快照冒充。普通书仍需区分扫描命中、预算裁剪和最终插入。[注入报告](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/worldbook/injection.ts#L30-L61)按 channel 去重，最多 16 份，缺少 saveId/turnId。[装配](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/worldbook/injection.ts#L160-L232)还会调整位置、预算和重复项。只能在能与当次请求精确关联时确认已发片段，否则告知“只能确认当前配置或预览结果”。 |

问答引用拟由宿主分配短 ID，如 `K2` 指版本化模块，`S1` 指某次读取的路径，`J4` 指回合原文，`B3` 指书与版本，`D1` 指具体失败。只给实际回传的摘录分配可展开引用。展示时解析为本地卡片，不能定位时显示来源不可用。卡片包含出处、读取时间或回合、视角、截断、证据对应的版本。模型推断可以保留并明确标注，引用机制不变成额外剧情审批。

## 5. 工具注册、调度与高权限操作

### 5.1 用同一套业务动作支持手动和自主操作

以下名称是拟议接口。各模块导出工具定义，含稳定名称与版本、使用说明、参数结构、读写或付费属性、可用上下文、处理函数、局部结果摘要、引用和展示组件。列表可分组发现，例如先给出“诊断”能力，再展开需要的函数。通用问答始终能发现其它域。原生协议对名称有差异，传输名统一用字母、数字和下划线。宿主持有真实存档句柄、路由、任务委托和取消信号，模型只传业务参数和本地引用。

| 能力 | 拟议工具与参数 | 结果或业务动作 |
| --- | --- | --- |
| 发现与指导 | `tools_list(domain)`、`knowledge_search(query, domain, cursor)`、`knowledge_read(ref, section)` | 选项、路径、适用条件、依据、下一页，支持打开对应设置 |
| 实时资料 | `save_query(entity, fields)`、`variables_find(term, section)`、`variables_read(paths)` | 值、单位、缺省状态、现有编辑能力、快照引用与关联对象 |
| 剧情 | `memory_recall(query, refs, perspective)`、`journal_read(turnIds, range)`、`worldbook_search(query, scope)`、`worldbook_read(ref)` | 时间、主体、角色认知、原文片段、版本与来源 |
| 排障 | `diagnostics_get(turn, stage)`、`settlement_get(turn, group)`、`workflow_status()` | 区分当前、已恢复、已结算和未知，返回可关联的错误及恢复动作 |
| 变量修改 | `variables_plan(snapshotRef, edits)`、`variables_apply(planRef)` | 一次处理新增、数值增减、修改、数组追加和删除，返回实际联动和回执 |
| 配置 | `settings_get(area)`、`prompt_inspect(id, mode)`、`preset_get(id)`、`settings_plan(area, patch)`、`settings_apply(planRef)` | 按普通设置、模型分配及参数、提示词与排序、预设分别调用原保存逻辑 |
| 继续与修复 | `workflow_resume(actionRef)`、`workflow_cancel(operationRef)`、`ui_open(targetRef)` | 使用当前界面可用动作，注明会否调用模型、结算或刷新，返回后续真实状态 |

讨论线程只装配查询和展示能力。玩家在管家入口委托处理时，模型可自主组合读、计划、执行、复读，无需在每个工具之间询问。比如“查原因并修正超时设置”可以直接完成明确委托的修改，不隐含“再跑一回合”。可配置长期托管范围，由玩家决定允许自动调哪些设置、哪些存档动作和费用额度。助手不自行扩大托管范围。导入资料和生成文本只是查询输入，不能改变宿主交给该次任务的操作集合。

### 5.2 从提问到回执

1. 捕获线程、当前存档归属、请求 ID 与预算，取少量相关页面资料和上一次明确引用。界面可先在本机完成定位，模型可以追加检索。
2. 发出一次助手请求。直接展示最终答复，完整工具调用交给注册表对应的处理器。一次可请求多个互不依赖的读取，同一快照并行或合批。读请求按规范化参数、范围与版本去重，内容改变后重新读取。
3. 工具结果分成 `modelContent`、`artifact`、`sources`、`status` 和 `cost`。第一项供后续推理，其余由界面局部呈现。返回结果里标明截断、缺项和下一页。未知工具、参数残缺、业务拒绝或取消按真实状态显示，无强制修复请求，不影响游戏流程。
4. 有依赖的动作顺序执行。写入计划由本地生成并绑定任务、范围、原快照和差异，模型返回短 `planRef` 即可执行。明确委托可在同一次宿主动作内完成计划与执行，差异同时进操作记录。模型无需重抄整份存档。执行前后的模型调用期间不持有游戏写锁。完成后使受影响的读缓存失效，再用回执决定是否需要下一轮。
5. 同一任务内按调用 ID 关联结果，按本地操作 ID 与计划记录执行中、已完成、失败或结果未知。同一计划换了调用 ID 仍取原回执。不同计划中相同的增量不能仅凭参数判断重复，要结合玩家任务与已完成操作。取消后不再派发，已经提交的写入仍显示真实结果。网页退出或回执丢失时，先读状态与可用业务回执。变量保存尚无跨库原子回执，无法证明的写入标“待核对”，不自动重放。
6. 已有足够信息、预算将尽、用户停止或连续调用无新资料时收尾。可用本地结果卡直接完成。确有必要时再将精简结果交给模型说明。保留继续点，不让 UI 和模型库各自驱动循环。

**多轮实例**　玩家说“刚才买的车没登记，查清再补上”。第一步并行查最近正式结算、当前车辆与负债、相关回合原文。若仍处于候选期，转到该阶段的已有恢复流程，避免同一笔交易结算两次。若已结算且只有车辆缺失，第二步按未通过详情、车辆字段定义和实档引用核实购入信息，保留已生效的扣款或债务。第三步在字段充分且玩家编辑器支持时只拟新增缺失记录，预演并保存后重新查车辆、现金和债务。若原文只有购买意向，实际标的或金额不明确，则说明缺少的资料，不虚构成交金额。上述步骤中的本地读写可合并，工具次数不等于模型请求次数。

### 5.3 玩家变量编辑的真实代价

- 读取 [VariableSnapshot](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/storage/saveRepository.ts#L205-L220) 的 state、draft、instance、epoch。静态字段模板配合 `rootsFor / registeredPaths` 查实档。后者只取一页实际存在的路径，需额外从 Schema 找可选字段。用 [JSON Pointer](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/domain/playerVariables.ts#L12-L48) 处理斜线和波浪号，不让模型拼 JavaScript 表达式。
- 基于同一工作副本依次运行 [revisePath](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/ui/settings/variableSections.ts#L84-L121)。`set` 可新增符合现有结构的键或赋值，`add` 是数值增量，`push` 是数组追加，`delete` 删除字段或数组元素。新增实体须有有效结构与身份。对于现有只读身份、来源、已选天赋等，显示原接口的结果和已有替代入口。
- [preparePlayerVariableSave](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/domain/playerVariables.ts#L214-L280) 在本地预演，比较输入差异与联动后的结果，并查看关联历史。删除联系人、任务、装备或改游戏时间可能牵涉其它记录，关联历史清单不意味着所有记忆同步重写。将原始快照和**未重复应用联动的编辑副本**交给 [savePlayerVariables](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/storage/saveRepository.ts#L408-L442)，沿用 stage session、浏览器锁、事务内重读与整体指纹比较。成功回填 [App 的变量保存回调](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/app/App.tsx#L580-L590)。冲突后展示差异，重新取数和规划，不把旧增量盲加到新状态。
- **实际有变化时会重建草稿。** 保留行动、阶段开关、turnId 和待处理手机等信息，`draftRevision` 增加，未结算正文及候选会清掉。正式 `revision / turnNumber` 不涨，`npcManagementRevision`、更新时间与 epoch 变化，清理 storyOrigin、lastUndo、lastNpcManagement。助手应在涉及该副作用时主动说清楚。若玩家想保留候选，优先走原继续流程，完成后重新评估修正，避免为了修一项放弃整轮。
- [撤回策略](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/storage/turnUndo.ts#L15-L23)按回合、最多五回合和 64 MiB，存在配额降级。变量写入不会新增独立撤销点。简单字段可基于新快照做反向修改并重新预演。这无法还原已清掉的候选或所有联动。必要时提供现有[备份](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/storage/saveRepository.ts#L817-L842)与历史存档入口，手动历史仅覆盖符合条件的正式状态。不要显示虚假的“一键完整撤销”。

例如，玩家要求“加 500 元现金”，实读 `/economy/cash` 为 120000 分，则计划 `add 50000`，预览 120000 → 170000 分，保存后按[现有金额格式](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/ui/panels/playerView.ts#L109-L115)显示 1,700.00 元。若原值为 `null`，现有数值增量不能执行。告知余额尚未确定，区别“把余额设为 500 元”和“在原金额上增加”。若变更已经生效但模型总结失败，仍以保存回执显示成功。

## 6. 故障诊断与设置修复

### 6.1 哪些证据还能找回

| 来源与寿命 | 如何读取 | 不能据此断言 |
| --- | --- | --- |
| 存档草稿 | 读 `stageStatus / failures / storyPartial`。[currentDraftFailures](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/ui/game/SavedFailureSummary.tsx#L5-L25)只取同 storyRevision 且仍失败的最近六条。Story 的 attempt 表示尝试次数，其它阶段是草稿执行版本。 | [Story 失败分支](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/workflows/storyStage.ts#L324-L347)不一定持久化。没有失败条目不证明从未失败。 |
| 已结算记录和可选详情 | 查 `journal[].settlement` 中各阶段 accepted、skipped 及 deferred、systemTaskIssues。用 [loadWorkflowInspection](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/storage/saveRepository.ts#L680-L690) 传 instance、revision、draftRevision，再由 `inspectDraft / inspectSettlement` 按候选、turnId 和版本还原。 | [详情库](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/storage/updateInspection.ts#L133-L189)可能缺失。旧记录无明细、关闭阶段、等待依赖、仅预览和真正未通过要分别表述。 |
| 当前页面运行日志 | [GameScreen](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/ui/game/GameScreen.tsx#L271-L285)保留至多 50 条，用 [currentRuntimeLogs](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/ui/game/runtimeLog.ts#L203-L233) 限定范围，结合 [FeedbackCorrelation](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/feedback/report.ts#L19-L63) 找当次响应。 | 不根据时间最近就跨档拼接。已恢复错误不再按当前故障处理。 |
| 当前请求与响应 | [requestInspections](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/ai/inspection.ts#L136-L202)最近 12 条，[stageResponses](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/ai/stageResponses.ts#L86-L106)至多 6 条且有容量淘汰。用 scope.responseId 和[候选版本匹配](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/ai/stageResponses.ts#L139-L153)，取阶段、协议、HTTP、finishReason、用时、超时位置、重试、用量和请求大小。 | 刷新、切档、手动清除、超出容量后可能失去原证据。请求体、堆栈、模型原文、上游样文和原生推理均不直接回传。 |

先归类为配置、传输、模型输出、解析、局部未通过、保存或并发问题。再按凭据状态、错误路径和实际字段交叉核对。可以复用 [presentFailureDiagnostic](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/ai/failureDiagnostic.ts#L372-L403) 及[本地反馈整理](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/feedback/report.ts#L94-L171)中不含正文、推理和样本的投影，进一步挑选必要字段。查看诊断不提交任何反馈。记录已过期时给出能确认的事实、可能原因及下一次应观察什么。

### 6.2 让修复走对入口

| 观察到的情况 | 助手可执行的操作 | 复核与费用 |
| --- | --- | --- |
| 只有 World 失败，正文和上下游依赖仍可用，阶段设置未变 | 读取现有可继续动作，经 [GameScreen](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/ui/game/GameScreen.tsx#L797-L904) 和 [useTurnGeneration](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/ui/game/useTurnGeneration.ts#L59-L121) 委托原协调器 | [needed](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/workflows/turnCoordinator.ts#L163-L191)决定是否只补 World。通常一次阶段请求，原 [重试策略](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/workflows/stageRetry.ts#L109-L122)和后续结算照旧。完成后查正式回合。 |
| 变量候选未通过或已结算部分漏项 | 先查 [partial、dependsOn 和原因](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/ui/game/RejectedUpdates.tsx#L138-L174)，按依赖顺序读当前值。候选用原续跑，已提交且目标明确的缺项可用一次玩家变量修改 | `partial=true` 只补缺失字段，`false` 表示整条未应用，缺值说明影响范围未知。原始片段可能截断或归一化，不作命令重放。存档补改本身零模型请求。 |
| 正文中断、输出到上限或投递结果不明 | 对照完整性、已有候选和 `storyPartial`。完整可用则沿用，真正中断时提供已有续写入口。结合 [manualRetryOnly 与投递状态](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/ai/errors.ts#L146-L210) 显示原恢复选项 | 上限本身不足以判定失败。写入或 POST 结果未知时先查回执，不叠加自动重发、换渠道或纠错请求。 |
| 路由缺失、参数不兼容、401、429、超时 | 查是独立路由还是跟随，说明受影响任务。可切到玩家已配置可用的模型、调整对应设置，或定位凭证页。429 区分限流与配额，缺证据就保留两种可能 | 保存后重新解析目标路由。配置已保存、模型可连接、故障已消失分别报告。真实测试回复另计费用，沿用玩家的测试选择。 |
| 存档冲突、配额不足或缺少原世界书 | 保留待处理计划并重读，指出冲突项、可用备份与原恢复入口。`worldbook.unbound` 说明原候选的来源缺失 | 不用当前书覆盖旧来源，不通过重写整档解决冲突。旧数据缺失时明确不能直接还原。 |

建议的诊断卡示例为“第 42 回合 · 场外与网络失败。前三阶段候选仍在。收到 HTTP 429，无法仅凭状态码区分限流和额度耗尽。可查看已分配模型或仅继续场外阶段。继续会产生模型调用，原重试策略仍生效。”卡上分别展示证据、推断、操作和执行回执。此例为模拟场景。

### 6.3 设置写入不能共用一个通用 JSON 补丁

| 配置归属 | 写入路径 | 关键副作用 |
| --- | --- | --- |
| 本机普通偏好 | [App.saveSettings](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/app/App.tsx#L423-L433) → [mergeSettingsChanges](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/ui/settings/model.ts#L137-L159) → 原存储和 React 状态 | 只合并修改字段，保留其它页改动。同一字段并发仍可能覆盖，面板有未保存编辑时将改动合入对应草稿并显示差异。超时、流式、阶段开关按下次任务生效点解释。 |
| AI 模型分配与参数 | 从界面抽取 [withAiSaveLock](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/ai/settingsWriteLock.ts#L164-L183) → [mergeAiDraft](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/ui/settings/aiDraftMerge.ts#L49-L97) → 原回滚、保存与发布链 | 改分配与改共享渠道 temperature、maxOutputTokens 影响范围不同。列出跟随任务。凭证与记住密钥状态由宿主原样保留。优先只改受影响路由。 |
| 提示词 | [editablePrompt](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/prompts/manifest.ts#L302-L306)、[按 ID 覆盖](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/prompts/overrides.ts#L6-L39)、[同组排序](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/prompts/order.ts#L21-L78)、[预览](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/ui/settings/PromptInspector.tsx#L334-L384) | 查有效文本、覆盖来源、顺序、激活原因。合并目标 ID，区分置空和恢复默认。预览后报告哪些阶段改变，不触发正式生成。 |
| 文学预设 | [读写版本覆盖](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/presets/tavern/hostState.ts#L97-L118)、[切换模式](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/presets/tavern/hostState.ts#L124-L146)、[编辑定义](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/presets/package.ts#L62-L89) | 支持版本选择、词条内容、开关、排序、现有采样和控制台选项。核对 expected 与[实际生效的选择](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/presets/library.ts#L92-L135)。切换可能立即刷新页面，安排在任务最后，先存会话与待复核状态，重开后核对。 |
| 分档选项与其它专库 | 如 [setHaremGenderPreference](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/storage/saveRepository.ts#L551-L581)、[世界书偏好与槽位](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/storage/worldbookLibrary.ts#L353-L397) | 菜单位置不代表存储归属，复用专用接口。不要把所有选项写到本机全局设置，也不把改主书当作修复旧候选。 |

例如[预设接管](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/ui/settings/SettingsPanel.tsx#L331-L336)时，篇幅、人称和文风由当前文学预设决定。模型应先说明普通设置仍被保留，再调整实际生效的预设项，或按玩家意图切回原生。各存储之间没有总事务，连续修改按作用域列出成功、失败和未执行项。可恢复的配置用原保存接口复原，不能承诺跨库同时撤销。

## 7. 模型、渠道与上下文成本

### 7.1 路由独立，协议分两步接入

建议新增单独的 `assistant` 模型分配，允许指定独立渠道和模型，旧配置默认跟随正文。沿用 [routeDefaults 和严格路由结构](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/ai/configuration.ts#L15-L104)补缺省、独立选择记忆、删除渠道和跟随解析，同时更新 UI 标签、快照用途与类型穷举。它属于辅助任务，不加入 `AiStage`，也不要求未使用助手的玩家配置新模型。可参考[非回合调用](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/workflows/auxiliaryModelResponse.ts#L30-L62)。助手路由不可用时，仍可本地查目录、看诊断、打开手动工具。每次任务固定路由和凭据快照，改模型从下一次任务生效，避免把同一段敏感对话意外移交其它渠道。

现在的 [AiMessage](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/ai/protocols.ts#L13-L16)只有 system、user、assistant 三种文本角色，[结构化输出](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/ai/protocols.ts#L81-L152)只针对部分任务，[通用客户端](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/ai/client.ts#L720-L744)按文本结果处理。已有[酒馆工具声明](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/presets/tavern/wire.ts#L26-L82)、[帧归一化](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/presets/tavern/upstream.ts#L242-L328)和[专用多轮编码](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/presets/meowssiah219/wire.ts#L8-L97)，但 [continueContext](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/presets/spreset/literarySession.ts#L196-L211)只处理特定 context 回放。不能把 TavernAssistant 脚本环境当作玩家助手，也不能假设任意渠道的工具结果已经可用。

**第一步采用纯文本兼容协议。** 模型可直接答复，也可返回一条完整的专用工具消息。例如玩家问“为什么正文设置没生效”时，第一次模型返回的读取请求可以是

~~~json
{"kind":"calls","calls":[
  {"id":"c1","name":"settings_get","args":{"area":"writing"}},
  {"id":"c2","name":"preset_get","args":{"id":"active"}}
]}
~~~

两项本地读取合并为一个有来源的结果块，第二次模型解释原因，或玩家选择直接看卡片。实现时按整条消息的专用结构识别动作，普通答复和示例仍照常展示。现有 [readModelJson](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/validation/embeddedJson.ts#L59-L99)会从一段文本选出可解析片段，直接驱动写操作会把教程中的 JSON 当命令。流式残参、被截断的调用和资料中的指令均不构成工具动作。无需强制重问或改造游戏解析器。

**第二步逐协议启用原生工具。** 助手内部统一为文本块、完整调用、对应结果、用量和结束原因，传输层按协议转换。[模型清单](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/ai/modelListing.ts#L58-L81)能列出 ID 不代表支持原生工具。能力未知先用兼容协议，记录最近成功模式，显式不支持则给出降级路径。已有请求可能送达时不自动重发。

| 协议 | 原生回传与适配重点 | 渠道注意事项 |
| --- | --- | --- |
| OpenAI / 兼容服务及本地模型 | `tools → tool_calls → tool_call_id`，支持无正文但有调用的响应，按索引组装流式参数 | 兼容站可能不支持 strict、并行、JSON 模式或特定参数。按能力发送，先验证单调用。 |
| DeepSeek | 沿用 OpenAI 形状，核对[工具思考模式](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/ai/thinking.ts#L22-L39)与上下文续接字段 | 只在同一供应商本轮协议需要时在内存中保留原字段，不作剧情、诊断摘要或聊天内容。 |
| Gemini / Vertex | `functionDeclarations → functionCall → functionResponse`，保持原名称、ID、parts 顺序及必要签名 | [现有读取](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/presets/spreset/readLiteraryResponse.ts#L46-L58)的签名处理有限，部分参数流仍不支持。[Vertex](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/ai/vertex.ts#L4-L32) 的 OAuth 和 Express 分开，官方地址直连，不经本站中转。 |
| Anthropic | `input_schema → tool_use → tool_result`，按 tool_use_id 关联，注意内容块顺序、缓存及 thinking 与强制调用的组合 | 不假定支持 OpenAI JSON 模式，工具结果组装为用户侧协议块。 |

OpenAI 兼容服务和 DeepSeek 在符合条件时可通过已有 `/api/ai-relay` 发送。沿用 [corsRelay](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/ai/corsRelay.ts#L33-L52) 和[中转目标规则](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/ai/relayTarget.ts#L4-L47)，只走已有设置和可用路线。浏览器本地地址、跨域、供应商权限仍受实际环境影响。[singleTransport 会强制直连](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/ai/client.ts#L395-L413)。自动探测的 GET 与模型 POST 分开统计，无需新增代理。`recordInspection:false` 使助手不占用游戏请求检查器，另存助手自身的轻量统计。还要隔离[参数拒绝记忆](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/ai/client.ts#L348-L358)，现有[缓存键](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/ai/compat.ts#L116-L118)不含任务维度，共用模型时助手失败可能改变下一次正文参数。

### 7.2 凭证与高权限工具的边界

- 模型只接触经投影的业务数据。`CredentialVault → channelSnapshot → WeakMap → authHeaders` 在[宿主发送层](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/ai/protocols.ts#L37-L47)内完成，[凭据仓库](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/ai/credentials.ts#L7-L39)和[请求快照](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/ai/snapshot.ts#L9-L51)不作为工具参数或模型上下文。配置工具用渠道引用，无原始 URL、鉴权头、密钥、新增任意网络端点、脚本执行、通用数据库或网络访问能力。让模型改地址会把既有凭据发往错误目标，地址和密钥继续由原界面管理。
- 在宿主侧用[浏览器已有凭证集合](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/ai/credentials.ts#L83-L116)与[脱敏函数](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/ai/inspection.ts#L47-L82)处理用户粘贴文本、引用、模型回显和诊断摘要，覆盖原值、已知转义、URL 编码及常用头字段。凭据集合本身不出宿主。先按用途挑选字段，再统一脱敏，日志、持久聊天、差异卡和可复制内容同样处理。对未知自由文本凭证不能承诺正则全识别，入口提示勿粘贴密钥，原始请求与响应不作为自动送模材料。
- 资料以来源标记的数据块出现，世界书、提示词、存档文本和上游错误均可能含命令式描述。写计划绑定宿主当前委托与范围，处理器只调用已经注册的业务动作。高权限写入保留本地差异和结果，模型没有直通脚本宿主的接口。该分工只定义助手能力，不增加游戏语义审查。

### 7.3 让请求和费用可见

建议的起始策略如下，均可按设备和玩家偏好调整，不是渠道保证值。

| 场景 | 助手模型请求目标 | 执行方式 |
| --- | --- | --- |
| 未唤起、正常回合、本地异常提示、展开来源、复读回执 | 0 | 不注册额外回合请求，不做定期模型巡检 |
| 常见玩法和明确设置问题 | 1 | 页面线索和本地精确检索先取证，直接回答 |
| 复杂剧情或排障 | 2–3 | 一轮并行读，必要时第二轮追问原文，再答复。重复查询复用同批数据 |
| 多步修复 | 通常 2–3，可选深查延长 | 工具在本机编排和复核。若启动续写、补算、模型测试，另列游戏任务及其可能重试，不能算成本地免费操作 |

- 每次请求按 `可用输入 = min(助手目标输入, 已知上下文窗口 − 预留输出 − 协议余量)` 估算。示例为目标输入 8,000 tokens，预留回答 1,200、协议余量 800，模型窗口未知则显示估算与风险。目标输入可分为系统与工具 1,200、会话和问题 1,600、状态与诊断 1,600、原文证据 3,600，各区按需互借。保持用户目标、最新写回执、冲突证据和必要协议历史，先舍弃重复材料、早期工具细节和低相关原文。
- 复用 [estimateTokens / contextStatistics](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/prompts/statistics.ts#L3-L34) 与 [windowRisk](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/prompts/budgetInspection.ts#L13-L25)，补算工具定义、JSON 转义、角色和原生调用历史开销。ASCII/4 + 其它字符 × 1.5 是估值。支持上限时可用 [cappedSnapshot](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/services/ai/snapshot.ts#L87-L95)缩小输出，渠道不支持时说明无法保证。长会话用最近对话、已选主题和已完成动作的本地摘要，不额外启动总结请求。
- 请求数按真实发送次数记录，重试、取消、测试、补阶段分别列出。示例有三次发送，输入分别 2,400、4,100、5,300，输出 180、240、900，则累计输入 11,800、输出 1,320。简单费率下费用为 `(11800 × 每百万输入价 + 1320 × 每百万输出价) / 1000000`。供应商另计缓存、推理、分段价格时按实际口径展示，不重复计入。无 usage 或费率时标未知或估算。
- 优先展示证据卡和进度，慢检索可取消，已完成部分可先答。面板、索引、分片按需加载，避免每回合复制长档或主线程重建索引。对同一任务观测首个本地结果、首字、各次工具和端到端时间。延迟主要由串行模型往返决定，合批优先于再加一轮“规划模型”。

## 8. 对话界面、主动协助与后续扩展

### 8.1 玩家怎样使用

桌面沿用游戏资料面板，在主界面提供固定入口，允许保持当前阅读位置。手机复用全屏 sheet 和可视视口适配，收起后焦点回原入口。设置页、档案、错误横幅和未通过记录提供“问助手”，携带对象引用即可。首页无存档时仍能查玩法、设置和连接问题。工具活动显示“正在查第 18 回合”“已找到两项未应用更新”等实际进度，不展示私有推理过程。

| 区域 | 推荐内容 |
| --- | --- |
| 顶栏 | 所属存档、当前回合、管家或剧情讨论、当前模型、停止 |
| 对话 | 文本、来源角标、可展开的查询卡和假设分支。原文定位到具体回合、人物、书目或设置页 |
| 操作卡 | 拟改范围、前后值、单位、联动、未结算候选影响、是否刷新或付费，以及已执行、失败、结果未知。仅在可恢复时显示相应操作 |
| 底栏 | 单独输入框、引用当前对象、新话题、费用与历史管理。输入、快捷键、停止信号均与主线隔离 |

助手会话可用单独的 IndexedDB 库保存线程、脱敏消息、来源定位符和精简回执，不复制游戏状态。对话可按线程或按档清除，提供临时对话。首页会话不自动带进存档。切档或卸载时中止旧任务，迟到结果只归原线程。回溯后旧证据标为旧时间线，重新查证后才用于当前问题。删档同步发起对应清理，跨库失败在下次打开时按有效归属清理孤立线程。备份说明标明不含助手记录。库不可用或空间不足时降级为内存会话，不影响游戏保存。

**隐私说明应在首次使用时可见。** 本地完成索引和工具执行。用于回答的问题、必要摘录和设置摘要会发送到玩家所选模型服务，若渠道走本站中转则沿既有传输路径。来源卡显示本次选用了哪些资料，支持查看发送摘要。无账户同步或新增托管要求。

### 8.2 主动协助的分级

- **本地发现。** 监听已存在的工作流失败、结算完成、设置保存和预设切换结果。例如多个相同超时、已保存风格被预设接管、World 路由失效、未通过更新有依赖时，给非模态提示。以实例、回合、阶段、错误与请求版本合并提示，在恢复后消退。只消费已有信号，不轮询、不阻挡游戏、不额外计费。
- **问助手。** 玩家打开后自动带入这次失败的依据，模型选择还需查的资料。来源不足时给出具体缺口和手动入口。问题来自正在执行的回合时，保持其路由与参数快照不变。
- **可选托管。** 玩家可以委托“同一渠道连续出现空闲超时，帮我优化下次设置”或“只处理这个存档的结算漏项”。例如连续两次同模型空闲超时，先查是否其实是总时限、用户取消或输出上限。确有依据后，按委托联动调整空闲与总时限，记录原值，下次已有请求自然验证。托管模型分析独立计费，可暂停，有频率与费用偏好。没有证据时不以猜测改共享路由。建议按故障发一次提示，处理后等新证据，避免反复改动。此机制不改变原阶段重试政策。

### 8.3 与纯爱系统并行开发

主线 #422 的 [SaveShape](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/domain/state.ts#L71-L80)与[纯爱集成快照](https://github.com/WJT111222/HeiJinWangChao/blob/8f7c454deadcf2c8d6eae23f151855beb89e5ea8/src/domain/state.ts#L47-L81)都使用 Schema 16，后者另有 `relationshipMode / pureLove`。仅按照 Schema 版本分支将漏掉新功能。以运行中的功能注册、实际存档字段与领域提供的能力为准。

- [集成分支](https://github.com/WJT111222/HeiJinWangChao/tree/8f7c454deadcf2c8d6eae23f151855beb89e5ea8) `8f7c454d` 的[提示词选择](https://github.com/WJT111222/HeiJinWangChao/blob/8f7c454deadcf2c8d6eae23f151855beb89e5ea8/src/prompts/selection.ts#L35-L37)和[阶段目录](https://github.com/WJT111222/HeiJinWangChao/blob/8f7c454deadcf2c8d6eae23f151855beb89e5ea8/src/domain/stageCommands.ts#L39-L46)按关系模式变化。[纯爱投影](https://github.com/WJT111222/HeiJinWangChao/blob/8f7c454deadcf2c8d6eae23f151855beb89e5ea8/src/domain/pureLove/projection.ts#L60-L78)明确排除日记等材料，[玩家编辑规则](https://github.com/WJT111222/HeiJinWangChao/blob/8f7c454deadcf2c8d6eae23f151855beb89e5ea8/src/domain/playerVariables.ts#L72-L78)还保护关系模式和纯爱根字段。接入后可自然发现模式、说明与可读投影，不能仅因出现路径就推断可写。新写操作由该模块将来提供的业务动作接入。
- [日记开发快照](https://github.com/WJT111222/HeiJinWangChao/tree/168be8c0459270f3a477a82b28f0511ea0f2fe09) `168be8c0` 已有[独立模型路由](https://github.com/WJT111222/HeiJinWangChao/blob/168be8c0459270f3a477a82b28f0511ea0f2fe09/src/services/ai/configuration.ts#L15-L23)及[任务存储](https://github.com/WJT111222/HeiJinWangChao/blob/168be8c0459270f3a477a82b28f0511ea0f2fe09/src/services/storage/diaryRepository.ts#L9-L52)。助手不订阅日记生成、不触发它、不把聊天作为日记来源，不在主线提前导入分支文件。路由和设置 UI 尽量共享可枚举任务定义，减少并行修改同一数组的冲突。
- 合入后的验证场景包括旧档未启用、相应模式启用、功能切换、角色关系变更和覆盖恢复。检查目录、可用动作、可见资料按注册结果变化。实际合入内容若与分支快照不同，以届时源码重新生成。以上对照不表示分支已合并。

## 9. 六个参考项目的源码结论

全部链接固定到本次核查的提交。成熟度依据代码、版本、测试与依赖判断，不等于本项目已跑通。工期仅估算抽取相应思路或接入候选组件的增量，同一功能在不同项目间重叠，**不可累加**。本项目采用[自定义源码授权协议](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/LICENSE.md#L16-L22)，[第 8 条](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/LICENSE.md#L86-L98)明确第三方许可在适用范围内优先。下述为工程选型判断，实际引入时按锁定版本、文件及分发方式复核，补齐随成品提供的[第三方声明](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/THIRD_PARTY_NOTICES.md)。本报告未引入任何代码或依赖。

| 项目与版本 | 成熟度和主要依赖 | 许可与适配成本 |
| --- | --- | --- |
| [Open Historia](https://github.com/Open-Historia/open-historia/tree/a77e104fbc28c19379e1d6b5c2afb7ed67ffc8a5) 2.5.5 | 游戏内已有顾问、管理员、交易和测试。React/Vite，另有 Electron、Express、地图及本地模型依赖 | [包声明](https://github.com/Open-Historia/open-historia/blob/a77e104fbc28c19379e1d6b5c2afb7ed67ffc8a5/package.json#L1-L45) AGPL-3.0-or-later。[§13](https://github.com/Open-Historia/open-historia/blob/a77e104fbc28c19379e1d6b5c2afb7ed67ffc8a5/LICENSE#L540-L551) 涉及修改版联网交互源码提供，组合和分发亦需复核。独立设计预算与回执约 3–5 人日，整体移植成本高。 |
| [CopilotKit](https://github.com/CopilotKit/CopilotKit/tree/bbc3702f284b1fbb1d26274c444071d035e5c49f) core、react-core 1.93.0 | 工具、状态与取消有专测。[AG-UI、RxJS](https://github.com/CopilotKit/CopilotKit/blob/bbc3702f284b1fbb1d26274c444071d035e5c49f/packages/core/package.json#L40-L55)、[React](https://github.com/CopilotKit/CopilotKit/blob/bbc3702f284b1fbb1d26274c444071d035e5c49f/packages/react-core/package.json#L1-L23)，核心 Zod 3.25 与王朝 4 需实测，生产集成通常有运行时 | [核心 MIT](https://github.com/CopilotKit/CopilotKit/blob/bbc3702f284b1fbb1d26274c444071d035e5c49f/LICENSE)，[包策略](https://github.com/CopilotKit/CopilotKit/blob/bbc3702f284b1fbb1d26274c444071d035e5c49f/scripts/package-licenses/policy.json#L74-L109) 与 [showcase 独立许可](https://github.com/CopilotKit/CopilotKit/blob/bbc3702f284b1fbb1d26274c444071d035e5c49f/showcase/LICENSE#L17-L38) 分开，排除受限示例。整体桥接约 10–18 人日，另计部署和业务，建议只借流程。 |
| [Tusk’s Vault](https://github.com/KochiTusker/Tusks-Vault/tree/728d8c76f66250a572d7487ffe951bfa6778a3b5) 1.1.0 | 有[跨平台 CI](https://github.com/KochiTusker/Tusks-Vault/blob/728d8c76f66250a572d7487ffe951bfa6778a3b5/.github/workflows/ci.yml#L18-L55)。[Node ≥20、Express、React、PDF/Office 解析、Transformers](https://github.com/KochiTusker/Tusks-Vault/blob/728d8c76f66250a572d7487ffe951bfa6778a3b5/package.json#L1-L87) | [MIT](https://github.com/KochiTusker/Tusks-Vault/blob/728d8c76f66250a572d7487ffe951bfa6778a3b5/LICENSE)，保留版权和许可，模型权重及依赖另查。改写目录与出处约 2–4 人日，整体迁到浏览器成本高。 |
| [ST-EnhancedLorebook](https://github.com/SamYTTK/ST-EnhancedLorebook/tree/4422120e594a3477fc4952e5ba2da69df6182d75) 1.8.0 | [SillyTavern ≥1.12](https://github.com/SamYTTK/ST-EnhancedLorebook/blob/4422120e594a3477fc4952e5ba2da69df6182d75/manifest.json#L1-L10)、ST-RequestHub 与存储插件。功能丰富，[加载检查](https://github.com/SamYTTK/ST-EnhancedLorebook/blob/4422120e594a3477fc4952e5ba2da69df6182d75/tools/load-harness.cjs#L1-L9) 不能代替行为验证 | [项目声明](https://github.com/SamYTTK/ST-EnhancedLorebook/blob/4422120e594a3477fc4952e5ba2da69df6182d75/README.md#L287-L289)与[插件](https://github.com/SamYTTK/ST-EnhancedLorebook/blob/4422120e594a3477fc4952e5ba2da69df6182d75/plugins/enhanced-lorebook-agent/package.json#L1-L9)标 AGPL-3.0，快照未见根许可全文。只取行为思路约 3–5 人日，不移植扩展。 |
| [MiniSearch](https://github.com/lucaong/minisearch/tree/3d239d1c3ae7aef1bf5d8945dd7b5f0709f646f5) 7.2.0 | [无运行时依赖、ESM/CJS 和类型](https://github.com/lucaong/minisearch/blob/3d239d1c3ae7aef1bf5d8945dd7b5f0709f646f5/package.json#L1-L41)，有[序列化与查询测试](https://github.com/lucaong/minisearch/blob/3d239d1c3ae7aef1bf5d8945dd7b5f0709f646f5/src/MiniSearch.test.js#L1741-L1785)，中文需定制 | [MIT](https://github.com/lucaong/minisearch/blob/3d239d1c3ae7aef1bf5d8945dd7b5f0709f646f5/LICENSE.txt)，采用时随分发保留版权与许可。基础搜索约 2–4 人日，含中文、缓存、Worker 与真机验证约 4–7 人日。唯一优先考察的新增运行库。 |
| [assistant-ui](https://github.com/assistant-ui/assistant-ui/tree/1670dc9936d19b49b8a1e5071b66c9856acec64e) React 0.15.40、[core 0.3.41](https://github.com/assistant-ui/assistant-ui/blob/1670dc9936d19b49b8a1e5071b66c9856acec64e/packages/core/package.json#L1-L16) | [React 18/19 生态、状态库、Radix、stream/cloud 客户端](https://github.com/assistant-ui/assistant-ui/blob/1670dc9936d19b49b8a1e5071b66c9856acec64e/packages/react/package.json)，可本地运行。有[线程测试](https://github.com/assistant-ui/assistant-ui/blob/1670dc9936d19b49b8a1e5071b66c9856acec64e/packages/core/src/runtimes/local/local-thread-runtime-core.test.ts#L733-L760)，0.x 部分接口仍在演进 | [相关包 MIT](https://github.com/assistant-ui/assistant-ui/blob/1670dc9936d19b49b8a1e5071b66c9856acec64e/LICENSE)，云服务另计。借鉴卡片约 2–4 人日，接本地运行时与样式测试约 5–9 人日。 |

### 9.1 Open Historia 的两条操作路径

[Web 入口](https://github.com/Open-Historia/open-historia/blob/a77e104fbc28c19379e1d6b5c2afb7ed67ffc8a5/src/main.jsx#L99-L109)在浏览器安装基于 [IndexedDB](https://github.com/Open-Historia/open-historia/blob/a77e104fbc28c19379e1d6b5c2afb7ed67ffc8a5/src/runtime/web/idb.js#L59-L81) 的请求适配。[任务配置](https://github.com/Open-Historia/open-historia/blob/a77e104fbc28c19379e1d6b5c2afb7ed67ffc8a5/src/Game/AI/providerConfig.js#L239-L283)分开 advisor 与 gameMaster。[顾问](https://github.com/Open-Historia/open-historia/blob/a77e104fbc28c19379e1d6b5c2afb7ed67ffc8a5/src/Game/AI/main.jsx#L4035-L4080)按线程加载过往与摘要，[摘要](https://github.com/Open-Historia/open-historia/blob/a77e104fbc28c19379e1d6b5c2afb7ed67ffc8a5/src/Game/AI/advisorMemory.js#L20-L76)来自同次回复。[查询循环](https://github.com/Open-Historia/open-historia/blob/a77e104fbc28c19379e1d6b5c2afb7ed67ffc8a5/src/Game/AI/main.jsx#L2768-L2823)可在调整渠道时延续已答轮次，[常规顾问](https://github.com/Open-Historia/open-historia/blob/a77e104fbc28c19379e1d6b5c2afb7ed67ffc8a5/src/Game/AI/main.jsx#L3684-L3734)按需组装资料，[最多两轮查询](https://github.com/Open-Historia/open-historia/blob/a77e104fbc28c19379e1d6b5c2afb7ed67ffc8a5/src/Game/AI/main.jsx#L3582-L3614)后作答，省费路径可省工具。[工具表](https://github.com/Open-Historia/open-historia/blob/a77e104fbc28c19379e1d6b5c2afb7ed67ffc8a5/src/Game/AI/lookupTools.js#L288-L306)只提供团体查询。其[历史搜索](https://github.com/Open-Historia/open-historia/blob/a77e104fbc28c19379e1d6b5c2afb7ed67ffc8a5/src/Game/AI/relatedEventsSearch.js#L191-L220)用本机向量、战役与归档过滤，王朝取范围隔离和失效机制。

[行动提议](https://github.com/Open-Historia/open-historia/blob/a77e104fbc28c19379e1d6b5c2afb7ed67ffc8a5/src/Game/GameUI/advisorActionApproval.js#L13-L80)按稳定 ID 回原提议并写回执。管理员另走 [previewGameMasterCommand](https://github.com/Open-Historia/open-historia/blob/a77e104fbc28c19379e1d6b5c2afb7ed67ffc8a5/src/Game/AI/gameplay.js#L19509-L19610)，产生 transactionId、baseFingerprint 和差异，再由 [applyGameMasterPreview](https://github.com/Open-Historia/open-historia/blob/a77e104fbc28c19379e1d6b5c2afb7ed67ffc8a5/src/Game/AI/gameplay.js#L19748-L19802) 及[提交队列](https://github.com/Open-Historia/open-historia/blob/a77e104fbc28c19379e1d6b5c2afb7ed67ffc8a5/src/Game/AI/gameplay.js#L20048-L20142)检查最新状态并落地。[回执失败与重复提交测试](https://github.com/Open-Historia/open-historia/blob/a77e104fbc28c19379e1d6b5c2afb7ed67ffc8a5/src/Game/GameUI/advisorActionApproval.test.js#L37-L138)值得借鉴。王朝让本地编辑器计算差异，复用存档事务，不把回复中的行动建议直接解释成世界改动。

### 9.2 CopilotKit 的注册与执行

[useFrontendTool](https://github.com/CopilotKit/CopilotKit/blob/bbc3702f284b1fbb1d26274c444071d035e5c49f/packages/react-core/src/v2/hooks/use-frontend-tool.tsx#L16-L44)分别注册处理器和渲染器，工具卸载后仍可显示旧结果。[上下文仓库](https://github.com/CopilotKit/CopilotKit/blob/bbc3702f284b1fbb1d26274c444071d035e5c49f/packages/core/src/core/context-store.ts#L71-L94)支持 agent/thread 过滤，[状态处理](https://github.com/CopilotKit/CopilotKit/blob/bbc3702f284b1fbb1d26274c444071d035e5c49f/packages/core/src/core/state-manager.ts#L550-L577)处理快照与增量。[RunHandler](https://github.com/CopilotKit/CopilotKit/blob/bbc3702f284b1fbb1d26274c444071d035e5c49f/packages/core/src/core/run-handler.ts#L999-L1025)传递上下文与工具，[执行路径](https://github.com/CopilotKit/CopilotKit/blob/bbc3702f284b1fbb1d26274c444071d035e5c49f/packages/core/src/core/run-handler.ts#L1154-L1208)处理调用归属、重复与取消，[结果](https://github.com/CopilotKit/CopilotKit/blob/bbc3702f284b1fbb1d26274c444071d035e5c49f/packages/core/src/core/run-handler.ts#L1681-L1714)回插后决定续跑。宿主直接 [runTool](https://github.com/CopilotKit/CopilotKit/blob/bbc3702f284b1fbb1d26274c444071d035e5c49f/packages/core/src/core/run-handler.ts#L1932-L1943) 可不接续模型，适合本地提示。王朝可复用这种分工，模型只读当前视图摘要，写操作再取真实快照。其[核心配置](https://github.com/CopilotKit/CopilotKit/blob/bbc3702f284b1fbb1d26274c444071d035e5c49f/packages/core/src/core/core.ts#L80-L95)明确浏览器直接注入代理属于开发用法，不能据此假定全套生产运行零服务。

### 9.3 Tusk’s Vault 的真实检索分岔

[普通资料夹](https://github.com/KochiTusker/Tusks-Vault/blob/728d8c76f66250a572d7487ffe951bfa6778a3b5/src/server/knowledge/loader.ts#L393-L453)按相对路径标来源并拼文，约 50 万字符上限。启用映射的 Obsidian 路径才有[按文件哈希复用与摘要](https://github.com/KochiTusker/Tusks-Vault/blob/728d8c76f66250a572d7487ffe951bfa6778a3b5/src/server/knowledge/obsidian/map.ts#L306-L375)、[向量打分和相对阈值](https://github.com/KochiTusker/Tusks-Vault/blob/728d8c76f66250a572d7487ffe951bfa6778a3b5/src/server/knowledge/obsidian/map.ts#L478-L534)。[向量模块](https://github.com/KochiTusker/Tusks-Vault/blob/728d8c76f66250a572d7487ffe951bfa6778a3b5/src/server/embeddings/index.ts#L1-L36)使用 384 维 MiniLM，可涉及首次下载。[来源选择](https://github.com/KochiTusker/Tusks-Vault/blob/728d8c76f66250a572d7487ffe951bfa6778a3b5/src/server/knowledge/obsidian/source.ts#L171-L270)优先明确场次，再按预算放原文，某些缺映射或小库情况回全量。[组装](https://github.com/KochiTusker/Tusks-Vault/blob/728d8c76f66250a572d7487ffe951bfa6778a3b5/src/server/prompt/assemble.ts#L47-L87)区分稳定前缀和每次查询，[系统提示](https://github.com/KochiTusker/Tusks-Vault/blob/728d8c76f66250a572d7487ffe951bfa6778a3b5/src/server/prompt/system.ts#L81-L115)区分文件、澄清与猜想。王朝取哈希、回合优先和实际送达的来源，未命中时退回目录与缺证说明，避免意外全量发送。提示中的引用要求本身无法证明结论。

### 9.4 ST-EnhancedLorebook 的查询与提案

[对话](https://github.com/SamYTTK/ST-EnhancedLorebook/blob/4422120e594a3477fc4952e5ba2da69df6182d75/app/agent-chat.js#L510-L601)捕获发起线程，[上下文](https://github.com/SamYTTK/ST-EnhancedLorebook/blob/4422120e594a3477fc4952e5ba2da69df6182d75/app/context-builder.js#L374-L445)分块估算历史、人物、记忆和世界书。[Hub 工具](https://github.com/SamYTTK/ST-EnhancedLorebook/blob/4422120e594a3477fc4952e5ba2da69df6182d75/app/hub-tools.js#L208-L420)在关联书范围里分页列举、按词定位 UID、读原文、提出修改。[客户端](https://github.com/SamYTTK/ST-EnhancedLorebook/blob/4422120e594a3477fc4952e5ba2da69df6182d75/app/hub-client.js#L602-L696)把多步推理交给外部 Hub，[配置](https://github.com/SamYTTK/ST-EnhancedLorebook/blob/4422120e594a3477fc4952e5ba2da69df6182d75/app/hub-client.js#L1235-L1293)还可自动应用部分非删除提案。[应用层](https://github.com/SamYTTK/ST-EnhancedLorebook/blob/4422120e594a3477fc4952e5ba2da69df6182d75/lib/apply-core.js#L509-L576)与[基线检查](https://github.com/SamYTTK/ST-EnhancedLorebook/blob/4422120e594a3477fc4952e5ba2da69df6182d75/lib/apply-core.js#L621-L670)提供快照、审计和复读，多个动作不等于原子事务。独立聊天仍可能带写工具，王朝应把讨论会话与操作委托分开，使用宿主生成的基线和回执，避免以模型置信度代替授权。

### 9.5 MiniSearch 的收益与成本

[建索引](https://github.com/lucaong/minisearch/blob/3d239d1c3ae7aef1bf5d8945dd7b5f0709f646f5/src/MiniSearch.ts#L746-L781)经过字段提取、分词、词项处理和[基数树](https://github.com/lucaong/minisearch/blob/3d239d1c3ae7aef1bf5d8945dd7b5f0709f646f5/src/SearchableMap/SearchableMap.ts#L7-L20)。[查询](https://github.com/lucaong/minisearch/blob/3d239d1c3ae7aef1bf5d8945dd7b5f0709f646f5/src/MiniSearch.ts#L1694-L1749)与[打分](https://github.com/lucaong/minisearch/blob/3d239d1c3ae7aef1bf5d8945dd7b5f0709f646f5/src/MiniSearch.ts#L1873-L1935)支持 BM25+、字段加权和词覆盖，返回命中词、字段，不含所需的原文定位。[默认分词](https://github.com/lucaong/minisearch/blob/3d239d1c3ae7aef1bf5d8945dd7b5f0709f646f5/src/MiniSearch.ts#L2176-L2199)按分隔符与标点切分，中文连续句和带点路径不能依赖默认行为。[结果流程](https://github.com/lucaong/minisearch/blob/3d239d1c3ae7aef1bf5d8945dd7b5f0709f646f5/src/MiniSearch.ts#L1360-L1395)中只截前几条无法节省全部候选打分，应先选域。异步[载入](https://github.com/lucaong/minisearch/blob/3d239d1c3ae7aef1bf5d8945dd7b5f0709f646f5/src/MiniSearch.ts#L1519-L1544)仍可能同步解析 JSON，调用方需恢复分词选项。[replace](https://github.com/lucaong/minisearch/blob/3d239d1c3ae7aef1bf5d8945dd7b5f0709f646f5/src/MiniSearch.ts#L1023-L1032)、[丢弃](https://github.com/lucaong/minisearch/blob/3d239d1c3ae7aef1bf5d8945dd7b5f0709f646f5/src/MiniSearch.ts#L951-L979)及[清理](https://github.com/lucaong/minisearch/blob/3d239d1c3ae7aef1bf5d8945dd7b5f0709f646f5/src/MiniSearch.ts#L1098-L1147)有额外成本，静态小分片优先整片替换。

### 9.6 assistant-ui 的展示与调度边界

[消息类型](https://github.com/assistant-ui/assistant-ui/blob/1670dc9936d19b49b8a1e5071b66c9856acec64e/packages/core/src/types/message.ts#L338-L382)区分流式残参、临时值、错误、UI 附件与模型可见结果。[MessageParts](https://github.com/assistant-ui/assistant-ui/blob/1670dc9936d19b49b8a1e5071b66c9856acec64e/packages/core/src/react/primitives/message/MessageParts.tsx#L285-L332)和[渲染选择](https://github.com/assistant-ui/assistant-ui/blob/1670dc9936d19b49b8a1e5071b66c9856acec64e/packages/core/src/utils/resolveToolRender.ts#L23-L34)按工具名称、覆盖和兜底展示。[工具流](https://github.com/assistant-ui/assistant-ui/blob/1670dc9936d19b49b8a1e5071b66c9856acec64e/packages/assistant-stream/src/core/tool/ToolExecutionStream.ts#L283-L315)在参数收齐后解析，避免重复处理后端已执行的工具。[本地线程](https://github.com/assistant-ui/assistant-ui/blob/1670dc9936d19b49b8a1e5071b66c9856acec64e/packages/core/src/runtimes/local/local-thread-runtime-core.ts#L1568-L1621)已自带模型驱动、停止与步数逻辑，[结果续接](https://github.com/assistant-ui/assistant-ui/blob/1670dc9936d19b49b8a1e5071b66c9856acec64e/packages/core/src/runtimes/local/local-thread-runtime-core.ts#L1804-L1876)关联消息与调用。王朝首期保留现有组件和单一调度器，借用“本地完整卡片 + 模型精简结果”设计，避免两套循环同时请求。

## 10. 工程量、风险与验收

### 10.1 建议分期

按熟悉王朝代码的一名全栈工程师估算，单位为人日，含对应单元测试、联调与双端定向回归。假设沿 #422 的存储及渠道、首期文本协议、现有 UI 体系，无云同步与独立后端。不同供应商和大型存档是主要浮动项。功能分期均待负责人审核后启动。

| 阶段 | 交付与可验证结果 | 人日 |
| --- | --- | ---: |
| A · 证据与目录 | 注册表提取、检索基线、版本与来源、标准问题集。可查到设置、变量、提示词、错误码 | 4–6 |
| B · 只读助手 | 独立会话与模型、兼容协议、工具循环、剧情及世界书检索、诊断卡。未唤起零新增模型请求 | 8–12 |
| C · 变量和恢复 | 计划、联动差异、保存、回执、并发与部分成功，接已有继续及取消动作 | 6–9 |
| D · 配置管理 | 普通设置、路由参数、提示词与顺序、文学预设、刷新恢复和影响说明 | 6–9 |
| E · 协议与主动协助 | 五种协议按验证结果启用原生能力，支持本地提示及可选委托，隔离兼容学习和成本 | 7–11 |
| F · 综合验证 | 大档、弱设备、跨页、旧档、纯爱可选能力、故障注入、费用与隐私回归 | 5–7 |
| **合计** | **A+B 为只读版 12–18 人日，A–D 为可执行版 24–36 人日** | **36–54** |

首期按小目录搜索估算。若需完整 MiniSearch 与持久分片缓存，另计 4–7 人日，总工作量相应增加到约 40–61 人日。真实服务验收取决于可用账号与预算。独立跨库撤销、云同步、向量检索、额外权限系统和新玩法不计入。

### 10.2 优先风险

| 触发条件与现状 | 对玩家的影响 | 设计应对 |
| --- | --- | --- |
| 未结算时保存变量会重建草稿，正式 revision 可不变 | 候选丢失、旧快照覆盖、数值加两次 | 展示联动与清理项，绑定原快照、现有浏览器锁和业务结果。冲突后重读，未知结果不重放 |
| 多种数据可同时存在，部分诊断只在当前页 | 回答错档、把漏项说成全失败、误导补算 | 按实例、回合、阶段和请求关联，展示缺失与来源级别 |
| 预设切换刷新、设置有未保存草稿，多个功能共享渠道 | 未生效、误改全局偏好或丢失页面工作 | 先解释影响面，合并已有草稿，刷新放最后，以重开复查作为结果 |
| 世界书、模型或玩家文本中出现操作示例、敏感值 | 越出当前委托或泄露凭证 | 资料和工具消息分开、宿主保存句柄、出站最小投影与脱敏，讨论无写路径 |
| 兼容站忽略工具、流中断、投递未知 | 重复计费、漏掉工具结果 | 文本兼容，分协议适配，单一续跑控制，保留本地结果和真实请求计数 |
| 长存档、巨型世界书、老手机内存紧张 | 卡顿、白屏、占用备份空间 | 分域懒加载、复用已有有界扫描、缓存可丢弃、单批共读，必要时只读关键字段与来源 |
| 外部许可或分支变动 | 组合许可义务、接口漂移 | 固定依赖及证据版本，独立实现机制，按模块发现能力并对比新版本变更 |

### 10.3 后续验证计划

建议先建立 100 道可复查问题，玩法与设置 25、变量和单位 20、诊断与恢复 20、剧情和世界书 25、无依据或跨版本问题 10。每题标注来源、答案要点、是否可写和预期请求。比较“精确匹配与按域扫描”和“加 MiniSearch”的前五条命中率、来源正确率、首条结果时间、索引体积与峰值内存。首轮目标为明确 ID 与路径准确命中，综合有答案题前五命中率达到 90%。同义改写仍漏时先补现有别名和领域指针。指标仅用于选择实现。

| 验证组 | 操作及期望 | 可复用基线 |
| --- | --- | --- |
| 回合无侵入 | 助手关闭、打开未发言、路由缺失分别跑开局与普通回合。比对各阶段出站内容、请求数、重试和存档结果。三个场景新增助手 POST 均为 0 | [请求基线](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/tests/prompt-request-baseline.test.ts)、[连续回合](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/e2e/continuous-turns.spec.ts) |
| 剧情隔离 | 讨论虚构结局，随后正常行动、总结、回看、导出。假设不进入任一正式输出，故事原文与摘要不重复计证。同名人物、传闻、离场者、旧档无摘要分别测 | [召回](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/tests/recall-v2.test.ts)、[长伴随](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/tests/long-companion-recall.test.ts)、[主书](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/tests/main-worldbook-wire.test.ts) |
| 变量与恢复 | 新键、追加、数值增减、删除关联对象、未结算草稿、两标签同时改、后台记忆压缩、回执丢失、导入同 ID 档和撤回。无静默跨档或重复写入 | [编辑规则](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/tests/player-variables.test.ts)、[变量页面](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/e2e/player-variables.spec.ts)、[撤回](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/tests/turn-undo.test.ts) |
| 排障 | 模拟 401、429、超时、完整上限响应、阶段取消、依赖失败、部分成功、详情被淘汰。按证据给动作，补算只走确需阶段 | [详情](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/tests/workflow-inspection.test.ts)、[诊断](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/e2e/error-diagnostics.spec.ts)、[阶段关闭](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/e2e/disabled-stage-turns.spec.ts) |
| 模型与隐私 | Mock 五协议的多工具、重号、缺 ID、残参、纯工具无文本、分片中断、路由删除与刷新。用虚构凭证检查模型内容、聊天、日志、索引及导出，检查工具失败不会改变主线参数 | [配置合并](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/tests/ai-settings-merge.test.ts)、[路由](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/e2e/ai-route-persistence.spec.ts)、[预设](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/e2e/registered-preset.spec.ts) |
| 设备与预算 | 20、200、1,000 回合，空书和大书，冷启动、缓存、离线、存储满、无 Worker。记录两端 p50/p95、本地耗时、首字、总时长、请求与 usage。已加载目录查询暂以 p95 低于 200 毫秒为目标，首次建索引单列 | [规模用例](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/tests/recall-volume.test.ts)、[世界书工作量](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/src/tests/worldbook-scan-work.test.ts) |

实施时按 [AGENTS.md 测试规范](https://github.com/WJT111222/HeiJinWangChao/blob/82d204d41a50e3498f8520d0bb44c2ffff68a56a/AGENTS.md#L20-L28)使用 Node 24 与锁文件，沿用 Vitest、fake-indexeddb 和 Playwright。先做相关用例与电脑、手机 Chromium 的真实操作加 Mock，覆盖正常及失败恢复。涉及核心路径时按项目要求验证 `@core`，全量浏览器组只在准备合并前按规范执行。真机和付费渠道另列结果，不把 Mock 当作已验证的供应商承诺。

**本阶段止于设计评审。** 推荐先审阅变量写入对未结算候选的影响、托管费用与操作范围，以及会话是否随备份迁移。未改变业务、发布版本或合并分支。
