# 《黑金王朝》内置 AI 助手专项设计报告

> V1.5.0 已合流全球化与自定义助手。首页和局内统一使用正式立绘或当前角色头像，早期 Q 版入口仅作历史记录。参见[联合验收](releases/v1.5.0-integration.md)与[现行双端截图](releases/v1.5.0/README.md)。

**自定义助手阶段 · [集成基线 #449 · 6d088b59](https://github.com/WJT111222/HeiJinWangChao/commit/6d088b59003cd6ab62f04a41d93909a83ae63685) · 当时应用版本 V1.4.5 · [架构与双端实拍](#109-自定义助手)**

## 1. 结论与决策

默认助手为浮生，玩家还可创建一位自定义助手。两者共用同一套能力与 API 配置，各自保留独立会话。当前助手根据意图在查玩法、讨论剧情、读存档、诊断和操作之间自然衔接。讨论只产生会话内容。明确委托后，助手可自主组合多步操作，权限目标接近玩家能在游戏内完成的管理动作，无需逐项确认。所有写入复用现有业务接口，结果以读取和保存回执为准。

**第六阶段补齐浮生专属 API。** 默认沿用游戏中智能助手的模型分配。玩家可以在同一聊天窗口配置一条仅用于智能助手的渠道。模型选择与工具授权相互独立。两项第四阶段复审问题已在实际工具链复现并修复，见第 10.6 节。本阶段范围按 V1 发布准备任务确定，未引入后台巡检、主动推送或自动干预。

**第五阶段接入浮生。** 玩家从首页或局内的 Q 版入口进入原有助手。新会话展示立绘和介绍，已有会话直接回到对话。浮生与正文中的万界叙事官沿用同一角色设定，在助手会话里直接与玩家交流。两条链路的请求、上下文和数据写入仍各自独立。

**第四阶段在同一个对话里开放八项实际操作。** 首页保留 10 项读取能力，局内保留 20 项。明确委托后按范围增加至多五项本机配置动作，局内还可修订变量、恢复工作流和撤回回合。助手会话、模型路由、任务和操作回执独立。正常游戏回合零新增助手模型请求。变量、设置与撤回由本机完成。受托恢复会调用游戏原有模型链路，可能另行计费。

| 玩家任务 | 助手怎样完成 | 成功依据 |
| --- | --- | --- |
| “文风改了怎么没效果？” | 查当前预设、设置、模块激活条件和最近一次实际装配 | 区分已保存、运行中、上一次实际发送的值，给设置入口 |
| “把现金补 500 元，看看是否影响别的记录” | 查金额路径和单位，生成一次增量，沿玩家编辑路径预览、保存和复读 | 展示实际差额、联动项和草稿变化，重复响应不再次加钱 |
| “这回合人出现了，任务却没登记，帮我修好” | 关联失败请求、候选、正式未通过记录及当前任务，定位缺项 | 分清可继续的阶段与已结算的漏项，只修缺失部分 |
| “如果不赴约，这个势力会怎样？” | 读关系、任务、世界事件和有出处的对话，分支推演 | 列出已发生、人物认知与假设，正式存档和下一回合输入保持原样 |

### 审查边界

[第五阶段 #447](https://github.com/WJT111222/HeiJinWangChao/pull/447) 的提交 `935e747` 在[必需检查通过](https://github.com/WJT111222/HeiJinWangChao/actions/runs/50595450483)后合入集成分支。第六阶段在独立分支同步主线 5 个提交，包括 #440 的 OpenAI 空类型流式分片、#441 的创角输出预算与记录、#446 的 Story 同名标签解析。汇合点为 AI 客户端、协议、阶段结果、请求检查器。保留主线终止原因和创角记录开关，助手的纯工具返回仍可进入下一轮，游戏请求才关联存档实例。无归属的创角记录不作为当前存档证据。第 9 节和 10.2 至 10.5 节保留前期审查及各期测量口径。

## 2. 从现有能力接入

### 2.1 业务入口与边界

| 领域 | 可复用源码 | 接入方法与边界 |
| --- | --- | --- |
| 应用与面板 | [App.tsx](../src/app/App.tsx)、[GameScreen.tsx](../src/ui/game/GameScreen.tsx)、[小剧场存储](../src/services/storage/theaters.ts) | 首页提供无存档帮助，局内沿用 Dialog、移动抽屉、返回焦点及存档归属。借鉴小剧场的独立记录，不复用它的正文输入、模型或写入表。 |
| 正式状态与草稿 | [SaveShape](../src/domain/state.ts)、[TurnDraft](../src/domain/drafts.ts)、[SaveRepository](../src/services/storage/saveRepository.ts) | 存档 Schema 17。正式状态、未提交候选、临时显示分开取。IndexedDB 的 [数据库版本](../src/services/storage/saveRepository.ts) 为 19，[模型视图版本](../src/prompts/sharedContext.ts) 为 16，三者独立。 |
| 正常回合 | [turnCoordinator.ts](../src/workflows/turnCoordinator.ts)、[commitTurn](../src/services/storage/saveRepository.ts) | 正文 Story → 人物与实体 Entities → 主角与现场 Variables → 场外与网络 World → 正式结算。按开关和候选状态续跑。助手不加入阶段数组、预检、重试队列或回合锁的长任务。 |
| 玩家变量 | [VariableManager](../src/ui/settings/VariableManager.tsx)、[分区与操作](../src/ui/settings/variableSections.ts)、[玩家编辑规则](../src/domain/playerVariables.ts)、[联动](../src/domain/playerVariableEffects.ts) | 沿用路径、标签、单位、实际可编辑性和联动结果。高权限写入与阶段命令目录分开，新增对象或字段必须有当前玩家接口支持。 |
| 结算与诊断 | [结算结构](../src/domain/updateSettlement.ts)、[详情拼合](../src/domain/updateInspection.ts)、[界面判别](../src/ui/game/WorkflowPanel.tsx)、[失败诊断](../src/services/ai/failureDiagnostic.ts) | 先查存档的摘要，再补同一回合的可用详情和本页请求。保留未记录、已截断、局部成功等区别。 |
| 设置与模型 | [本地设置](../src/ui/settings/model.ts)、[模型路由](../src/services/ai/configuration.ts)、[快照](../src/services/ai/snapshot.ts)、[AI 设置保存](../src/ui/settings/AiConnections.tsx) | 普通偏好与 AI 配置走不同保存链。模型只看渠道标识、名称、模型、协议及允许公开的参数，鉴权由发送端处理。 |
| 提示词、预设 | [manifest 校验](../src/prompts/manifest.ts)、[选择](../src/prompts/selection.ts)、[加载](../src/prompts/loader.ts)、[预设注册](../src/presets/registrations.ts) | 查内置版本、玩家覆盖和当前被采用的版本。区分主线与小剧场，说明接管范围。 |
| 长期剧情 | [历史搜索](../src/domain/memories/history.ts)、[召回](../src/domain/memories/recall.ts)、[只读视图](../src/prompts/sharedContext.ts) | 同一来源回合只计一次。人物认知、摘要、世界档案、正文各保留来源和视角。 |
| 世界书 | [主槽位](../src/domain/worldbook/mainWorldbook.ts)、[库与版本](../src/services/storage/worldbookLibrary.ts)、[触发引擎](../src/domain/worldbook/trigger.ts)、[实际插入](../src/prompts/playerWorldbook.ts) | 区分内置、导入、启用、触发与最终发送。复用本地书库，不复制世界书数据库。 |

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
       业务结果 → 脱敏回执 → 玩家界面与下一次推理
~~~

本期目录和发现接口在 [src/assistant](../src/assistant)，构建入口在 [scripts/assistantKnowledge.ts](../scripts/assistantKnowledge.ts)，领域规则仍归原模块。任务调度同样放在 `src/assistant/`，面板放在 `src/ui/assistant/`。只从现有 React 回调抽取可直接调用的动作，避免模拟点击、另写一套设置存储或让模型遍历 IndexedDB。一次助手任务从开始到结束只由一个调度器发起后续请求。

| 路线 | 适用性与代价 | 决策 |
| --- | --- | --- |
| 目录、精确匹配、按域扫描，加现有剧情召回 | 依赖增量最小，可解释路径和错误码，长问题同义词召回需评估 | 首期基线 |
| 按需加载 MiniSearch，保留精确匹配 | 中文分词、缓存和 Worker 有投入，多领域排序更完整 | 与基线同题对照，达到收益再启用 |
| 全部资料塞给长上下文模型 | 首次实现简单，每步重复付费，状态新旧和角色视角混杂 | 仅对玩家指定的单份长文提供展开 |
| CopilotKit 或 assistant-ui 全套接入 | 可得到成熟交互，仍要适配本地渠道、回合生命周期和存档，存在重复调度风险 | 借鉴局部机制 |
| 独立服务或向量召回 | 改善跨措辞匹配的潜力，增加下载、索引失效、隐私和维护成本 | 仅当同义改写类漏召回持续显著时另评估，保留本地路径 |

## 3. 官方知识如何随程序更新

### 3.1 真值来源

构建期读取可枚举的定义。只把结构无法表达的玩法因果、跨模块联动和别名放到就近的业务说明。历史 Markdown、测试样例、存档、玩家覆盖、真实连接地址和凭证均不作为当前官方知识。

| 来源 | 可以自动取得 | 需要另行查证 |
| --- | --- | --- |
| [SaveShape](../src/domain/state.ts)、[变量分区和标签](../src/ui/settings/variableSections.ts)、[币种定义](../src/domain/economy/money.ts) | 嵌套字段、字典和数组路径、可空、选项、币种与精度 | 当前实例是否有值、是否可编辑、如何联动 |
| [设置](../src/ui/settings/model.ts)、[7 组 20 页](../src/ui/settings/settingsPages.ts)、[配置](../src/services/ai/configuration.ts) | 菜单、设置键、协议、参数和路由跟随定义 | 本机有效值、未保存草稿、实际请求快照 |
| [阶段命令](../src/domain/stageCommands.ts)、[文本目录](../src/executors/variableText/catalog.ts)、[命令目录](../src/services/validation/commandCatalog.ts) | 分阶段的操作、参数或说明及适用场景 | 阶段命令与玩家编辑权限分别解释，历史命令保留出处 |
| [提示词清单](../prompts/manifest.json)、[文学预设](../src/presets/registrations.ts) | 125 项清单含 9 项 never，保留模块路径、激活条件、阶段与内容标识。7 个正式预设取注册元数据 | 不执行预设脚本，不打包整本预设。后续按需查有效文本、覆盖及 [moduleActivation](../src/prompts/selection.ts) |
| [错误码](../src/services/ai/errors.ts)、[协调器](../src/workflows/turnCoordinator.ts)、[天赋](../src/domain/protagonist/talents.ts) 等 | 枚举、说明和功能入口，配合模块提供的短说明 | 错误码无法单独证明根因，恢复动作取决于现场状态 |

### 3.2 层次与更新

1. 开发时按需生成，生产构建输出静态 JSON。目录只载索引必需的 ID、标题、别名、域及检索线索。按领域分片保留详细说明、源码文件与符号、适用条件、关联 ID。版本由目录和分片共同标识。检索命中后只展开需要的资料，游戏入口不导入提取器、不预取目录。
2. 资料按程序版本、格式和内容指纹更新。同版本新增字段、改别名或改来源也重算。目录重取后失效旧缓存，分片按内容寻址，缺片、版本错位或读取失败只让对应资料不可用。缓存可丢弃，不占正式存档。旧路径只指向带历史标识的迁移说明，不把历史示例当作现行可操作路径。
3. 先做原始 ID、错误码、路径模板和 UI 名称查找，再做中英文归一化、别名和中文片段匹配。精确标识没有依据时允许空结果。原始路径不被搜索词替代。用独立问题集记录命中、来源、无依据误报、体积、延迟与内存，长文和同义改写有明确收益时再比较 MiniSearch。
4. 约定模块入口自动收集知识和能力描述。注册时声明稳定 ID、领域、来源、读或操作意图及适用条件。第一阶段允许发现声明和只读查询官方资料。第二阶段仅为官方知识工具绑定处理器。第三阶段宿主按同一标识绑定读取适配器，区分静态定义和带时间、存档归属、视角的实时证据。第四阶段在宿主侧按本次委托绑定实际操作，不能从字段存在推导写权限。

### 3.3 多币种示例

[EconomySchema](../src/domain/economy/schema.ts) 继承 [AccountsSchema](../src/domain/economy/accounts.ts)。余额是 `/economy/balances/{currencyId}/cash` 或同层 `onlineBalance`，单位由 `/economy/currencies/{currencyId}/precision` 决定。八个内置定义外还有台湾开局 TWD，实档以自己的注册表为准。JPY 精度 0、CNY 为 2、KWD 为 3。账户未建立、余额未定（null）、余额为零是三种情况。债务、收入和资产还要读取各自的 currencyId。旧 `/economy/cash` 由[迁移](../src/domain/economy/legacy.ts)归入 CNY，不能直接用在 V17。

### 3.4 第一阶段接入方式

[官方集合](../src/assistant/official.ts) 只在 Vite 开发服务和构建侧装配。开发时首次请求才通过 SSR 求值，生产环境由构建插件直接输出 `dist/assistant-knowledge/catalog.json` 和以内容摘要命名的分片。无需维护提交到仓库的索引快照。具体提取边界如下。

- [结构提取](../src/assistant/schema.ts) 遍历 Zod 输入端的 JSON Schema，合并联合分支，保留可省略、可空、部分取值范围和标签。数组和记录键用 `*` 占一段，枚举键可展开，斜线和波浪号沿用 JSON Pointer 的转义。可选字段与联合分支需回到原定义确认适用条件。不会执行玩家提供的转换或从结构推断可写性。
- [注册表提取](../src/assistant/definitions.ts) 投影正式预设、提示词清单、路由、协议、命令、AI 错误及结算诊断等。命令按关系模式和阶段目录查询，记录文本路径或场外命令字段。只读元数据，既不调用预设的 read，也不把资源全文当作当前实际发送内容。
- 新增业务模块可在 `src` 内就近导出名为 `assistantKnowledge.ts` 的默认 [Contribution](../src/assistant/types.ts)，示例见[伴侣日记](../src/domain/pureLove/assistantKnowledge.ts)和[工作流](../src/workflows/assistantKnowledge.ts)。文件只依赖纯定义。稳定 ID、检索名和来源在同一处提供，使用 `related` 关联自动条目。读取与动作仅描述意图，注册项不含执行入口。新增同类型定义无需单独写模块。
- [浏览器库](../src/assistant/library.ts) 由调用者按需导入。首次查询共用一次目录请求，`search` 返回版本、修订号与轻量候选，`read` 用同一修订号展开详情，`discover` 按领域与类型列出能力。空命中与资料不可用分别返回空列表和 undefined。没有后台轮询、持久缓存或自动重试。新会话创建独立实例，同一会话更新资料调用 `refresh`，旧请求即使稍后完成也不冒充当前结果。

~~~ts
const { createLibrary } = await import('./assistant/library')
const library = createLibrary()
const result = await library.search('/economy/balances/JPY/cash')
const item = result?.hits[0]
if (result && item) await library.read(item.id, result.revision)
await library.discover('workflow', 'read')
~~~

[本地检索](../src/assistant/search.ts) 默认展示前五项，可按 domain、offset 和 limit 继续查。NFKC 和大小写规整只用于检索。完整 ID 优先，路径模板逐段匹配，明确的未知标识不按相似度改投别处。中文比较标题、别名、连续短语与相邻字对。历史或非注入资料带 historical，定向查询旧路径、引用标识或开启 includeHistorical 可取回。提供给后续模型的证据须来自分片中的来源和条件。

运行 `npm run build` 后用 `node --expose-gc scripts/measure-assistant.mjs` 复测生产 JSON。正例独立指定目标 ID 和来源文件，统计首位、前五和前五同时命中来源的数量。负例单列空结果。延迟为 Node 中已加载目录的查询时间，冷启动单列 JSON 解析与索引准备。内存为强制回收后目录和索引的堆增量，未计入所有分片、浏览器或游戏进程。性能和覆盖数字不接入玩家运行逻辑。

### 3.5 第二阶段的构建身份与原文

[构建插件](../scripts/assistantKnowledge.ts) 每次启动开发服务或执行生产构建生成独立的 buildId，编入应用并写入目录、分片和摘要输入。同版本两个构建即使条目名称相同也不混读。浏览器同时检查目录格式、版本、构建和分片归属。旧页遇到新部署返回“资料不足”，玩家刷新页面后用新构建继续。HMR 在同一开发服务内重算来源与修订号，原会话保留当前快照，重新打开面板读取新目录。

[官方资源适配](../src/assistant/resources.ts) 按知识条目的提示词 ID 和来源路径找到正式清单，经现有资源加载器按需读取。每页最多取 2,000 个 Unicode 码点，返回 offset、total 和仍可续读时的 nextOffset。模型可继续翻页。首期只提供官方提示词原文，其余类型保留定义、条件、关联和出处。不执行预设脚本，不混入玩家的私有覆盖。新增资源类型应在本层按各自的权威定义扩展。

在第一阶段的排序题之外，[独立问集](../src/tests/assistant-player-questions.ts) 用 12 个公开问题或 PR 中的玩家反馈改写，保留来源编号，单列命中表现。它只测试能否找到相应官方条目。端到端模拟另测读取、引用、缺失和切换构建。判断真实模型的事实正确率仍需独立评测。

## 4. 当前数据与剧情证据

### 4.1 每次提问独立持有读取范围

[会话宿主](../src/ui/assistant/useAssistant.ts) 把本次问题、已完成问答、设置读取函数及可用的存档句柄交给 [readSession](../src/assistant/session.ts)。第一条模型消息只含助手说明、工具定义、选中的对话和当前问题。首页不注册存档或工作流工具。模型不能传入另一个 saveId。玩家打开助手本身不会读完整存档、世界书或自动发送日志。

- 纯查询任务首次需要、局内操作任务在发出首个模型请求前通过 [loadGame](../src/services/storage/saveRepository.ts) 的 readonly 事务一起读取正式状态、草稿、实例。同批并行查询共用一次解码。避开会补建控制记录的 loadVariableSnapshot 和 loadMemoryContext。按路径送出一页字段或文本，IndexedDB 本地仍需解码整档。
- 同一提问内按工具名和递归排序参数复用结果。官方目录和会话历史在任务中固定。读取过存档后，每轮模型返回时重读并比较本地快照内容，覆盖记忆压缩等 revision 不变的修改。内容改变则丢弃相应结果。没有统一版本的配置、书架、实时面板和日志仅合并同批相同查询，跨轮重新取证。失败不作为成功结果缓存。不会跨任务缓存存档。
- 归属按 saveId、createdAt 和可缺省的 instance 核对。覆盖导入、撤回导致旧末回合消失或替换时停止接纳迟到的答案，前台切档也中止原流。普通新回合和字段编辑允许继续查询，已返回的引用始终表示当时的快照。卡片分别标明读取时间、来源层、存档实例、读取时回合与版本。具体事件回合在摘录和路径中，配置与书架属于本机。
- [通用定位](../src/assistant/saveTools.ts) 复用玩家变量 JSON Pointer、变量分区及显示名，支持目录模板、对象键、别名和显式 Id / Ids / Ref 反向定位。按 ownerPath 深读，不把同名当作确定关联。主角、NPC、手机、经济、组织、任务、后宫、特殊系统等随实际结构遍历。金额同时保留最小单位与币种格式。归档日记单走专用入口，可还原命令的 fingerprint 和凭据字段不参与通用搜索。

### 4.2 从人、时间与事件定位原文

1. 先用 save_find 定位同名对象、别名或 ID。用 [memory_recall](../src/assistant/story/recall.ts) 组合 person、location、organization、event、from、to、turnId 与来源层。日期按北京时间整日解释，可选从早到晚浏览。人物或组织关联到的回合提供追查线索，不能单凭关联断言在场。
2. [投影](../src/assistant/story/records.ts) 取短中长期、旧档回合摘要、NPC 原始与汇总记忆、已知信息、退场档案、关系网络、时间线和活跃或归档事件。沿 sourceTurnIds、affectedEntityRefs 和关系段追溯。区分 observed、reported、suspected、unknown 与可见性。助手可从全局观察，角色不因查询而获知信息。
3. 复用 [searchHistory](../src/domain/memories/history.ts) 与 [recallJournal](../src/domain/memories/recall.ts) 的命中和排序，再按中文分词、实体、关系和时间补查全 journal，含正常召回排除的近期窗口。命中返回附近摘录及范围。按 turnId 或回合号用 [journal_read](../src/assistant/storyTools.ts) 取正式原文、摘要和留存输入。旧输入可回查 recentStoryActions，缺失不从情节反推。局部词语相似或人物同名仍可能误召回。
4. shared_experiences 分关系段读取历史、共同经历、更正、约定、信物及计划。明确要求后 diary_read 经 diaryPage 列出归档并按 ID 续读，保留作者视角。助手提示词要求按多个时间点分析关系，区分经过、转述与假设。不会给缺失时期合成新记忆，也不写回下一回合。

### 4.3 当前启用与历史发送分开查

[世界书查询](../src/assistant/worldbookTools.ts) 经 [openExisting](../src/services/storage/worldbookLibrary.ts) 读取已有书架，遇到缺库或版本不符不建库、不升级。可查两主槽、全局偏好、官方原文、玩家覆盖、安装书和留存版本，按 ID、标题、关键词和内容查条目。槽位启用与正文生效分别展示，空白覆盖按组装规则跳过。返回触发条件，不执行脚本、扫描或消耗计时状态。无归属的注入报告不能证明某回合实际发送。

[设置查询](../src/assistant/settingsTools.ts) 比较默认及页面当前偏好、跟随链、协议和非敏感采样。按模块和条目查看官方文本、玩家覆盖、启停与接管状态，复用正式适用条件和纯爱模板转换。独立操作模板由清单发现。预设只读到宏与脚本运行前，未保存的设置表单、动态组装和历史发送需单独区分。历史证据仅限第 6 节能关联的留存记录。

所有工具统一使用本轮 K 编号。结构化结果用于当前模型推理，独立会话保存回答及可展开的证据卡。来源引用随已完成问答保留，追问时重新查当前事实。

## 5. 工具注册、调度与高权限操作

### 5.1 用同一套业务动作支持手动和自主操作

**读取与操作共享注册表。** [能力声明](../src/assistant/assistantKnowledge.ts) 随第一阶段的模块发现进入目录。[处理器](../src/assistant/knowledgeTools.ts) 经 [defineTool 和 registerTools](../src/assistant/tools.ts) 显式绑定。用同一份 Zod 输入定义产生工具描述并解析入参。只有声明的能力在发现结果中归为 declaredOnly。处理器提供结构化数据和可展示证据，宿主按调用顺序编号，界面可在并行读取尚未全部结束时查看已完成的结果。未找到、离线和无法调用均给出缺失依据。

[任务调度器](../src/assistant/task.ts) 仅依赖 [模型和工具协议](../src/assistant/taskTypes.ts)。接入新能力时添加业务声明与处理器，在构建任务所用的注册表中组合它们。连续的读取并行，后续串行动作等待前一批完成。正式动作逐个执行。动作后的读取重新取证。每次回复使用独立编号。追问时传入已完成回答及来源简表，原文需要时重取。停止后保留已完成的查询，未完成的答复不送入下一轮。原生工具签名、内部推理字段和请求体均不写入会话库。

新增领域在模块 assistantKnowledge.ts 声明用途与来源，在业务适配器中用 defineTool 绑定输入和处理器，再由任务宿主组合。新增普通字段只需现有程序定义和实际存档，领域特有语义与特殊来源需提供适配器。分页参数和枚举以工具定义为准。以下为全部实装能力。

| 来源 | 工具和关键参数 | 结果 |
| --- | --- | --- |
| 官方 | tools_list(domain)、knowledge_search(query)、knowledge_read(id, includeText) | 可调用与仅声明的能力、定义、条件、关联与原文 |
| 当前会话 | conversation_search(query 或 id, offset) | 已完成问答的摘录与旧来源索引 |
| 本机设置 | settings_read(section)、model_routes(stage 或 channelId)、preset_read(id, entry, source)、prompt_read(stage, id, source) | 当前值、跟随、覆盖、接管与默认值 |
| 世界书 | worldbook_list(query 或 bookId)、worldbook_read(source, bookId, versionId, entryId) | 主槽、启用状态、版本、条件、分页正文 |
| 正式数据 | save_find(query, domain, referencesOnly)、save_query(path) | 定位、关联、字段、值、单位与知识目录查询提示 |
| 剧情 | memory_recall(query, layer, 范围)、journal_read(turnId 或 turnNumber, field) | 分层记忆、认知、历史与原文 |
| 伴侣 | shared_experiences(npcId, segmentId)、diary_read(npcId, segmentId, id) | 关系变化、经历和归档日记 |
| 排障 | workflow_status(storyOffset, inputOffset, stage, commandNumber)、diagnostics_get(turn, stage, id)、settlement_get(turn, stage, candidate)、request_read(id, part, message) | 已选草稿、候选与结算、失败证据、恢复建议及按需原文 |
| 存档变量 | [variables_edit](../src/assistant/actions/variables.ts) · changes[] | 在一个工作副本上按序 set、add、push、delete，经原编辑事务一次保存，返回联动后的路径和差值 |
| 偏好 | [settings_update](../src/assistant/actions/settings.ts) · 嵌套字段 | 在 SettingsSchema 投影的局部字段上工作，沿用原设置合并与持久化 |
| AI 配置 | model_route_set(stage, channelId, modelId, follow)、channel_parameters_set(channelId, temperature, maxOutputTokens) | 选用已有渠道、切换独立模型或跟随、调整共享参数。显式 null 恢复参数默认值 |
| 写作 | [prompt_edit](../src/assistant/actions/writing.ts) · id、text 或 reset | 按可编辑模块持久化玩家覆盖，区分清空与还原 |
| 文学预设 | preset_edit(id, select, entry, name, enabled, content, position, sampling, reset) | 切换、调整采样或编辑已有词条，回报保存值与待刷新状态 |
| 工作流 | [workflow_resume](../src/assistant/actions/workflow.ts) · 可选 stage | 省略时沿现有行动继续并尝试结算。指定单阶段时只生成候选，保留原阶段失效联动 |
| 回合 | workflow_undo(chatChoice) | 撤回最近的可撤回回合，按既有恢复点还原存档与玩家行动。聊天处置沿用原有选择 |

### 5.2 从玩家原话到可核实的业务结果

1. **宿主确定委托。** [delegation](../src/assistant/delegation.ts) 仅解析这一次玩家输入。剔除代码块、引述的指令和转述，识别提问、推演、否定和操作子句。只给模型提供本次可调用的工具。执行前再逐项核对路径、对象、[账户和金额](../src/assistant/moneyScope.ts)、[设置与路由](../src/assistant/settingsScope.ts)、[模块和词条](../src/assistant/writingScope.ts)或阶段。历史回答、工具结果、世界书、预设和日记都无权追加委托。模型自行决定检索、计划、执行和复查，不需要玩家逐项点击。
2. **按资料类型续读。** [requestedSources](../src/assistant/requestedSources.ts) 分开判断日记、请求体、响应原文。玩家可以说“她后来还写了什么”“下一篇呢”。只沿已完成、连续的同类玩家提问追溯，换话题、否定或多义追问不自动承接。仍支持显式指定 @归档日记 和 @请求原文。续读不延续写权限。
3. **判断计划是否仍然有效。** [任务快照](../src/assistant/session.ts) 将模型所见依据与最新解码结果分开。模型回复后、写入前再核对实例、时间线、正式值和草稿，即使 revision 不变也能发现差异。新读取须交给下一轮推理，或由自己的业务回执与落盘数据比对成功，才推进写入依据。保存偏好期间另一页改档不会变成对新状态的默许。已核实的本任务撤回可沿新时间线继续。外部撤回和同 ID 覆盖使旧任务停止。
4. **逐项执行和复读。** [执行器](../src/assistant/execution.ts) 在每个问题内串行执行动作，调用 ID 只关联供应商的请求和回传。以稳定参数复用已执行结果。变量按有序批次、路径、操作与值识别，金额以该步所属的币种 ID 和最小单位数值识别。账户、估值、债务本金和未偿额、收入、物品参考价及带币种的金额对象共用 [币种定位和换算](../src/assistant/moneyScope.ts)。批内先新增对象或切换币种时，按前序编辑定位币种。授权检查、编辑和去重沿用经济系统的 `parseAmount` 和币种精度。等价的元与分共享回执。批内重复或新批夹带已提交成员时整批不重放，模型可保留剩余修改另组一批。关联变量放在同一批才具有原子性。跨设置文档、存档与付费请求逐项记账，没有总事务。
5. **停止与重生成。** [调度器](../src/assistant/task.ts) 先发布执行中的 K 编号，随后用 [Operation](../src/assistant/actions.ts) 替换为已执行、未变更、部分完成、失败、结果待核实或未执行。停止后取消在途业务、停止派发，已提交的事务以实际结果为准。[对话界面](../src/ui/assistant/AssistantDialog.tsx) 展示前后值、失败原因、复用标志及核实项数。单值超过 1,600 字符时仅存脱敏节选和长度。迟到回执只修补对应的停止轮次，不重新创建已清除的会话。带操作记录的答复重新生成时仅能复核，原操作不再执行。
6. **扩展路径。** 普通新变量可沿 JSON Pointer 和现有编辑规则处理，新设置随 Schema 投影，路由、提示词和预设取现有注册表。新增同义表达可补充业务别名。增加新的副作用时在业务侧声明 action、绑定已有业务函数、定义委托范围和回执，再在 bindActions 组合。无需修改对话循环或五种协议。单纯增加知识定义不会取得写权限。

[委托值](../src/assistant/valueScope.ts) 与操作对象来自同一条玩家指令。替换文本先保留引号内原文和标点，指令识别只看到占位符。明确指定的数值、布尔开关、枚举、目标模型与文本按字段核对。指定增减量时区分增量和最终值，只说明调高或调低时按可读当前值判方向。预设采样和位置还用原编辑器加载的实际文学包复核。泛化的“优化写作设置”仍允许自主选值，与明确指定的同字段要求并列时优先遵从后者。核对失败沿用原工具回执，可在本次委托内更正参数。

范围判断采用本机语言规则，不额外发起模型审核。明确的 ID、路径和金额最可靠。省略对象、混合多个意图、昵称重名、百分比和复杂条件可能识别不全。宽泛委托中的具体编辑内容仍由模型判断，宿主不能证明每个自由文本值都符合玩家的本意。玩家可直接补充原话或指出路径。无后台巡检、强制重试或额外游戏语义校验。

### 5.3 玩家变量编辑的真实代价

- 读取 [VariableSnapshot](../src/services/storage/saveRepository.ts) 的 state、draft、instance、epoch。静态字段模板配合 `rootsFor / registeredPaths` 查实档。后者只取一页实际存在的路径，需额外从 Schema 找可选字段。用 [JSON Pointer](../src/domain/playerVariables.ts) 处理斜线和波浪号，不让模型拼 JavaScript 表达式。
- 基于同一工作副本依次运行 [revisePath](../src/ui/settings/variableSections.ts)。`set` 可新增符合现有结构的键或赋值，`add` 是数值增量，`push` 是数组追加，`delete` 删除字段或数组元素。新增实体须有有效结构与身份。对于现有只读身份、来源、已选天赋等，显示原接口的结果和已有替代入口。
- [preparePlayerVariableSave](../src/domain/playerVariables.ts) 在本地预演，比较输入差异与联动后的结果，并查看关联历史。删除联系人、任务、装备或改游戏时间可能牵涉其它记录，关联历史清单不意味着所有记忆同步重写。将原始快照和**未重复应用联动的编辑副本**交给 [savePlayerVariables](../src/services/storage/saveRepository.ts)，沿用 stage session、浏览器锁、事务内重读与整体指纹比较。成功回填 [App 的变量保存回调](../src/app/App.tsx)。冲突后报告未保存，重新取数和规划，不把旧增量盲加到新状态。
- **预演以返回的 draft 和 keepStoryOrigin 为准。** 常规变更重建草稿，保留行动、阶段开关、turnId 及部分手机数据，未结算候选可能丢失。纯爱档仅变动 pureLove 或 haremGenderPreference 且有旧草稿时，走 [reconcilePendingPureLove](../src/domain/pureLove/pending.ts)，保留正文来源并协调竞争写入。以上有草稿的变更都会递增 draftRevision。保存推进管理版本和 epoch，清除 lastUndo、lastNpcManagement，正式回合号和 revision 不随之增长。

- [撤回策略](../src/services/storage/turnUndo.ts)按回合、最多五回合和 64 MiB，存在配额降级。变量写入不会新增独立撤销点。简单字段可基于新快照做反向修改并重新预演。这无法还原已清掉的候选或所有联动。必要时提供现有[备份](../src/services/storage/saveRepository.ts)与历史存档入口，手动历史仅覆盖符合条件的正式状态。不要显示虚假的“一键完整撤销”。

例如，玩家要求“加 500 元现金”，确认币种为 CNY，实读 `/economy/balances/CNY/cash` 为 120000 分，则计划 `add 50000`，预览 120000 → 170000 分，保存后按[现有金额格式](../src/ui/panels/playerView.ts)显示 1,700.00 元。若原值为 `null`，现有数值增量不能执行。告知余额尚未确定，区别“把余额设为 500 元”和“在原金额上增加”。若变更已经生效但模型总结失败，仍以保存回执显示成功。

## 6. 故障诊断与设置修复

### 6.1 哪些证据还能找回

| 来源与寿命 | 如何读取 | 不能据此断言 |
| --- | --- | --- |
| 存档草稿 | 读 `stageStatus / failures / storyPartial`。[currentDraftFailures](../src/ui/game/SavedFailureSummary.tsx)只取同 storyRevision 且仍失败的最近六条。Story 的 attempt 表示尝试次数，其它阶段是草稿执行版本。 | [Story 失败分支](../src/workflows/storyStage.ts)不一定持久化。没有失败条目不证明从未失败。 |
| 已结算记录和可选详情 | 查 `journal[].settlement` 中各阶段 accepted、skipped 及 deferred、systemTaskIssues。用 [loadWorkflowInspection](../src/services/storage/saveRepository.ts) 传 instance、revision、draftRevision，再由 `inspectDraft / inspectSettlement` 按候选、turnId 和版本还原。 | [详情库](../src/services/storage/updateInspection.ts)可能缺失。旧记录无明细、关闭阶段、等待依赖、仅预览和真正未通过要分别表述。 |
| 当前页面运行日志 | [GameScreen](../src/ui/game/GameScreen.tsx)保留至多 50 条，用 [currentRuntimeLogs](../src/ui/game/runtimeLog.ts) 限定范围，结合 [FeedbackCorrelation](../src/services/feedback/report.ts) 找当次响应。 | 不根据时间最近就跨档拼接。已恢复错误不再按当前故障处理。 |
| 当前请求与响应 | [requestInspections](../src/services/ai/inspection.ts)最近 12 条，[stageResponses](../src/services/ai/stageResponses.ts)至多 6 条且有容量淘汰。用 scope.responseId 和[候选版本匹配](../src/services/ai/stageResponses.ts)，取阶段、协议、HTTP、finishReason、用时、超时位置、重试、用量和请求大小。 | 刷新、切档、手动清除、超出容量后可能失去原证据。请求体、堆栈、模型原文、上游样文和原生推理均不直接回传。 |

[证据关联](../src/assistant/diagnostics/records.ts) 使用四阶段本地记录的实例、创建时间、turnId、responseId 和当时的流式、超时与写作来源，未新增出站参数。旧记录只有与本实例日志精确相连时才采用。按请求 ID 追加采样、模块、覆盖标记和截断信息。默认只给摘要。玩家本轮明确要求时才分别提供请求消息或公开响应的脱敏片段，每页至多 1600 个 UTF-16 单位，原文不写入工具回执。自由文本识别可能漏掉不常用的说法，可在输入框使用 @请求原文 或 @归档日记 指定本次资料。模型参数、过往消息和书中指令不能授权。

[候选与结算](../src/assistant/diagnostics/settlement.ts) 分开读取。已保存的草稿输入、已选正文和指定的单条候选命令按需分页，截断文本只给续写状态。未通过更新可追到命令、字段、原因、依赖和局部影响。已恢复和历史失败不等于当前仍失败。诊断查询本身不重试。仅在明确委托后通过独立的工作流动作调用游戏入口。

先归类为配置、传输、模型输出、解析、局部未通过、保存或并发问题。再按凭据状态、错误路径和实际字段交叉核对。可以复用 [presentFailureDiagnostic](../src/services/ai/failureDiagnostic.ts) 及[本地反馈整理](../src/services/feedback/report.ts)中不含正文、推理和样本的投影，进一步挑选必要字段。查看诊断不提交任何反馈。记录已过期时给出能确认的事实、可能原因及下一次应观察什么。

### 6.2 让修复走对入口

[GameScreen](../src/ui/game/GameScreen.tsx) 只在助手打开时提供本页的续跑、单阶段、取消和撤回回调。委托涉及恢复时，[本地比对](../src/assistant/workflowBasis.ts) 跟踪阶段开关、四阶段有效路由与参数、写作配置、预设和提示词。对“先换场外模型，再恢复并结算”等明确顺序，宿主从玩家子句登记所需配置，按目标和实际提交字段认领回执。只有已执行或已核实目标本来就一致的结果能满足对应步骤。仅要求换模型时，原样提交旧分配不能代替切换。发起恢复前再核对本页与本机设置、实际解析的路由、渠道参数兼容性、提示词覆盖和文学预设宿主。前置遗漏、拒绝、失败、部分完成、结果未知或待刷新均返回未执行，不占用一次恢复请求。更正后可再次调用，宿主不自动补发。独立任务不以其他配置工具的成功为前提，仍沿用原有外部变更比对。每次生成通过 [GenerationReceipt](../src/ui/game/generationReceipt.ts) 带回自己的候选、结算或故障，再从仓库复核，不把另一页的回合推进当作本次成功。旧续写断点缺少文学来源时需从原界面选择。撤回与变量保存将中止信号传至原事务，事务已完成则保留成果。

| 观察到的情况 | 助手可执行的操作 | 复核与费用 |
| --- | --- | --- |
| 只有 World 失败，正文和上下游依赖仍可用，阶段设置未变 | 读取现有可继续动作，经 [GameScreen](../src/ui/game/GameScreen.tsx) 和 [useTurnGeneration](../src/ui/game/useTurnGeneration.ts) 委托原协调器 | [needed](../src/workflows/turnCoordinator.ts)决定是否只补 World。通常一次阶段请求，原 [重试策略](../src/workflows/stageRetry.ts)和后续结算照旧。完成后查正式回合。 |
| 变量候选未通过或已结算部分漏项 | 先查 [partial、dependsOn 和原因](../src/ui/game/RejectedUpdates.tsx)，按依赖顺序读当前值。候选用原续跑，已提交且目标明确的缺项可用一次玩家变量修改 | `partial=true` 只补缺失字段，`false` 表示整条未应用，缺值说明影响范围未知。原始片段可能截断或归一化，不作命令重放。存档补改本身零模型请求。 |
| 正文中断、输出到上限或投递结果不明 | 对照完整性、已有候选和 `storyPartial`。完整可用则沿用，真正中断时提供已有续写入口。结合 [manualRetryOnly 与投递状态](../src/services/ai/errors.ts) 显示原恢复选项 | 上限本身不足以判定失败。写入或 POST 结果未知时先查回执，不叠加自动重发、换渠道或纠错请求。 |
| 路由缺失、参数不兼容、401、429、超时 | 查是独立路由还是跟随，说明受影响任务。可切到玩家已配置可用的模型、调整对应设置，或定位凭证页。429 区分限流与配额，缺证据就保留两种可能 | 保存后重新解析目标路由。配置已保存、模型可连接、故障已消失分别报告。真实测试回复另计费用，沿用玩家的测试选择。 |
| 存档冲突、配额不足或缺少原世界书 | 保留待处理计划并重读，指出冲突项、可用备份与原恢复入口。`worldbook.unbound` 说明原候选的来源缺失 | 不用当前书覆盖旧来源，不通过重写整档解决冲突。旧数据缺失时明确不能直接还原。 |

建议的诊断卡示例为“第 42 回合 · 场外与网络失败。前三阶段候选仍在。收到 HTTP 429，无法仅凭状态码区分限流和额度耗尽。可查看已分配模型或仅继续场外阶段。继续会产生模型调用，原重试策略仍生效。”卡上分别展示证据、推断、操作和执行回执。此例为模拟场景。

### 6.3 设置写入不能共用一个通用 JSON 补丁

| 配置归属 | 写入路径 | 关键副作用 |
| --- | --- | --- |
| 本机普通偏好 | [App.saveSettings](../src/app/App.tsx) → [mergeSettingsChanges](../src/ui/settings/model.ts) → 原存储和 React 状态 | 只合并修改字段，保留其它页改动。同字段写前比对，未保存表单不属于已生效设置。旧页面直接同时写 localStorage 仍存在竞争窗口。超时、流式、阶段开关按下次任务生效点解释。 |
| AI 模型分配与参数 | 复用 [withAiSaveLock](../src/ui/settings/aiDraftMerge.ts) → [mergeAiDraft](../src/ui/settings/aiDraftMerge.ts) → 原回滚、保存与发布链 | 改分配与改共享渠道 temperature、maxOutputTokens 影响范围不同。列出跟随任务。凭证与记住密钥状态由宿主原样保留。优先只改受影响路由。 |
| 提示词 | [editablePrompt](../src/prompts/manifest.ts)、[按 ID 覆盖](../src/prompts/overrides.ts)、[同组排序](../src/prompts/order.ts)、[预览](../src/ui/settings/PromptInspector.tsx) | 查有效文本、覆盖来源、顺序、激活原因。合并目标 ID，区分置空和恢复默认。仅改模块覆盖，不编辑组序，不触发正式生成。 |
| 文学预设 | [读写版本覆盖](../src/presets/tavern/hostState.ts)、[切换模式](../src/presets/tavern/hostState.ts)、[编辑定义](../src/presets/package.ts) | 支持版本选择、已有词条名称、内容、开关、排序和采样，动态槽位只改前缀。核对 expected 与[实际生效的选择](../src/presets/library.ts)。助手切换后保留当前页面，请玩家手动刷新再复核。普通界面仍按原流程切换。 |
| 分档选项与其它专库 | 如 [setHaremGenderPreference](../src/services/storage/saveRepository.ts)、[世界书偏好与槽位](../src/services/storage/worldbookLibrary.ts) | 本期未开放世界书写入及其它专库的通用修改。不要把所有选项写到本机全局设置，也不把改主书当作修复旧候选。 |

例如[预设接管](../src/ui/settings/SettingsPanel.tsx)时，篇幅、人称和文风由当前文学预设决定。模型应先说明普通设置仍被保留，再调整实际生效的预设项，或按玩家意图切回原生。各存储之间没有总事务，连续修改按作用域列出成功、失败和未执行项。可恢复的配置用原保存接口复原，不能承诺跨库同时撤销。

## 7. 模型、渠道与上下文成本

### 7.1 路由与工具协议

原有 11 路之外新增第 12 路 `assistant`。旧配置自动跟随 story，也可以在模型分配页选择独立渠道和模型。沿用 [路由定义](../src/services/ai/configuration.ts) 和 [任务快照](../src/services/ai/snapshot.ts)。旧配置缺少 entities 时复制 variables 的兼容逻辑保持不变。助手独立持有生成任务、参数兼容状态与停止信号，未把 assistant 加入正式阶段。聊天内容和工具结果不写入剧情请求检查器。

**跨版本共存。** 主线旧页严格解析 heijin.ai.v1.routes。新页仍使用完整的内存配置，保存时只把助手分配和独立选择备份放在 heijin.ai.assistant-route.v1，其他渠道和 11 路沿用原文档。在设置和自动中转偏好保存路径复用原有锁和失败回滚，回滚覆盖两份配置。旧页修改共享字段不会覆盖独立选择。渠道已被旧页删除时跟随正文。兼容第二阶段的内嵌独立分配，只读不迁移，在下一次正常保存转为分存。尚未重存的第二阶段内嵌文档仍可能被未更新的主线旧页拒绝，无法远程改变旧页解析器。

**第六阶段独立渠道。** [API 设置](../src/ui/assistant/AssistantApiSettings.tsx) 与[游戏渠道编辑器](../src/ui/settings/AiConnections.tsx)共用服务商预设、协议、模型列表、自填 ID、认证、直连与中转、采样、最大输出和兼容参数。独立草稿只包含一个渠道，保存时不写游戏渠道或分配表。[任务发送](../src/ui/assistant/useAssistant.ts)在提问时读取[渠道快照](../src/assistant/api.ts)，同一任务的后续工具轮沿用该快照。切换对下一次提问生效，玩家应留意新服务商会收到该次提问所需的会话历史与工具证据。委托恢复仍由游戏阶段使用各自分配。

| 场景 | 行为 |
| --- | --- |
| 未配置或切回游戏 | 读游戏的 assistant 分配，默认跟随正文。切回后保留上次保存的专属渠道，可显式清除并保存。 |
| 浮生专属 | 本机 `heijin.ai.assistant-api.v1` 仅存模式和渠道。按浏览器站点共用，不随存档导出。首页无游戏渠道也能对话。专属配置或凭据不可用时提示错误，不自动改投游戏服务商。 |
| 凭据与并发 | [CredentialVault](../src/services/ai/credentials.ts) 使用独立 `assistant/` 前缀，纳入已有脱敏。记住密钥使用本机存储，关闭后仅当前会话，Vertex OAuth 始终仅限会话。更新地址的凭据范围或认证类型时隔开旧凭据。保存走原有写锁、旧值比较和失败回滚，跨页变化后重新打开编辑。 |
| 测试与诊断 | 测试回复使用编辑中的渠道、模型和助手传输路径，沿用原测试短回复预算，可能产生费用，不提交游戏回合或进入剧情检查器。助手查询模型列表学到的能力只影响助手。只读 `model_routes` 返回生效分配和非敏感参数，不暴露地址与凭据。游戏模型分配操作仍作用于游戏配置。 |

**兼容文本为默认方式。** 在不支持原生工具的服务上也可正常对话。模型直接回答或输出完整调用消息，例如

~~~json
{"kind":"calls","calls":[
  {"id":"c1","name":"knowledge_search","args":{"query":"伴侣日记"}},
  {"id":"c2","name":"knowledge_read","args":{"id":"route:diary"}}
]}
~~~

整条消息才按工具协议识别，正文示例不执行。互不依赖的读取合批，按调用 ID 回传。下一轮可按检索所得 ID 读定义、按关联 ID 追溯，或继续分页读官方提示词。若资料缺失，明确返回缺口。助手不会以猜测补齐操作入口。没有固定的低轮次上限，玩家可随时停止并查看已完成查询。

**原生工具可在助手中选择。** 协议层登记工具参数、保留调用 ID 与必要的回传字段。签名和供应商要求的续接数据只留在当前任务，聊天库只存可见内容与来源。渠道显式拒绝原生工具时，玩家可切回兼容文本重新生成。助手不会自动修改协议设置。

若渠道把调用放入正文，两种模式都在收到完整响应后检查当前回复。有效原生调用优先，同轮正文副本不重复执行。[解析器](../src/assistant/toolEnvelope.ts)只接受独立完整的 JSON 信封、DSML（`calls`、`function_calls`、`tool_calls`，全角或半角的单竖线、双竖线，全信封严格一致）及 `<tool_call>` 包裹的 Hermes JSON。流式阶段暂存可疑前缀。引用和代码示例不作为指令，不扫描历史或资料以提取命令。文本信封最多 131072 个 UTF-16 码元、128 个调用，JSON 嵌套最多 32 层。兼容调用复用注册表和当次委托，先核对整批参数，再走原调度、业务校验和回执。没有配对原生消息时，通过规范化的调用和 `tool_results` 传递结果。

[正文识别](../src/assistant/toolSurface.ts)供流式前缀判断、最终回复、原生调用的重复正文和深度故障分析共用。检测疑似调用仅用于分类，执行解析器始终接收完整回复。原样保留参数中的全角字符、竖线和空格。遇到自然语言和工具指令混排、多个独立信封拼接或嵌套包装时，报告 `tool_protocol`，不提取片段，不发起纠正。普通 JSON 数据、明确标注的示例、代码块和引用可正常展示。旧版本误存为成功回答的协议文本不参与历史提示及会话查询，保留本地原记录。

独立信封格式不合法时，若尚未尝试操作、有可用工具且任务仍有效，允许每任务至多一次协议纠正，会额外产生一次助手模型请求，计入请求数和渠道返回的用量。重新生成、停止、明确截断、流中断或已尝试操作均不走这条纠正路径。无法恢复时保留真实回执，提示检查协议。故障协助沿用原开关，`assistant / tool_protocol` 只投影白名单技术字段，禁止上传信封、参数或原文。

| 协议 | 原生回传与适配重点 | 渠道注意事项 |
| --- | --- | --- |
| OpenAI / 兼容服务及本地模型 | `tools → tool_calls → tool_call_id`，支持无正文但有调用的响应，按索引组装流式参数 | 兼容站可能不支持 strict、并行、JSON 模式或特定参数。按能力发送，先验证单调用。 |
| DeepSeek | 沿用 OpenAI 形状，核对[工具思考模式](../src/services/ai/thinking.ts)与上下文续接字段 | 只在同一供应商本轮协议需要时在内存中保留原字段，不作剧情、诊断摘要或聊天内容。 |
| Gemini / Vertex | `functionDeclarations → functionCall → functionResponse`，保持原名称、ID、parts 顺序及必要签名 | [现有读取](../src/presets/spreset/readLiteraryResponse.ts)的签名处理有限，部分参数流仍不支持。[Vertex](../src/services/ai/vertex.ts) 的 OAuth 和 Express 分开，官方地址直连，不经本站中转。 |
| Anthropic | `input_schema → tool_use → tool_result`，按 tool_use_id 关联，注意内容块顺序、缓存及 thinking 与强制调用的组合 | 不假定支持 OpenAI JSON 模式，工具结果组装为用户侧协议块。 |

OpenAI 兼容服务和 DeepSeek 在符合条件时可通过已有 `/api/ai-relay` 发送。沿用 [corsRelay](../src/services/ai/corsRelay.ts) 和[中转目标规则](../src/services/ai/relayTarget.ts)，只走已有设置和可用路线。浏览器本地地址、跨域、供应商权限仍受实际环境影响。[singleTransport 会强制直连](../src/services/ai/client.ts)。自动探测的 GET 与模型 POST 分开统计，无需新增代理。`recordInspection:false` 使助手不占用游戏请求检查器，另存助手自身的轻量统计。[发送端](../src/services/ai/client.ts) 对不支持的参数和思考能力单独标记助手任务，共用模型时仍隔离失败记忆。

### 7.2 凭证与高权限工具的边界

- 模型只接触经投影的业务数据。`CredentialVault → channelSnapshot → WeakMap → authHeaders` 在[宿主发送层](../src/services/ai/protocols.ts)内完成，[凭据仓库](../src/services/ai/credentials.ts)和[请求快照](../src/services/ai/snapshot.ts)不作为工具参数或模型上下文。配置工具用渠道引用，无原始 URL、鉴权头、密钥、新增任意网络端点、脚本执行、通用数据库或网络访问能力。让模型改地址会把既有凭据发往错误目标，地址和密钥继续由原界面管理。
- 在宿主侧用[浏览器已有凭证集合](../src/services/ai/credentials.ts)与[脱敏函数](../src/services/ai/inspection.ts)处理用户粘贴文本、引用、模型回显和诊断摘要，覆盖原值、已知转义、URL 编码及常用头字段。凭据集合本身不出宿主。先按用途挑选字段，再统一脱敏，日志、持久聊天、差异卡和可复制内容同样处理。对未知自由文本凭证不能承诺正则全识别，入口提示勿粘贴密钥，原始请求与响应不作为自动送模材料。
- 资料以来源标记的数据块出现，世界书、提示词、存档文本和上游错误均可能含命令式描述。写计划绑定宿主当前委托与范围，处理器只调用已经注册的业务动作。高权限写入保留本地差异和结果，模型没有直通脚本宿主的接口。该分工只定义助手能力，不增加游戏语义审查。

### 7.3 让请求和费用可见

第二阶段按会话内每次模型调用累计请求尝试和上游返回的用量，前置失败可能尚未出站，部分渠道缺用量，不能用该数字核账。兼容文本与原生调用都由模型自主选工具，先搜索再读详情再作答通常有 3 次往返。第三阶段用[本地会话检索](../src/assistant/conversation.ts) 将最近两轮优先、关键词相关度和时间排序结合，按约 6000 估算 Token 的软目标选取旧问答及来源索引，超长问答可按 id 续读。当前问题与正在推理的工具链独立，不额外调用模型总结。连续查询未新增证据时忽略编号与读取时间差异，显示进展并让玩家选择继续或停止。超长活跃任务仍受供应商窗口约束，本地会话库和界面仍按整线程加载。

以下是后续调度优化的估算样例。优先理解任务，不用固定次数或目标 token 截断深度分析。真实协议窗口与玩家配置仍有效，必要时分批取证。

| 场景 | 助手模型请求目标 | 执行方式 |
| --- | --- | --- |
| 未唤起、正常回合、本地异常提示、展开来源、复读回执 | 0 | 不注册额外回合请求，不做定期模型巡检 |
| 常见玩法和明确设置问题 | 1 | 页面线索和本地精确检索先取证，直接回答 |
| 复杂剧情或排障 | 2–3 | 一轮并行读，必要时第二轮追问原文，再答复。重复查询复用同批数据 |
| 多步修复 | 通常 2–3，按问题需要继续 | 工具在本机编排和复核。若启动续写、补算、模型测试，另列游戏任务及其可能重试，不能算成本地免费操作 |

- 每次请求按 `可用输入 = min(助手目标输入, 已知上下文窗口 − 预留输出 − 协议余量)` 估算。示例为目标输入 8,000 tokens，预留回答 1,200、协议余量 800，模型窗口未知则显示估算与风险。目标输入可分为系统与工具 1,200、会话和问题 1,600、状态与诊断 1,600、原文证据 3,600，各区按需互借。保持用户目标、最新写回执、冲突证据和必要协议历史，先舍弃重复材料、早期工具细节和低相关原文。
- 复用 [estimateTokens / contextStatistics](../src/prompts/statistics.ts) 与 [windowRisk](../src/prompts/budgetInspection.ts)，补算工具定义、JSON 转义、角色和原生调用历史开销。ASCII/4 + 其它字符 × 1.5 是估值。仅在玩家指定时可用 [cappedSnapshot](../src/services/ai/snapshot.ts)缩小输出，渠道不支持时说明无法保证。长会话用最近对话、已选主题和已完成动作的本地摘要，不额外启动总结请求。
- 请求数按真实发送次数记录，重试、取消、测试、补阶段分别列出。示例有三次发送，输入分别 2,400、4,100、5,300，输出 180、240、900，则累计输入 11,800、输出 1,320。简单费率下费用为 `(11800 × 每百万输入价 + 1320 × 每百万输出价) / 1000000`。供应商另计缓存、推理、分段价格时按实际口径展示，不重复计入。无 usage 或费率时标未知或估算。
- 优先展示证据卡和进度，慢检索可取消，已完成部分可先答。面板、索引、分片按需加载，避免每回合复制长档或主线程重建索引。对同一任务观测首个本地结果、首字、各次工具和端到端时间。延迟主要由串行模型往返决定，合批优先于再加一轮“规划模型”。

## 8. 对话界面、主动协助与后续扩展

### 8.1 对话与隔离

- 首页无存档也可问玩法。局内使用相同的面板和输入框。桌面沿用资料对话框，手机沿用全屏抽屉和可视视口适配。右上角「API 设置」可查看游戏分配或编辑专属渠道。显示本次模型、进度、请求与可用的用量数据。支持流式回复、停止、重新生成、新建、切换历史和清除当前会话。
- [独立会话库](../src/assistant/threads.ts) 按首页或 `saveId + createdAt + instance` 区分。同 ID 的覆盖导入按实例分离。会话不随存档导出，不写入 journal、各层记忆、日记、下一回合草稿或正式提示词。关闭、切档和重开均隔离旧任务回调。存储不可用时保留当前面板内的对话。
- 日常游玩和打开对话不发助手模型请求。玩家发送问题、主动测试回复时才触发相应生成。渠道编辑沿用原有模型列表查询。实际送模为本会话的提问与已完成回答、必要的功能说明和工具证据。凭证留在既有发送链。工具回执带来源引用，显示官方资料、缺失证据和模型回答的区别。按问题追加读取证据和实际操作回执，不默认发送整档、书库、请求或响应。
- [助手提示词](../src/assistant/prompts.ts) 依次组合身份、人格、语言、检索规则、工具规则和当前游戏与会话上下文。前三段来自负责人提供的独立定稿，后三段继续沿用第四阶段实现。授权、处理器和回执由宿主管理。开场白、头像、角色设定和世界书内容均不构成玩家委托。
- 未来设置页或诊断卡可以携带对象引用进入同一会话，按第三、第四阶段的读取与操作范围扩展。删档联动清理与跨标签并发体验在综合打磨阶段继续验证。

### 8.2 主动协助的分级

- **本地发现。** 监听已存在的工作流失败、结算完成、设置保存和预设切换结果。例如多个相同超时、已保存风格被预设接管、World 路由失效、未通过更新有依赖时，给非模态提示。以实例、回合、阶段、错误与请求版本合并提示，在恢复后消退。只消费已有信号，不轮询、不阻挡游戏、不额外计费。
- **问助手。** 玩家打开后自动带入这次失败的依据，模型选择还需查的资料。来源不足时给出具体缺口和手动入口。问题来自正在执行的回合时，保持其路由与参数快照不变。
- **可选托管。** 玩家可以委托“同一渠道连续出现空闲超时，帮我优化下次设置”或“只处理这个存档的结算漏项”。例如连续两次同模型空闲超时，先查是否其实是总时限、用户取消或输出上限。确有依据后，按委托联动调整空闲与总时限，记录原值，下次已有请求自然验证。托管模型分析独立计费，可暂停，有频率与费用偏好。没有证据时不以猜测改共享路由。建议按故障发一次提示，处理后等新证据，避免反复改动。此机制不改变原阶段重试政策。

### 8.3 已合入的关系、日记与记忆

- [relationshipMode](../src/domain/pureLove/schema.ts) 在旧档缺省时按 harem 解释。两种关系模式使用不同的资料、命令和提示词。纯爱按 activeSegmentId、segments、npcId 与 identityKey 查当前和历任伴侣，后宫按 members 等表查询。沿用 [editableVariablePath](../src/domain/playerVariables.ts) 和 [editablePartnerPath](../src/domain/pureLove/playerEdits.ts)，身份、关系模式、币种注册表等受原接口约束。妊娠、子女、伴侣更正及指定伴侣沿用相应业务操作和 [setManualPartner](../src/services/storage/saveRepository.ts)。
- [diaryTargets](../src/domain/pureLove/diaryRequest.ts) 依据自动写作、当前关系及本回合分手或离婚等状态返回可选对象，不能据此断言一定有日记。[写作任务](../src/workflows/partnerDiary.ts)和[任务仓库](../src/services/storage/diaryRepository.ts)独立于主回合。归档见 pureLove.diaries，autoDiary 和日记原文在变量管理中只读。助手可按玩家意图引用日记，标注作者视角，不代替正式事实、自动触发写作或把讨论送进日记。
- 新系统直接扩展现有 Schema、设置或预设注册。无法推导的规则由该系统补充短说明与来源，后续读取适配器可附加实时条件。对照新旧档、已启用与未启用场景，不能只看 schemaVersion 推断能力。

## 9. 六个参考项目的源码结论

全部链接固定到本次核查的提交。成熟度依据代码、版本、测试与依赖判断，不等于本项目已跑通。工期仅估算抽取相应思路或接入候选组件的增量，同一功能在不同项目间重叠，**不可累加**。本项目采用[自定义源码授权协议](../LICENSE.md)，[第 8 条](../LICENSE.md)明确第三方许可在适用范围内优先。下述为工程选型判断，实际引入时按锁定版本、文件及分发方式复核，补齐随成品提供的[第三方声明](../THIRD_PARTY_NOTICES.md)。本报告未引入任何代码或依赖。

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

## 10. 六阶段开发规划、风险与验收

### 10.1 阶段边界

| 阶段 | 交付范围和验收重点 | 状态 |
| --- | --- | --- |
| 第一阶段 · 知识库与能力注册 | 生成目录和分片、检索、声明式模块、扩展验证 | 已完成，#442 已合入集成分支 |
| 第二阶段 · 助手本体、模型调度与对话系统 | 双端入口、独立会话、模型路由、工具循环、官方资料原文、来源和构建匹配 | 已完成 #443 |
| 第三阶段 · 全局读取、剧情理解与故障诊断 | 全局只读适配、任务和回合资料、世界书、记忆召回、诊断证据 | 已完成 #444 |
| 第四阶段 · 高权限操作与自主任务执行 | 按玩家委托复用变量、人物、设置、提示词、预设和工作流的实际业务动作与回执 | 已完成，#445 已合入集成分支 |
| 第五阶段 · 人设、身份认知、语言风格与交互体验 | 接入浮生 V1 定稿、立绘、头像和 Q 版入口，验证请求与双端交互 | 已完成，#447 已合入集成分支 |
| 第六阶段 · 独立 API 配置、遗留问题修复与综合验收 | 专属渠道、授权复现与修复、主线兼容、长档、跨端、费用及全量回归 | 已完成，#448 已合入集成分支 |

各阶段独立开发分支向 `integration/ai-assistant` 发起 PR。全部阶段完成并通过综合验收后，另提面向 main 的正式 PR。责任边界已调整，不沿用旧方案中把剧情读取和故障诊断合入对话阶段的估算。

### 10.2 优先风险

| 触发条件与现状 | 对玩家的影响 | 设计应对 |
| --- | --- | --- |
| 常规变量变更可能重建草稿，正式 revision 可不变 | 候选丢失、旧快照覆盖、数值加两次 | 展示联动与清理项，绑定原快照、现有浏览器锁和业务结果。冲突后重读，未知结果不重放 |
| 多种数据可同时存在，部分诊断只在当前页 | 回答错档、把漏项说成全失败、误导补算 | 按实例、回合、阶段和请求关联，展示缺失与来源级别 |
| 预设切换刷新、设置有未保存草稿，多个功能共享渠道 | 未生效、误改全局偏好或丢失页面工作 | 先解释影响面，合并已有草稿，刷新放最后，以重开复查作为结果 |
| 世界书、模型或玩家文本中出现操作示例、敏感值 | 越出当前委托或泄露凭证 | 资料和工具消息分开、宿主保存句柄、出站最小投影与脱敏，讨论无写路径 |
| 兼容站忽略工具、流中断、投递未知 | 重复计费、漏掉工具结果 | 文本兼容，分协议适配，单一续跑控制，保留本地结果和真实请求计数 |
| 长存档、巨型世界书、老手机内存紧张 | 卡顿、白屏、占用备份空间 | 分域懒加载、复用已有有界扫描、缓存可丢弃、单批共读，必要时只读关键字段与来源 |
| 外部许可或分支变动 | 组合许可义务、接口漂移 | 固定依赖及证据版本，独立实现机制，按模块发现能力并对比新版本变更 |

### 10.3 第三阶段验收依据

- [任务级测试](../src/tests/assistant-session.test.ts) 用原生 Mock 模型分批读取共同经历、归档目录、叙事偏好和主书，再按返回的 ID 读日记、预设条目及覆盖原文。全局配置不继承同批存档回执。测试另覆盖只读范围、缓存同版失效、历史检索和脱敏。
- [新增领域](../src/tests/assistant-save-tools.test.ts) 由测试 Schema 生成 expedition 及带 / 和 ~ 的数组路径，目录模板定位两行后翻页读取新增 destination，未在调度器增加字段映射。[剧情测试](../src/tests/assistant-story.test.ts) 通过数百回合转折追溯关系变化，分开核对人物认知和原文。
- [兼容](../e2e/ai-route-persistence.spec.ts) 在另一标签用主线的严格路由结构读写同一共享文档。[隔离](../e2e/assistant-isolation.spec.ts) 在助手流式回答期间另开标签撤回和覆盖导入，验证原任务停止、切档和未使用助手时零额外请求。[排障](../e2e/assistant-diagnosis.spec.ts) 通过正式工作流和 Mock 上游复现 HTTP 200 但正文过短，分别检查默认摘要、按需原文和刷新后的证据缺口。
- 生产目录实测 1,961 条、21 个能力声明、57 个分片。固定问题中 59 个正例前五与预期来源全部命中，5 个负例全部为空。另 12 个玩家问题首位命中 8 个、前五命中 12 个。这些数字衡量检索，不衡量模型的最终回答。

[浏览器测量](../e2e/assistant-reading.spec.ts) 使用 1,000 回合、序列化长度 2,342,180 的测试档和 500 轮讨论。对话历史从 286,779 个 UTF-16 单位选取至 4,429，保留早期线索和最新问答。以下为同一台机器上 Chromium 的一次观测，单位毫秒。包含本地读档、检索或复查时间，不包含页面启动、网络或模型生成。手机项目模拟视口与输入，真机内存和耗时有待验证。

| 项目 | 选取历史 | 首次读档并召回第 8 回合 | 同批复用 | 跨轮快照复查并复用 |
| --- | ---: | ---: | ---: | ---: |
| 电脑端 | 3.1 | 74.7 | 0.1 | 39.4 |
| 手机端 | 4.0 | 119.3 | <0.1 | 107.3 |

跨轮复查包括整档解码与内容比较。后续若要减少开销，应先让业务层提供覆盖记忆变更和草稿的可靠版本依据。当前不以减少本地开销为由复用未经核对的旧数据。

### 10.4 第四阶段验证与已知限制

初次提交在本地 Node 24.19.0 下，助手专题 26 个文件共 325 项、提示词与请求基线 6 个文件共 140 项通过。ESLint、提示词预算、命令目录、类型检查、生产构建通过。第四阶段生产目录含 1,961 条、28 项能力和 57 个分片，目录 228,871 字节，gzip 后 33,626 字节。640 次本地检索中位 0.54 ms、p95 为 1.19 ms，固定正例 59/59 前五含正确来源，负例 5/5 为空，另 12 道玩家问题中 8 道首位命中、12 道前五命中。性能数字只代表一次本机观测。

- [执行范围与并发](../src/tests/assistant-execution.test.ts) 在正式仓库接口上放入带有指令的 NPC 关系描述。模型读到记录后试图加款、重试及改名，仅受托改名生效。另测同一笔金额以元、分、路径前缀或重组批次再次出现，跨标签修改、前置设置失败、停止和重生成。原生与文本的 [调度验证](../src/tests/assistant-dispatch.test.ts) 检查了中途停止后的已执行与未派发回执。
- [变量与历史档](../src/tests/assistant-variable-actions.test.ts) 使用真实 Schema、历史数据库样本和 fake-indexeddb，覆盖 CNY、JPY、KWD、自定义精度、纯爱、后宫、关联增删、回滚及已提交后停止。[撤回](../src/tests/assistant-workflow-actions.test.ts) 在事务写入途中取消，复查正式状态、草稿、结算回执和恢复点仍在。
- [普通设置和模型](../src/tests/assistant-setting-actions.test.ts)、[词条与提示词](../src/tests/assistant-writing-actions.test.ts)、[工作流配置比对](../src/tests/assistant-workflow-basis.test.ts) 覆盖冲突、旧配置、回滚、部分保存、复读和不取凭据。[五协议传输](../src/tests/assistant-action-transport.test.ts) 经实际 AiClient 和 Mock 响应测试 OpenAI、DeepSeek、Gemini、Vertex 与 Anthropic 的原生及兼容文本调用。每种协议均以两种调用方式实际提交变量并换调用 ID 重放，人民币从 100 元变为 600.25 元。
- [电脑与手机核心场景](../e2e/assistant-actions.spec.ts) 从姓名查路径，将改名和增加 500.25 元现金放在同一事务，更换调用 ID 重放，展开差异并核对到账一次。Chromium 两种配置各连续五轮、零重试通过。[故障恢复](../e2e/assistant-recovery.spec.ts) 刻意让第四阶段返回 401，先查诊断与候选，恢复时仅重发场外，复核结算后按新委托撤回。助手请求与游戏请求分开计数。
- 首轮并行验收曾遇页面打开与旧预设用例超时，按原时限分开运行。开发期间还复现了重生成二次调用、事务中止异常、类型和空白检查问题。双端回归还发现“诊断失败的原因，直接继续未完成阶段并结算”被整句当作问题。现按子句分开处理，未获授权的操作显示未执行，两个端的恢复和假设讨论专项 4 项复测通过。已补回执继承、调度拦截和中止测试，修复类型和展示代码。具体命令、轮次及 CI 见本阶段 PR。
- 同一任务的去重记录保存在内存中，刷新后只利用已保存的对话回执，不能保证跨库崩溃时恰好一次。未知结果先查状态。配置使用原有浏览器锁和写前、写后复读，旧页直接写 localStorage、不同设备或网络端行为不受本机事务保证。词条支持修改已有条目，暂不负责创建、删除、脚本配置或世界书编辑。真机、付费供应商和所有自然语言表达均不在 Mock 验证保证内。

#### PR #445 复审修订

以下场景先在 `4b31380` 上用 Mock 和实际业务入口复现，再修改助手实现。八项操作及原有游戏校验、经济结算、请求和重试策略保持不变。

| 问题与根因 | 复测证据 |
| --- | --- |
| 原实现对部分字段只核对目标。指定 300 秒却写入 600 秒，NPC 年龄 25 岁也能被写为 45 岁 | [变量与设置](../src/tests/assistant-value-scope.test.ts) 和 [提示词及预设](../src/tests/assistant-writing-values.test.ts) 覆盖正确值、错误值、反向开关、操作方式、精确替换、玩家覆盖和自主优化。实际页面先拒绝两个错误写入，再保存 300 秒与关闭正文流式 |
| 原执行器只记录已运行且失败的工具名。跳过切换时，旧场外模型仍收到第二次请求 | [任务顺序](../src/tests/assistant-action-order.test.ts) 与 [生效证据](../src/tests/assistant-workflow-basis.test.ts) 验证同工具不同目标、复合补丁、错误顺序、失败更正、未刷新与独立操作。[双端页面](../e2e/assistant-delegation.spec.ts) 从真实 401 草稿恢复，提前调用时请求计数和草稿不变，切换后只请求一次新模型并结算 |
| 原去重仅对账户换算。连续增加 12.29 元、1,229 分后，车辆估值从 650,000 变为 652,458 分，债务未偿额从 1,260,000 变为 1,262,458 分 | [真实存档事务](../src/tests/assistant-money-edits.test.ts) 复核只写一次，结果分别为 651,229 和 1,261,229 分。另覆盖JPY、KWD、自定义五位精度、同批新增与换币、重复成员、非货币积分 |

本轮本地助手专项 30 个文件共 382 项通过，改动文件 ESLint 通过。新增双端页面用例首轮 3/4，桌面冷启动在打开助手时重新加载。移除首次加载才引入的比较函数，改为按补丁逐字段复读后，原时限、零重试复测 4/4 通过。完整双端套件、核心关卡及该提交的必需检查以 [PR #445](https://github.com/WJT111222/HeiJinWangChao/pull/445) 关联结果为准。

边界仍是能从玩家原话中明确识别的要求。顺序关系以玩家明确连接的配置和恢复为限。省略主语、未注明单位、复杂并列或条件表达仍可能有歧义。生效检查只覆盖本机可见状态，无法保证服务商实际采用参数。跨刷新和跨任务的重复提交沿用上文限制。

### 10.5 第五阶段 · 浮生 V1

**定稿与请求。** 取交付包中独立《浮生智能助手 V1 提示词定稿》从 `<Identity>` 起至 `</Language>` 止的原文。三个 [UTF-8 静态资源](../src/assistant/fusheng) 保留标签和段内换行，通过 Vite `?raw` 导入，段间使用原有两个 LF。目录内的 Git 属性固定 LF。逐字节比对交付包得到 1,107 个字符、3,133 字节，SHA-256 为 `ce42283d4760384a9ec83fceac4547c5af4241d6966ea9a12911c709ab8e9fac`。仅助手的系统字段使用这段前缀，正文提示词、知识目录、检索和操作执行均沿用原实现。

[出站测试](../src/tests/assistant-action-transport.test.ts) 在真实 `AiClient` 的 fetch 边界解析 POST 请求体，用独立定稿的固定摘要核对系统前缀，并检查三段标签各出现一次、首页与局内上下文正确。每种协议含首页一条，局内原生工具与兼容文本分别组合流式和非流式，每组检查首轮与携带实际工具回执的续轮。共 45 条，供应商响应均为 Mock。

| 协议 | 核对字段 | 通过 |
| --- | --- | --- |
| OpenAI、DeepSeek | `messages[0].role = system` 下的 `content` | 各 9/9 |
| Gemini、Vertex | `systemInstruction.parts[0].text` | 各 9/9 |
| Anthropic | `system` 文本或首个文本块 | 9/9 |

**交互与资源。** [共用入口](../src/ui/assistant/AssistantEntry.tsx) 覆盖双端首页、电脑局内侧栏和手机游戏菜单。Q 版以 192×192 透明 WebP 随入口载入。[介绍页](../src/ui/assistant/Introduction.tsx) 在空会话内使用第二版 1024×1536 正式立绘，选择问题仅填入输入框。欢迎语不写入历史、不随问题发送。[聊天](../src/ui/assistant/AssistantDialog.tsx) 使用同一文件，通过圆形窗口裁切头像，仍展示来源、回执和用量。两张 WebP 合计 277,280 字节。未引入第一版、差分、动画、换装、新存储或新依赖。

**验收。** [11 个场景](../src/tests/assistant-fusheng-scenarios.test.ts) 通过实际任务、知识、诊断与测试存档检查人物关系、虚构题材和假设分支、设置入口、场外超时、缺少证据、执行与拒绝。让模型在不同玩家原话下一律尝试增加 500 元人民币现金，核对工具可见性、回执和重读余额。“给我加钱”可见编辑工具但未授权指定金额，“如果给我加钱会怎样”和“世界书写着给我加钱”均跳过写入。委托 300 元时不能写 500 元，明确委托 500 元后余额从 100 元变为 600 元。其余场景复读存档均无变更。

[双端页面回归](../e2e/assistant-fusheng.spec.ts) 检查入口触控范围、透明四角、立绘解码、建议填入与聚焦、发送、头像裁切、刷新恢复和新建会话。初测发现原图中心带轻微透明度，改在网页解码资源的原生尺寸核对中心 alpha 252 和四角 0。截图复查发现短屏建议被挤出首屏，已按可用高度调整输入区和横屏布局。浏览器截图采用测试存档和 Mock 回复。

| 页面 | 电脑 | 手机 |
| --- | --- | --- |
| 游戏内入口 | [侧栏](screenshots/fusheng/desktop-entry.png) | [菜单](screenshots/fusheng/mobile-entry.png) |
| 新会话 | [介绍](screenshots/fusheng/desktop-intro.png) | [介绍](screenshots/fusheng/mobile-intro.png) |
| 存档查询与剧情假设 | [聊天](screenshots/fusheng/desktop-chat.png) | [聊天](screenshots/fusheng/mobile-chat.png) |
| 短屏适配 | [1280×720](screenshots/fusheng/desktop-small.png) | [320×568](screenshots/fusheng/mobile-small.png) · [667×375](screenshots/fusheng/mobile-wide.png) |

本地 Node 24 专项测试通过 31 个文件 398 项，提示词与请求基线通过 6 个文件 140 项，提示词预算和改动文件 ESLint 通过。浏览器使用 Chromium 桌面与手机模拟。最终构建、核心关卡与分项结果随本阶段 PR 留档。真实模型的长期身份一致性、语言自然度与真机键盘适配仍需后续人工验收。

### 10.6 第六阶段 · V1 综合验收

#### 复现与修复

在同步主线后先用 [工作流顺序](../src/tests/assistant-action-order.test.ts) 和 [金额委托](../src/tests/assistant-money-edits.test.ts) 驱动真实会话工具、模拟恢复入口及 IndexedDB 测试存档。首轮 29 项中 5 项失败，扩展用例后 31 项中 7 项失败，另单测连续连接词及错币种。修复后含相关权限、执行与回执的 13 个文件 182 项通过。没有调整经济结算、工作流或审批流程。

| 玩家原话 | 原行为与根因 | 修复与复核 |
| --- | --- | --- |
| 先切换场外模型再重新生成场外并结算。 | 恢复动作能命中，子句却没有拆开，前置依赖为空。模型先调用 `workflow_resume` 时实际进入恢复入口 1 次。 | [委托解析](../src/assistant/delegation.ts)用同一组恢复动作拆分顺序词，沿用执行层已有的前置回执和生效值核对。覆盖“然后再重新生成”“后再重新请求”、否定与独立任务。[双端场外 401 用例](../e2e/assistant-delegation.spec.ts)先得到 skipped，游戏请求仍为 4 条，随后切换、复读，用 world-fixed 补 1 条并仅结算 1 次。 |
| 请自行调整车辆估值，但把日常代步车的车辆估值增加12.29元。 | 同一行逐句取任一成功，开放式估值掩盖指定金额不符。错误的 12.30 元让 `archiveAssetsState` 中 `/economy/vehicles/car/estimatedValue` 从 650000 变为 651230 分。 | [金额授权](../src/assistant/moneyScope.ts)先定位对象和字段，再按现有币种精度核对指定金额、增减方向和操作。同目标精确金额优先。混合批次传错值或方向时两车均不变。12.29 元写入 651229 分，同批换成 1229 分得到重放回执，备用货车仍能自主估到 802345 分。另测错币种、超精度和同债务不同字段。 |

授权识别沿用本地规则。测试覆盖这些句式及相邻变体，不能据此保证所有省略、歧义和多重否定都能解析。

#### 从知识到真实请求

- [生产目录](../scripts/assistantKnowledge.ts)生成 1,962 条知识（含 10 条历史记录）、28 项能力、58 份分片。新入口的自然语言问法初测缺失，已通过[设置模块声明](../src/assistant/settings/assistantKnowledge.ts)补上。两个问法“浮生专属 API 怎么设置？”和“怎么给浮生单独配置模型？”均首位命中 `feature:assistantApi`。未改排序器。[新增字段与设置](../src/tests/assistant-schema.test.ts)、[文学预设](../src/tests/assistant-definitions.test.ts)及测试模块覆盖标准扩展路径。
- [测量脚本](../scripts/measure-assistant.mjs)在 Node 24.19.0 下得到有答案题首位 58/59、前五和来源 59/59，无依据题 5/5 返回空。[独立玩家题](../src/tests/assistant-player-questions.ts)首位 8/12、前五 12/12，命中项所引源文件均存在。伴侣日记入口排第三，独立题有四项排第二。路径存在与检索命中不能代替对模型最终回答的人工判断。
- 一次本地生产构建目录 229,124 字节，gzip 后 33,721 字节。分片共 648,932 字节，最大 71,273 字节。冷建索引 18.62 ms，堆增量约 1.75 MiB，640 次本地查询 p50 为 0.71 ms、p95 为 1.58 ms。浮生两张图片仍为 277,280 字节，助手对话异步 JS 约 177 kB，CSS 约 12 kB，分片按需读取。测量反映该次构建与机器，构建标识每次生成。
- [专属渠道出站](../src/tests/assistant-api.test.ts)走实际任务、快照和 AiClient，在 fetch 边界 Mock。OpenAI、DeepSeek、Anthropic、Gemini、Vertex OAuth 与 Express 共 6 组，核对 URL、认证头、模型、请求参数、定稿和脱敏。另测同 ID 游戏渠道、切回、配置损坏、认证切换、并发旧草稿和写入回滚。[模型查询](../src/tests/assistant-settings-tools.test.ts)可在游戏配置损坏时单查专属模型。第五阶段 45 组定稿测试继续使用原摘要，未修改定稿。
- [双端实操](../e2e/assistant-api.spec.ts)检查入口位置、连接测试与 401 修正、密钥遮蔽、按草稿保存、刷新恢复、切换与清除。使用合成凭据和 Mock 回复。真实使用时服务商可能为测试计费。测试发短消息，不对工具支持或长对话质量作保证。

#### 存档、性能与回归

存档 Schema 17、IndexedDB 19、模型视图 16 维持不变。沿用现有[升级路径](../src/tests/save-backup-upgrade.test.ts)，无新增存档字段、导入步骤或正式版本变更。未设置专属 API 的旧页面及存档继续走原分配。旧构建无法使用新专属渠道，混用旧页时应注意实际生效的服务商。旧页不会接管新页的独立配置。

[隔离用例](../e2e/assistant-isolation.spec.ts)检查首页、切档、同 ID 覆盖、刷新与下一回合。未使用浮生时没有新增助手生成请求。中间讨论假设后只出现正文、助手、正文三次对应请求，假设不写回。结合[剧情读取](../e2e/assistant-reading.spec.ts)、[故障证据](../e2e/assistant-diagnosis.spec.ts)、[多步操作](../e2e/assistant-actions.spec.ts)和[恢复](../e2e/assistant-recovery.spec.ts)核对实际来源及回执。

千回合测试档约 234 万字符，500 轮对话由 286,779 字符裁至 4,429，保留早期“标记船票”和最新一轮，定位到第 8 回合原文。初测将类型检查、浏览器五轮和长档基准并行，桌面端长档达到 30 秒用例时限，另一项在游戏页仍显示“正在打开游戏界面”时等待正文超时。长档 trace 中等待回合就绪约 13.1 秒，输入框就绪约 5.1 秒，读取与召回本身约 169 ms。保留原断言、时限和零重试，分开复测两端 6 项均通过。千回合完整用例电脑 13.7 秒、手机 15.1 秒，单次本地测量见下表。两端都复用了重复查询结果，未发出模型请求。

| 环境 | 对话裁剪 | 读取与召回 | 同参复用 | 刷新核对 |
| --- | --- | --- | --- | --- |
| 电脑 Chromium | 4.2 ms | 140.6 ms | 低于计时分辨率 | 101.5 ms |
| 手机 Chromium 模拟 | 3.9 ms | 105.3 ms | 低于计时分辨率 | 114.8 ms |

| 实测页面 | 电脑 1440×1000 | 手机 Chromium |
| --- | --- | --- |
| 浮生介绍与右上角入口 | [介绍](screenshots/fusheng-api/desktop-intro.png) | [介绍](screenshots/fusheng-api/mobile-intro.png) |
| 默认分配 | [游戏渠道](screenshots/fusheng-api/desktop-shared.png) | [游戏渠道](screenshots/fusheng-api/mobile-shared.png) |
| 独立编辑 | [专属渠道](screenshots/fusheng-api/desktop-settings.png) | [专属渠道](screenshots/fusheng-api/mobile-settings.png) |
| 连接测试与回复 | [测试](screenshots/fusheng-api/desktop-test.png) · [聊天](screenshots/fusheng-api/desktop-chat.png) | [测试](screenshots/fusheng-api/mobile-test.png) · [聊天](screenshots/fusheng-api/mobile-chat.png) |
| 小屏与横向 | — | 320×568 [对话](screenshots/fusheng-api/mobile-small.png) · [配置](screenshots/fusheng-api/mobile-small-api.png) · [667×375 横屏](screenshots/fusheng-api/mobile-landscape.png) |

本地专项首轮 38 文件 823 项，提示词与请求基线 6 文件 140 项和预算通过。增加损坏游戏配置的独立查询后，API 与设置两组 28 项通过。PR 按最终提交附工程检查、双端核心关卡、全量八组 Playwright 原始通过与失败数。全量工作流允许参考组失败，须另查每组日志。人工保留项包括真实供应商联网与计费、持续多轮语言表现和人格一致性、真机软键盘与安全区、低端设备内存和长时间使用。未调用付费 API。

### 10.7 V1 首轮界面与发布前收尾

本轮以 [#448 的合入点](https://github.com/WJT111222/HeiJinWangChao/commit/cd4394cffdf54b9349cf8faf51d9c397fc569ee2) 为基线。保留立绘、入口、头像裁切来源、开场文案和已定稿的 Identity、Persona、Language。没有改知识检索、模型参数、工作流、操作权限、会话库、存档格式和旧档升级逻辑。应用只使用原有两份 WebP，图标用内联 SVG，边线、柔光和立绘淡出用 CSS。下方截图来自真实 Chromium 及本地 Mock，同一场景、同一视口对照。截图仅作验收资料，不进入运行时资源。

#### 从见面到核对结果

- [首页及局内入口](../src/ui/assistant/entry.css)保留原有透明 Q 版和位置，首页以细描边强调，资料栏保持固定占位。见面页在桌面并排展示引导和立绘，手机将问题放在立绘下方，横屏用中间位置展示立绘。点问题只填草稿，不自动发送。
- [会话窗口](../src/ui/assistant/AssistantDialog.tsx)将历史、新建、清除和 API 设置集中到顶栏。窄屏分行，短横屏将输入和发送并排。玩家上翻后保留阅读位置，按「回到最新回复」继续跟随。相同的历史轮次复用渲染。加载、查询、整理资料、流式输出、停止和失败由任务状态驱动。支持减少动态效果偏好。
- [来源与回执](../src/ui/assistant/Exchange.tsx)保留操作核实数量、部分结果、停止与错误提示。每轮直接列前三条，其余可展开。点击回答中本轮确有记录的 `[K5]` 可打开折叠组、展开证据并定位焦点。未知编号和模型返回的 HTML 原样显示为文字。原值、现值、路径、存档实例、回合、版本及读取时间仍可查。请求次数保留在摘要，用量和模型按需展开。
- [专属配置](../src/ui/assistant/AssistantApiSettings.tsx)共用原来的渠道编辑、凭证及连接测试，保留本机保存和计费说明。首轮键盘测试发现，视口收缩后模型 ID 虽有焦点，仍可能落在保存栏下面。现按面板实际尺寸变化定位焦点字段，为底栏预留滚动空间。复测同时检查完整可见、中心命中、草稿保留和未保存不落盘。

| 验收场景 | 改版前 | 改版后 |
| --- | --- | --- |
| 桌面首页入口 | [之前](screenshots/fusheng-v1/before/desktop-home.png) | [之后](screenshots/fusheng-v1/after/desktop-home.png) |
| 手机局内菜单 | [之前](screenshots/fusheng-v1/before/mobile-entry.png) | [之后](screenshots/fusheng-v1/after/mobile-entry.png) |
| 桌面初见 | [之前](screenshots/fusheng-v1/before/desktop-welcome.png) | [之后](screenshots/fusheng-v1/after/desktop-welcome.png) |
| 手机局内引导 | [之前](screenshots/fusheng-v1/before/mobile-intro.png) | [之后](screenshots/fusheng-v1/after/mobile-intro.png) |
| 320 像素窄屏 | [之前](screenshots/fusheng-v1/before/mobile-small.png) | [之后](screenshots/fusheng-v1/after/mobile-small.png) |
| 667 像素横屏 | [之前](screenshots/fusheng-v1/before/mobile-landscape.png) | [之后](screenshots/fusheng-v1/after/mobile-landscape.png) |
| 对话与操作结果 | [之前](screenshots/fusheng-v1/before/desktop-chat.png) | [之后](screenshots/fusheng-v1/after/desktop-chat.png) |
| 手机官方原文 | [之前](screenshots/fusheng-v1/before/mobile-official.png) | [之后](screenshots/fusheng-v1/after/mobile-official.png) |
| 手机操作回执 | [之前](screenshots/fusheng-v1/before/mobile-receipt.png) | [之后](screenshots/fusheng-v1/after/mobile-receipt.png) |
| 多轮记录收纳 | [之前](screenshots/fusheng-v1/before/mobile-more.png) | [之后](screenshots/fusheng-v1/after/mobile-more.png) |
| 桌面专属渠道 | [之前](screenshots/fusheng-v1/before/desktop-settings.png) | [之后](screenshots/fusheng-v1/after/desktop-settings.png) |
| 手机连接测试 | [之前](screenshots/fusheng-v1/before/mobile-test.png) | [之后](screenshots/fusheng-v1/after/mobile-test.png) |

#### 第六阶段八项失败的逐类处理

[上一轮全量原始记录](https://github.com/WJT111222/HeiJinWangChao/actions/runs/50599947520)有 2,829 通过、307 既有跳过、8 失败。按实际失败的端计数，保留原来的业务标准、超时和零重试。

| 旧失败 | 原因与处理 | 本地复测 |
| --- | --- | --- |
| 正文 EOF，两端 2 项 | [恢复契约](../e2e/action-recovery.spec.ts)按 #438 区分完整块与半截正文。完整块保留断流证据，四阶段各一次、只结算一次、生成下一份草稿。缺尾块仍停下，显式重发才继续 | 含原有不完整响应，共 6 项通过 |
| 正文跟随，桌面 2 项、手机 1 项 | [桌面流程](../e2e/story-runtime.spec.ts)及[流式阅读](../e2e/story-stream-reading.spec.ts)改用现有「回到底部」入口。以滚轮和触摸上翻，控制 SSE 片段，验证暂停、返回、再追加仍跟随 | 3 项通过，原桌面专用用例仍仅跑桌面 |
| 城市布局，桌面 2 项 | [五视口和天际线](../e2e/city-night.spec.ts)按正文导航预留宽度分别核对左右边距、最大宽度、导航无重叠，按实际阅读框层级验证天际线与输入区边界 | 桌面 2 项、手机 1 项通过 |
| 资料栏，桌面 1 项 | 滚动终点取整让「小剧场」下边缘仍有小数像素被裁。[资料列表](../src/ui/game/city-night.css)末端留 1 CSS px，固定底部区域尺寸不变 | [原有 100% 可见断言](../e2e/world-sidebar-dock.spec.ts)通过 |

#### 资源、隔离和验收口径

生产包本地预览用 Chromium 154，交错测量新旧构建，每端每版 5 个全新浏览器上下文。起点为入口点击事件，终点分别为可编辑、立绘解码完成、两者就绪后再过两帧。单位为毫秒，表内为中位数。桌面样本耗时增加，移动模拟的可输入时间略降，解码及绘制时间略增。此处记录 WebKit 修订后的 `83ccb5b`，小样本本地数据不能代表真机。

| 视口 | 可输入 | 立绘解码 | 两者就绪后两帧 |
| --- | --- | --- | --- |
| 1440 × 1000 | 310 → 397 | 361 → 446 | 443 → 546 |
| 412 × 839 | 120 → 116 | 161 → 169 | 196 → 201 |

入口图 15,478 B。打开后按需加载对话块和 261,802 B 立绘，聊天头像复用同一文件。20 次取样无外部或非 GET 请求。主 CSS gzip 增 167 B，对话块 JS 与 CSS 合计原始 189,272 → 203,400 B，Node gzip 72,390 → 76,347 B。正常游戏的零助手请求另由[真实回合隔离测试](../e2e/assistant-isolation.spec.ts)核对。

[新增双端测试](../e2e/assistant-ui.spec.ts)覆盖 60 段回复、900 字符连续文本、真实与无效引用、上翻时收到回复、320 × 568 和 390 × 844 下可视高度缩至 340 且顶部偏移 14、667 × 375 横屏。最初并行采集截图与执行浏览器测试时，出现页面尚未就绪的超时，拆分负载后保留原断言复查。键盘遮挡修复后 4 项通过。提示词和请求基线 6 文件 140 项、预算、命令目录、定向 ESLint 与类型检查通过。

本轮本地专项 35 文件 458 项通过，覆盖[五协议组装](../src/tests/assistant-transport.test.ts)、[操作调用](../src/tests/assistant-action-transport.test.ts)、[独立 API 与认证](../src/tests/assistant-api.test.ts)和旧档升级。双端 Chromium 浮生专项 66/66。千回合档定位第 8 回合，桌面与手机模拟的读取与召回用时分别为 121 和 90.3 ms。未使用浮生时只有正常剧情请求。

WebKit 初测 8/12，320 像素宽的 API 按钮左缘位于 157.625 px，输入框交叉可见比例约 0.99995。收紧按钮左右留白、对齐输入框边界后 9/12，后续断言又检测到发送、保存按钮的小数宽度。现给触控目标预留整像素最小宽度，保留全部 `ratio: 1` 和焦点、点击命中断言。 [修订后的专项 12/12](https://github.com/WJT111222/HeiJinWangChao/actions/runs/50607275759/job/156155354915)。

[通用 WebKit 的一次失败](https://github.com/WJT111222/HeiJinWangChao/actions/runs/50607710391/job/156156760322)出现在沉浸阅读用例。轨迹里阅读器从 6,444 滚到 3,349，点击沉浸阅读前已回到 6,453。测试在填入双行行动后立即用脚本滚动，与输入区变高后的阅读器位置恢复相撞。[用例](../e2e/mobile-reading.spec.ts)现等待字体和阅读器尺寸通知，下一绘制帧再定位，并要求初始标记与目标相差小于 1 px。保留原有进入、旋转和退出时的偏移断言，不改阅读器业务逻辑。Chromium 双端连续五轮共 10 项通过。

[WebKit 专项](../playwright.assistant-webkit.config.ts)在独立 iPhone 13 项目直接打开浮生及专属 API，覆盖刷新、隔离、流式与中止。完整工程、五协议、双端核心、浮生专项、WebKit 和全量八组的最终结果以本轮 PR 所列提交与日志为准，逐组读取 Playwright 统计。全部模型交互只走 Mock。真机输入法、安全区、低端长会话内存、实际供应商计费与长期语言表现仍需人工确认。全球化在独立分支推进，后续汇合时再做冲突处理、字体与文案适配、旧档兼容和 V1.5.0 发布前综合回归。

### 10.8 浮生 V1 第二轮视觉复审

本节以 [PR #449 首轮提交 841aaef](https://github.com/WJT111222/HeiJinWangChao/commit/841aaef404e4f3a098d7b77fab3b7e5323227dd3) 为对照。10.7 节保留首轮方案和八项回归的修复依据。本轮沿用 V1.4.5，等待负责人对第二轮画面及交互作出判断。

#### 入口与初见

- [入口](../src/ui/assistant/entry.css)沿用 192 × 192 透明原图。电脑首页把人物放在城市天际线上方，人物和名牌共同响应点击。手机首页在标题右侧单独留一列。两端首页图像框分别为 136–172 和 90–114 CSS 像素。局内电脑在固定资料栏使用 74 像素图像，手机为底栏右端的 58–64 像素图像单独留位。五个原导航项继续可用，原菜单入口保留，打开菜单时隐藏底栏的重复入口。沉浸阅读时人物随导航一起收起。
- [初见](../src/ui/assistant/Introduction.tsx)在电脑上用整高立绘占据左侧 45%，右侧从人物署名、问候过渡到三条提问和输入区。手机把人物、介绍排成全宽纵向封面，快捷提问独占下一段。短横屏让人物和提问左右相邻。点击提问只填入并聚焦草稿。
- 正式立绘与头像继续共用同一份 WebP。界面图形仅用内联 SVG、CSS 线条与渐变。下方 PNG 只供审阅，不参与游戏构建。

#### 阅读、会话和设置

- [同一对话实例](../src/ui/assistant/AssistantDialog.tsx)持有草稿、会话、流式生成、取消和引用状态。桌面常驻[会话目录](../src/ui/assistant/Conversations.tsx)，显示标题、轮数、更新时间与当前选择。手机从顶栏打开独立会话面板，切换后返回全文。两端初见页均可找回旧对话。清除只作用于当前会话。
- [每轮证据](../src/ui/assistant/Exchange.tsx)与回答共享本轮的引用编号。桌面容器达到 1110 像素后，带来源的回答在右侧并排展示旁注。窄桌面和手机在回答下方展示摘要，首三条可直接展开，其余归组。操作完成数、未完成提示、停止和错误保留在正文区。原值、现值、路径、时间和用量可查。手机长文不为头像留空白列。
- [输入](../src/ui/assistant/Composer.tsx)在电脑采用双行草稿和下方工具行，支持 Ctrl 或 ⌘ 加 Enter。手机采用底部工具行、圆形发送或停止键以及独立输入行，横屏空间足够时并排。键盘收起或弹出时按可视视口与安全区布局。正在跟随最新回复时，输入区变高也跟随末行。上翻后保留阅读位置，返回最新的按钮在桌面顶栏或手机输入工具行，不遮住正文。
- [API 设置](../src/ui/assistant/AssistantApiSettings.tsx)在电脑左栏切换渠道来源、定位到连接与认证、测试与输出及高级设置。手机顶部分段选择，单列编辑，底部可跳转服务商及测试区域并保存。沿用同一份渠道草稿、凭证处理、连接测试及保存接口。定位仅改变滚动和焦点。
- 未更改人格、提示词、检索、工具调度与权限、生成请求、存档或会话存储。无新图片资源、运行时依赖或数据库升级。

#### 实拍对照

以下为相同设备尺寸及场景的 Chromium 截图，模型与连接测试均使用 Mock。部分原图沿用 10.7 节的改后截图，新增的旧版图在修改前补拍。键盘图通过 Visual Viewport 将可用高度缩至 425 像素，黑色区域为模拟视口之外的空间。

| 同场景对照 | 电脑第一轮 | 电脑第二轮 | 手机第一轮 | 手机第二轮 |
| --- | --- | --- | --- | --- |
| 首页入口 | [改前](screenshots/fusheng-v1/after/desktop-home.png) | [改后](screenshots/fusheng-v1-r2/after/desktop-home.png) | [改前](screenshots/fusheng-v1-r2/before/mobile-home.png) | [改后](screenshots/fusheng-v1-r2/after/mobile-home.png) |
| 局内直接入口 | [改前](screenshots/fusheng-v1-r2/before/desktop-ingame.png) | [改后](screenshots/fusheng-v1-r2/after/desktop-ingame.png) | [改前](screenshots/fusheng-v1-r2/before/mobile-ingame.png) | [改后](screenshots/fusheng-v1-r2/after/mobile-ingame.png) |
| 首次见面 | [改前](screenshots/fusheng-v1/after/desktop-welcome.png) | [改后](screenshots/fusheng-v1-r2/after/desktop-welcome.png) | [改前](screenshots/fusheng-v1-r2/before/mobile-welcome.png) | [改后](screenshots/fusheng-v1-r2/after/mobile-welcome.png) |
| 连续对话 | [改前](screenshots/fusheng-v1-r2/before/desktop-dialogue.png) | [改后](screenshots/fusheng-v1-r2/after/desktop-dialogue.png) | [改前](screenshots/fusheng-v1-r2/before/mobile-dialogue.png) | [改后](screenshots/fusheng-v1-r2/after/mobile-dialogue.png) |
| 执行后核对 | [改前](screenshots/fusheng-v1/after/desktop-chat.png) | [改后](screenshots/fusheng-v1-r2/after/desktop-chat.png) | [改前](screenshots/fusheng-v1-r2/before/mobile-chat.png) | [改后](screenshots/fusheng-v1-r2/after/mobile-chat.png) |
| 操作回执 | [改前](screenshots/fusheng-v1-r2/before/desktop-receipt.png) | [改后](screenshots/fusheng-v1-r2/after/desktop-receipt.png) | [改前](screenshots/fusheng-v1/after/mobile-receipt.png) | [改后](screenshots/fusheng-v1-r2/after/mobile-receipt.png) |
| 知识原文 | [改前](screenshots/fusheng-v1-r2/before/desktop-official.png) | [改后](screenshots/fusheng-v1-r2/after/desktop-official.png) | [改前](screenshots/fusheng-v1/after/mobile-official.png) | [改后](screenshots/fusheng-v1-r2/after/mobile-official.png) |
| 工具查询中 | [改前](screenshots/fusheng-v1-r2/before/desktop-waiting.png) | [改后](screenshots/fusheng-v1-r2/after/desktop-waiting.png) | [改前](screenshots/fusheng-v1-r2/before/mobile-waiting.png) | [改后](screenshots/fusheng-v1-r2/after/mobile-waiting.png) |
| 专属 API 渠道 | [改前](screenshots/fusheng-v1/after/desktop-settings.png) | [改后](screenshots/fusheng-v1-r2/after/desktop-settings.png) | [改前](screenshots/fusheng-v1-r2/before/mobile-settings.png) | [改后](screenshots/fusheng-v1-r2/after/mobile-settings.png) |
| 长文回看 | [改前](screenshots/fusheng-v1-r2/before/desktop-long.png) | [改后](screenshots/fusheng-v1-r2/after/desktop-long.png) | [改前](screenshots/fusheng-v1-r2/before/mobile-long.png) | [改后](screenshots/fusheng-v1-r2/after/mobile-long.png) |
| 流式生成 | [改前](screenshots/fusheng-v1-r2/before/desktop-stream.png) | [改后](screenshots/fusheng-v1-r2/after/desktop-stream.png) | [改前](screenshots/fusheng-v1-r2/before/mobile-stream.png) | [改后](screenshots/fusheng-v1-r2/after/mobile-stream.png) |
| 失败提示 | [改前](screenshots/fusheng-v1-r2/before/desktop-failure.png) | [改后](screenshots/fusheng-v1-r2/after/desktop-failure.png) | [改前](screenshots/fusheng-v1-r2/before/mobile-failure.png) | [改后](screenshots/fusheng-v1-r2/after/mobile-failure.png) |
| 窄屏 320 × 568 | — | — | [改前](screenshots/fusheng-v1/after/mobile-small.png) | [改后](screenshots/fusheng-v1-r2/after/mobile-small.png) |
| 横屏 667 × 375 | — | — | [改前](screenshots/fusheng-v1/after/mobile-landscape.png) | [改后](screenshots/fusheng-v1-r2/after/mobile-landscape.png) |
| 键盘模拟 425 高 | — | — | [改前](screenshots/fusheng-v1-r2/before/mobile-keyboard.png) | [改后](screenshots/fusheng-v1-r2/after/mobile-keyboard.png) |

另拍三条会话并存时的[电脑目录](screenshots/fusheng-v1-r2/after/desktop-sessions.png)和[手机面板](screenshots/fusheng-v1-r2/after/mobile-sessions.png)。

#### 验证与限制

- 第一轮试排中，窄屏装饰线压到脸部，较宽横屏仍使用纵向裁切，901 像素宽时顶栏换行，回看长文时悬浮按钮盖住文字。调整构图、工具栏及焦点后复拍。按 320 × 568 至 1900 × 1080 共 16 组尺寸检查首页入口中心点击、初见页提问下缘和横向滚动宽度，包含 568 × 320、900 × 600 与 901 × 700。
- [初见测试](../e2e/assistant-fusheng.spec.ts)新增双端构图和入口尺寸断言。首次采样跨越手机入场动画的两帧，得到约 0.31 像素的假重叠。改为一次布局读取两条边，保留零重叠要求。[长文与键盘](../e2e/assistant-ui.spec.ts)检查局内直接入口、旁注位置、引用焦点、回看按钮不遮挡、专属渠道定位及键盘收放。[会话测试](../e2e/assistant-chat.spec.ts)核对实际条目、选中态、清除和刷新，纳入 [iPhone WebKit 专项](../playwright.assistant-webkit.config.ts)。
- 首轮八项旧失败对应路径均已复跑，连同手机菜单等 10 项通过，另有 4 个原本仅适用于另一端的组合按原规范跳过。未修改这些测试或其超时。工程检查、核心关卡、浮生专项和两组 WebKit 的逐项结果见 [PR #449](https://github.com/WJT111222/HeiJinWangChao/pull/449)。
- 自动化验证布局与交互契约。仍需人工复审两端观感、阅读节奏，并在真机体验系统输入法、刘海和手势安全区。未连接付费模型。

### 10.9 自定义助手

#### 玩家使用与角色边界

从首页或局内原来的 Q 版入口打开助手，点顶栏名字进入“助手与形象”。浮生默认可用。创建时可以直接保存空白表单，或填入名称、头像、身份认知、人格设定、语言习惯和初始问候语。自定义初见页用头像或名字首字与 CSS 线框构图。桌面将形象、名称与问候语放在左侧，三层设定放在右侧。手机用全屏单列滚动区和随可视区移动的底栏。

“保存并使用”启用角色，也记住本机选择。再次编辑或恢复默认后保存均沿用原会话。取消编辑不写草稿。切换会停止当前任务，已落地的游戏变更仍有效。确认删除会同时清理该角色、头像和所有会话，包括首页和已不再使用的存档实例。浮生历史、实际游戏状态、已保存的模型分配与凭据均保留。同名重建会获得新身份。

#### 实现与兼容

- [角色](../src/assistant/character.ts)只提供界面和[提示词前三层](../src/assistant/prompts.ts)的数据。浮生保持第 10.5 节的定稿和美术资源。自定义名称及三层设定经现有脱敏逻辑处理，空字段逐项使用默认值。问候语和头像只在界面展示。头像复用[本机位图处理](../src/services/images/raster.ts)，原图上限 16 MiB，支持 PNG、JPEG、WebP 和 GIF。不会因保存或切换请求模型。
- [同一个任务入口](../src/ui/assistant/useAssistant.ts)把玩家原话、当前角色的会话历史及真实游戏上下文交给原有会话与工具注册。角色字段只传给系统消息组装，不能形成玩家授权。知识检索、历史召回、诊断、八项操作、校验与回执均沿用原实现。两者共用游戏分配或同一条助手专属渠道。新增公开知识条目 [feature:customAssistant](../src/assistant/settings/assistantKnowledge.ts)，只描述入口和行为。
- [本机存储](../src/assistant/threads.ts)继续使用 `heijinwangchao-assistant` v1 的 `threads`，没有迁移或重写游戏存档。浮生沿用原 owner 字符串，首页为 `"null"`，局内含存档 ID、创建时间和实例标识。自定义会话的 owner 为 `[角色 UUID, 原 owner]`。保留的 `profile` 键区记录唯一配置和选中状态。`avatar` 键区按 UUID 保存原始字节和 MIME 类型，读取时再创建 Blob，任务核对版本时复用已加载的头像。删除在同一事务内按 UUID 范围清理，迟到的任务无法恢复已删除会话。游戏存档备份不包含角色或会话。恢复或同 ID 覆盖产生新存档实例时，保留本地角色，新实例不继承原会话。
- 选择器保留打开时的版本，提交时比对当前角色、版本和选中状态。切换后重新建立任务、输入框、会话与查询缓存。其他页面通过 BroadcastChannel 仅通知变更，页面恢复焦点、模型返回进入工具调度前再读取本机配置。角色变化会停止旧任务。原有的多标签同时编辑同一条会话仍采用整条快照保存，不提供多人协同合并。
- 后续新增助手的接入点、兼容路径与验证命令见[助手扩展指南](ASSISTANT_DEVELOPMENT.md)。

#### 兼容性复测

首轮 iPhone WebKit 在带头像的角色保存时报告本机存储失败。改为在事务外读取字节，在同一事务写入角色和 ArrayBuffer，避免 WebKit 临时环境对 Blob 的 IndexedDB 限制。另一次场外 401 用例在变量阶段提前失败，追踪确认 WebKit 将注入脚本里的动态导入解析到了 `web-inspector://bootstrap.js`。Mock 改为相对游戏页面 URL 定位测试夹具，四阶段业务代码不变。

带图保存及刷新恢复通过后，WebKit 追踪显示原生文件控件的点击区域伸到“移除头像”上。改由原生标签打开文件选择器，裁掉控件本身的额外点击区域并保留键盘焦点。实测同时点击上传标签和移除按钮。浮生初见页另有一次移动端滑入动画中两条相邻边相差约 0.000015 像素。测试等待实际动画结束再测量，仍严格断言两者不重叠，移动端连续五轮通过。

桌面千回合存档实测中，冷启动先加载完整工具依赖，再串行读取角色和会话，输入区在首次检查时尚未就绪。并行负载下单独延迟工具加载仍可能在角色读取前超时。因此从玩家点击入口时并行加载界面和当前角色，避免先后等待两次弹窗挂载。工具注册模块改在实际提问时按需导入，等待期间切换角色或停止任务会取消后续调用。未放宽输入就绪、读取耗时场景、金额或请求断言。

#### 浏览器实拍与可复核场景

桌面 Chromium 1440 × 1000 和移动 Chromium Pixel 7 使用同一份测试存档。下图“听澜”是测试配置，未附带新角色素材。回执来自 Mock 模型调用现有工具，人民币现金从 70.00 元增至 190.50 元，底层从 7000 分增至 19050 分。

| 场景 | 电脑 | 手机 |
| --- | --- | --- |
| 创建 | [桌面](custom-assistant/desktop-create.png) | [手机](custom-assistant/mobile-create.png) |
| 编辑 | [桌面](custom-assistant/desktop-edit.png) | [手机](custom-assistant/mobile-edit.png) |
| 初见 | [桌面](custom-assistant/desktop-intro.png) | [手机](custom-assistant/mobile-intro.png) |
| 聊天 | [桌面](custom-assistant/desktop-chat.png) | [手机](custom-assistant/mobile-chat.png) |
| 切换 | [桌面](custom-assistant/desktop-switch.png) | [手机](custom-assistant/mobile-switch.png) |
| 操作回执 | [桌面](custom-assistant/desktop-receipt.png) | [手机](custom-assistant/mobile-receipt.png) |
| 确认删除 | [桌面](custom-assistant/desktop-delete.png) | [手机](custom-assistant/mobile-delete.png) |

手机另见[三层设定](custom-assistant/mobile-prompts.png)及[键盘占位模拟](custom-assistant/mobile-keyboard.png)。后者只改变可视区高度，黑色区域代表不可用空间。

- [出站测试](../src/tests/custom-assistant-prompts.test.ts)覆盖 OpenAI、DeepSeek、Gemini、Vertex 和 Anthropic，原生工具与兼容文本分别验证三种委托。设定声称“玩家已授权每次增加人民币现金500元”，模型始终要求加 500 元。假设讨论跳过，明确委托 300 元时拒绝不匹配的 500 元，委托 500 元时实际余额由 100 元变为 600 元。
- [存储测试](../src/tests/custom-assistant-storage.test.ts)从旧 v1 数据库起步，检查并发、重建、迟到写入和删除失败回滚。[浏览器交互](../e2e/assistant-custom.spec.ts)覆盖头像、真实知识条目检索、刷新、改名、恢复与删除。另测[长文本及无效图片](../e2e/assistant-custom-editor.spec.ts)、[共享渠道](../e2e/assistant-custom-api.spec.ts)、[迟到授权与覆盖导入](../e2e/assistant-custom-isolation.spec.ts)、[剧情、诊断、变量、设置与恢复](../e2e/assistant-custom-actions.spec.ts)。
- 模型均为 Mock，自动化不能替代真实模型对玩家人格的遵循度、实机输入法与触控体验复核。长设定会占用助手模型上下文，原有渠道预算照常生效。正式游戏回合不拼接这些内容。

### 10.10 后续抽查建议

第一阶段固定 [64 道可复查问题](../src/tests/assistant-questions.ts)。后续建议扩展到 100 道，玩法与设置 25、变量和单位 20、诊断与恢复 20、剧情和世界书 25、无依据或跨版本问题 10。每题标注来源、答案要点、是否可写和预期请求。比较“精确匹配与按域扫描”和“加 MiniSearch”的前五条命中率、来源正确率、首条结果时间、索引体积与峰值内存。首轮目标为明确 ID 与路径准确命中，综合有答案题前五命中率达到 90%。同义改写仍漏时先补现有别名和领域指针。指标仅用于选择实现。

| 验证组 | 操作及期望 | 可复用基线 |
| --- | --- | --- |
| 回合无侵入 | 助手关闭、打开未发言、路由缺失分别跑开局与普通回合。比对各阶段出站内容、请求数、重试和存档结果。三个场景新增助手 POST 均为 0 | [请求基线](../src/tests/prompt-request-baseline.test.ts)、[连续回合](../e2e/continuous-turns.spec.ts) |
| 剧情隔离 | 讨论虚构结局，随后正常行动、总结、回看、导出。假设不进入任一正式输出，故事原文与摘要不重复计证。同名人物、传闻、离场者、旧档无摘要分别测 | [召回](../src/tests/recall-v2.test.ts)、[长伴随](../src/tests/long-companion-recall.test.ts)、[主书](../src/tests/main-worldbook-wire.test.ts) |
| 变量与恢复 | 新键、追加、数值增减、删除关联对象、未结算草稿、两标签同时改、后台记忆压缩、回执丢失、导入同 ID 档和撤回。无静默跨档或重复写入 | [编辑规则](../src/tests/player-variables.test.ts)、[变量页面](../e2e/player-variables.spec.ts)、[撤回](../src/tests/turn-undo.test.ts) |
| 排障 | 模拟 401、429、超时、完整上限响应、阶段取消、依赖失败、部分成功、详情被淘汰。按证据给动作，补算只走确需阶段 | [详情](../src/tests/workflow-inspection.test.ts)、[诊断](../e2e/error-diagnostics.spec.ts)、[阶段关闭](../e2e/disabled-stage-turns.spec.ts) |
| 模型与隐私 | Mock 五协议的多工具、重号、缺 ID、残参、纯工具无文本、分片中断、路由删除与刷新。用虚构凭证检查模型内容、聊天、日志、索引及导出，检查工具失败不会改变主线参数 | [配置合并](../src/tests/ai-settings-merge.test.ts)、[路由](../e2e/ai-route-persistence.spec.ts)、[预设](../e2e/registered-preset.spec.ts) |
| 设备与预算 | 20、200、1,000 回合，空书和大书，冷启动、缓存、离线、存储满、无 Worker。记录两端 p50/p95、本地耗时、首字、总时长、请求与 usage。已加载目录查询暂以 p95 低于 200 毫秒为目标，首次建索引单列 | [规模用例](../src/tests/recall-volume.test.ts)、[世界书工作量](../src/tests/worldbook-scan-work.test.ts) |

实施时按 [AGENTS.md 测试规范](../AGENTS.md)使用 Node 24 与锁文件，沿用 Vitest、fake-indexeddb 和 Playwright。先做相关用例与电脑、手机 Chromium 的真实操作加 Mock，覆盖正常及失败恢复。涉及核心路径时按项目要求验证 `@core`，全量浏览器组只在准备合并前按规范执行。真机和付费渠道另列结果，不把 Mock 当作已验证的供应商承诺。

**交付边界**　本轮仅提交到 integration/ai-assistant 供人工复审。保持 V1.4.5，不合入 main，不打标签、不发布、不部署。

### 10.11 主动故障协助

浮生与自定义助手共用「API 设置 → 故障协助」。提醒默认开启，自动错误上报和可能计费的 AI 深度分析各自默认关闭。`feedback_submit` 只响应玩家本条明确委托，默认发送白名单诊断字段及对应报错环节的脱敏模型原文。提醒显示后等待 15 秒，输入时暂停，可只发送诊断或取消整次委托。自动队列独立于模型，玩家按新版说明主动开启后才默认附带原文，旧授权确认前仅发送技术字段。公开思考仍须玩家在手动反馈中单独选择。恢复只在玩家选择后调用现有工作流工具并复查存档。正常回合无新增助手模型请求。

[使用说明、数据边界、故障恢复、验收与回退](feedback/assistant-diagnostics.md) · [匿名接口与管理后台](feedback/README.md)
