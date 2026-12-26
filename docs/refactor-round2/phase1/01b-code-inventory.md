# 01b · 代码中的提示词、工具说明与独立请求

[代码索引](evidence/code-modules.csv) 在 116 个来源文件中列出 **251 个审计条目**。它们包含独立请求、主线追加片段、替换目标、上下文构造、工具和 Schema，还有少量未见正式调用的对照项。一个生成器可能包含多个条目，多个视图也会复用一份描述。请按 ID 追溯，不与 [01 的 manifest 模块](01-prompt-inventory.md) 或 [06 的预设词条](06-literary-compatibility.md) 相加。

**最容易遗漏的三条路径**

1. 文本命令目录和场外命令目录随阶段变化。即使 Markdown 完全相同，模型仍可能收到不同字段和说明。实际构造的单个目录达到 29,880 至 40,978 个码点。
2. 主线存在 3 条候选重试附言、一个续写模板和一个独立的时钟补算入口。它们都出现在常规组装器之外。
3. 浮生和自定义助手共享工具协议。相同的 28 项工具定义，原生模式放在请求顶层，兼容文本模式会直接进入系统提示。只检查 `messages` 会漏掉前者。

## 如何复核

本章依据 [基准源码](https://github.com/WJT111222/HeiJinWangChao/tree/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src)。从 `AiClient.generate` 调用、图片服务发送、隔离处理器、`readEffectivePrompt`、`contextFor` 和工具注册入口双向查找。对 `src`、`experiments` 下的 TS、TSX 和 MJS 做 TypeScript 语法树扫描，排除路径含 `/tests/`、`/__tests__/` 或 `.test.`。共读 747 份文件。去掉导入导出声明直接子项、类型字面量和空串，723 份含 36,610 个字符串或模板文本片段，其中 9,352 个含基本汉字。这是查找范围。按实际调用筛掉界面、报错、本地诊断、普通枚举等，另查原始 TXT、JSON、生成的 Schema 与出站时才组装的数据。普通工具结果、存档字段和玩家输入按资料入口归类，不逐个视作编写指令。脚本与预设完整文件指纹另见 [支持文件](evidence/literary-support.csv)。

- **静态证据**。代码索引的 ID 供审计定位，不作为游戏设置键。每行列来源、用途、阶段、模式、条件、组装入口、逻辑角色、位置、编辑能力、文学影响、动态处理、出站路径、长度和测试。E、V、W 依次表示人物与实体、主角与现场、场外与网络。稳定与动态位置指原生主线，文学路径按槽位投影，协议可能再映射角色。条件进入表示代码存在通路，开关、资料、触发、脚本与协议决定单次结果。覆盖只表示原入口允许修改相关内容，不意味着能够改写硬编码包裹。
- **计数**。静态长度按 Unicode 码点。TXT 包括尾换行。TS/MJS 对列出行内的 StringLiteral 与模板片段取解码的 `text`，以片段起始行归属，插值表达式的运行值不计。含中文的片段取含 U+4E00–U+9FFF 的项，字面片段计所有项，指定片段按行号·长度列出，工具说明按能力定义取单条。替换目标只计目标串。互斥分支在源内都计，故不能用该列估算请求长度。纯资料、转发或规则另列时记 0，表示没有另计固定指令。生成 JSON 取键对应的完整原值，字段说明单列以便定位，两者会重叠。
- **运行证据**。在临时目录用 Vite SSR 加载基准源码，离线调用正式目录构造器和助手工具工厂。见 [目录](evidence/code-catalogs.csv)、[字段说明](evidence/code-schema-descriptions.csv) 和 [助手工具](evidence/code-assistant-tools.csv)。这些数字位于序列化 HTTP 之前。完整出站样本见 [07](07-request-composition.md)。没有使用真实渠道或玩家数据。
- **测试线索**。名称指 `src/tests/<名称>.test.ts[x]`，多个名称用斜杠分隔，`~worldbookTools` 指 `src/assistant/worldbook/worldbookTools.test.ts`。列出相邻构造器、调用链或功能的测试，不能据此推定逐字节覆盖。执行结果和断言强度见 [08](08-test-coverage.md)。

## 动态目录实测

[文本目录](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/executors/variableText/catalog.ts#L163-L233) 由 `context.ts:279–280` 调用。E 直接使用 `textVariableCatalog(mode, 'entities', relationship)`。V 的 `sceneTextCatalog` 先按场景筛选，再按索引用预生成的 `oneOf[index]` 替换每个 `valueSchema`。**条目顺序与生成文件顺序必须同时保持**。只比较结构集合无法发现对应关系错位。阶段权限和联系人的专用路径决定目录项，`SELECTED_VARIABLE_DOMAINS` 控制相邻资源选择，选择理由不直接发送。

[场外目录](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/services/validation/commandCatalog.ts#L36-L62) 经 [context.ts:410](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/context.ts#L410) 调用 `commandCatalog('world', historical, allowLetters, allowMoments, allowHarem)`。依次组合四个布尔值，形成 16 种离线输入。这里 `historical` 控制是否纳入历史记录能力，与回顾过去的叙事视角不同。[historyCatalogReason](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/historyCatalog.ts#L8-L12) 即便没有已结案候选，也会因 [场外允许 SaveEvent](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/domain/stageCommands.ts#L16) 返回原因。因此当前主线可达的是含历史组。另八组保留作构造器对照，[助手定义](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/assistant/definitions.ts#L67-L81) 也会关闭历史来判断权限差异。旧 `variables` JSON 项在现行 V 文本入口未见调用。

|构造器与关系|组合编号|文本项或场外命令类型数|目录码点|
|---|---|---:|---:|
|E 后宫|K01、K05|30|29,880|
|E 纯爱|K03、K07|30|31,362|
|V 后宫|K02、K06|91、92|37,948、37,046|
|V 纯爱|K04、K08|90、91|36,518、35,616|
|W 不含历史，直接调用对照|K09–K16|11–16|31,340–34,814|
|W 含历史|K17–K24|12–17|37,502–40,978|

取各构造器返回值按原键序 `JSON.stringify`，计算码点、UTF-8 字节和 SHA-256。结构列在 E/V 计 `entries` 及存在时的 `definitions`，W 计 `schema`。规则列计 `rules` 及存在时的 `worldStateRules`。示例列计 `usageExamples` 或 `commandGuides`。各子项单独序列化，合计未包含所有键、权限和附加资料。递归取字符串型 `description` 得到 17 种不同文本，含三个资产结构插值结果。按真实引用次数记录，未展开 `$ref`。目录还要经过上下文转义和请求 JSON 编码，完整 HTTP 体积另计。

## 额外文字出现的位置

|入口|实际处理与兼容界限|
|---|---|
|[composer.ts:126–151](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/composer.ts#L126-L151)|先处理文学替文或跳过，再处理纯爱、冒险、占位和系统绑定。9 项文学替文与 15 条冒险替文已列入代码索引。逐条命中见 [05](05-adventure-replacements.md)。|
|[composer.ts:207–236](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/composer.ts#L207-L236)|小猫纸条在格式尾部前。确认消息暂存后再追加 assistant、user。长期指令在原生且未用防截断时最后追加。协议层 [protocols.ts:99–103](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/services/ai/protocols.ts#L99-L103) 只在允许确认且末条仍是 assistant 时追加同文。两处同文不能直接推断同次发送两遍。|
|[runtime.ts:70–77](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/services/ai/runtime.ts#L70-L77)、[173–179](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/services/ai/runtime.ts#L173-L179)|W 命令区异常、文本语法异常、E 接触者目标缺失分别追加不同 user 指示。Story 续写改为已收片段 assistant 和 [续写要求](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/domain/storyContinuation.ts#L132-L153) user。一般重发本身不满足这三种候选提示条件。|
|[clockRepair.ts:42–77](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/services/ai/clockRepair.ts#L42-L77)|独立补算只针对普通回合唯一无效时钟字符串等条件。先尝试已有时间结果，再受自动重试开关、剩余预算、参数支持、资料大小等限制。调用时单独构造 149 码点 system 与 user JSON，不能用四阶段常规请求快照代替。|
|[client.ts:527–545](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/services/ai/client.ts#L527-L545)|小猫 2.1.9-3 走原请求脚本，worker 内同名备用工具说明未见此路径选择。2.1.7 使用另一 worker。实验目录中也有正式打包代码。SPreset 的 submit_scene 本地原型另受 DEV 限制。酒馆路径中非 OpenAI 兼容协议的中段 system 会变为带前缀的 user。|
|[sharedContext.ts:35–123](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/sharedContext.ts#L35-L123)|记忆和人物政策随状态投影发送，休眠档案被解构排除。旧 `publicMemory.ts:37` 的 `storyMemoryContext` 有测试调用，主线查到的是 `recallJournal`。情感档案单独投影，纯爱 V 不附 `PURE_LOVE_CONTEXT`。|

## 独立请求和隐性入口

以下为源码调用证据。各功能的独立消息顺序、出站角色及位置见代码索引。主线的四阶段模板、世界书和缓存切分不会自动用于每一种请求。

|请求|正式入口及说明|
|---|---|
|私聊和群聊|[phoneChat.ts:59–90](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/workflows/phoneChat.ts#L59-L90) 先拼私聊规则，再按需加入灵偶、亲密边界和难度。用户 JSON 带收信人视角及历史。[groupChat.ts:177–244](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/workflows/groupChat.ts#L177-L244) 将公开调度和个人回应分开。邀请按受邀人调用，群消息先调度，再按回复结果与上限逐人调用。调度层只额外拼灵偶。|
|小黑书与商城|[blackbook.ts:32–42、94–104](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/workflows/blackbook.ts#L32-L104) 刷新从资源加载，扩写缺失缓存用 291 字符硬编码。两者可附灵偶说明。[systemShop.ts:24–47](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/workflows/systemShop.ts#L24-L47) 为刷新拼系统和货币资料。[辅助模型入口](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/workflows/auxiliaryModelResponse.ts#L32-L42) 分别取 blackbook 和 variables 路由。|
|记忆与伴侣日记|[memoryMaintenance.ts:124–148](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/workflows/memoryMaintenance.ts#L124-L148) 的短转中、中转长、NPC 默认内容分别为 340、308、500 码点。先放可编辑内容，再放非空协议，末条 user 载批次。预览的 `compose(memory)` 不能覆盖这一拼装差异。[日记资料](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/domain/pureLove/diaryContext.ts#L14-L24) 逆序按姓名和别名选择整轮正文，来源回合、作者和关系资料另存于任务上下文。写作时才取 `pureLove.diary` 与 diary 路由。|
|小剧场|[theater.ts:60–114](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/workflows/theater.ts#L60-L114) 创作时冻结背景、规则和选择。原生发送非空 theater.novel。文学分支改为背景、独立任务方向和创作单，再在 [预设装配后](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/presets/theater.ts#L90-L113) 追加交付说明。续写携带已有全文。|
|创角|[creationCompletion.ts:81–116](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/services/ai/creationCompletion.ts#L81-L116) 9 个动作经 story 渠道单独发送。城市动作省略 person。主书放在 foundation，另给的 worldbookContext 用于扫描。职业库与人物样例只有被采用后的字段可能入包。|
|生图|[queue.ts:73–115](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/services/images/queue.ts#L73-L115) 按目标取五种模板。开启转换先发 imagePrompt。居家照模板同时进入转换 system 和 user 原料。此项属于同次组装的条件重复，是否有意强调待确认。[形象锚点提取](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/ui/images/ImageGallery.tsx#L105-L117) 另有独立指令。图片发送见 [protocol.ts:138–240](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/services/images/protocol.ts#L138-L240)，OpenAI 路径可拼 Avoid，SD、NovelAI、Comfy 各用各的参数。|
|其他|[渠道测试](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/ui/settings/AiConnections.tsx#L49-L52) 发送单条 user。模型列表、静态地理目录和知识分片加载属于资料请求。[呼噜呼噜次请求](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/presets/huluhulu/secondary.ts#L8-L34) 由脚本传入消息，非主线固定步骤。|

## 浮生和自定义助手的请求边界

[assistant/prompts.ts:9–53](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/assistant/prompts.ts#L9-L53) 把角色、检索规范、工具规则、首页或存档说明合为一个 system。浮生从三个 TXT 读取身份、人格、语言，分别 578、212、264 码点，再替换操作范围和授权规则。自定义角色使用玩家字段和空值兜底。共用检索与工具层，只有官方角色可进入此处的自主提示分支。

[session.ts:131–141](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/assistant/session.ts#L131-L141) 组合知识、会话、存档、历史、设置、世界书、诊断及写入工具。[execution.ts:166–170](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/assistant/execution.ts#L166-L170) 按存档与委托筛选写入。[task.ts:137–168](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/assistant/task.ts#L137-L168) 重整旧答时排除动作，附既有回执。系统后追加历史问答、可选重整说明和当前问题。工具调用后，文本模式以 assistant 和 user 的 tool_results 继续。原生模式经 [nativeTools.ts:28–38、144–154](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/assistant/nativeTools.ts#L28-L154) 写工具字段与对应协议结果帧。

**离线测量**。按 session 的顺序调用各工具工厂，传入空会话、空设置及占位的作用域和仓库，未执行工具。用 `knowledgeTools` 合并 20 项读取与 8 项操作规格。所有说明合计 2,898 码点，完整规格数组紧凑 JSON 为 **16,611 码点、20,115 字节**。将同一集合交给 `assistantPrompt`，官方助手、存档内、委托措辞下，原生工具 system 为 1,969 码点，文本工具 system 为 18,729 码点。这里固定工具全集以比较提示词分支，绕开会减少可见项的任务选择，仅在本地构造字符串。原生请求仍另带工具定义，不能将上述差值视作整包节省。

**未验证边界**。实际工具子集依任务而定。工具返回的原文、玩家覆盖、外部预设脚本的条件分支及历史恢复路径没有逐分支向真实模型发送。结构等价、模板文本相同和网络请求逐字节一致应分别取证。
